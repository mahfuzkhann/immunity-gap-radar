import { GoogleGenAI } from "@google/genai";
import { aiSchema, buildPrompt, combine, facts, offlinePlan, parseAiJson, requestSchema, validateAiText, type Brief } from "../../../lib/brief";
import { scoreWards, type Ward } from "../../../lib/engine";
import { generateWithRetry, policyFromEnv, safeDetail, supportsThinkingLevel, thinkingLevel, type AttemptLog, type Outcome } from "../../../lib/gemini";
import { global, perClient } from "../../../lib/limits";

// Vercel function limit. The Gemini time budget in lib/gemini.ts (52 s in total) must stay below this.
export const maxDuration = 60;

const DEFAULT_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-flash-latest";
// Guards against runaway generation only. The bilingual brief is about 5,000 characters (roughly 2,000 to 4,000 tokens),
// and on Gemini 3 this limit also covers thinking tokens, so it is set well above what a normal answer needs.
const MAX_OUTPUT_TOKENS = 12_288;

let cache: Ward[] | undefined;
const headers = { "Cache-Control": "no-store" };

type Payload = { source: "gemini" | "offline"; reason?: string; retryAfterSec?: number; httpStatus?: number; brief: Brief };
// Identical requests that arrive while one is already running share its result instead of calling Gemini again.
// Per server instance only, so it is best-effort protection for double clicks and two open tabs.
const inflight = new Map<string, Promise<Payload>>();

/** One JSON line per event, so it is easy to filter in Vercel logs. Never includes the key, headers, prompt or reply text. */
const log = (level: "info" | "warn" | "error", event: string, data: Record<string, unknown>) =>
  console[level](JSON.stringify({ event, ...data }));

function reasonFor(o: Extract<Outcome, { ok: false }>): string {
  switch (o.error.kind) {
    case "app_timeout": return "timeout"; // this app gave up waiting
    case "upstream_timeout": return "gemini_timeout"; // Gemini itself answered 504 or 408
    case "rate_limited": return "gemini_rate_limited";
    case "auth": return "gemini_auth";
    default: return "unavailable";
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  const requestId = crypto.randomUUID().slice(0, 8);
  const vercelId = request.headers.get("x-vercel-id") ?? undefined;
  const respond = (payload: Payload, status = 200) => Response.json({ ...payload, requestId }, { status, headers: { ...headers, "X-Request-Id": requestId } });
  const fail = (error: string, status: number) => Response.json({ error, requestId }, { status, headers: { ...headers, "X-Request-Id": requestId } });

  const text = await request.text().catch(() => "");
  if (text.length > 2000) return fail("Request too large.", 413);
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* handled by validation below */ }
  const input = requestSchema.safeParse(body);
  if (!input.success) return fail("Invalid ward, dose count or targeting value.", 400);

  const wards = (cache ??= scoreWards());
  const ward = wards.find((w) => w.id === input.data.wardId);
  if (!ward) return fail("Unknown ward.", 404);

  const f = facts(ward, wards, input.data.doses, input.data.targeting);
  const offline = (reason: string, extra: { retryAfterSec?: number; httpStatus?: number } = {}): Payload =>
    ({ source: "offline", reason, ...extra, brief: combine(f, offlinePlan(f)) });
  const done = (payload: Payload, extra: Record<string, unknown> = {}) => {
    log(payload.source === "gemini" ? "info" : "warn", "brief_result", { requestId, vercelId, source: payload.source, reason: payload.reason, httpStatus: payload.httpStatus, totalMs: Date.now() - started, ...extra });
    return respond(payload);
  };

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return done(offline("no_key"));

  const scenario = `${ward.id}:${input.data.doses}:${input.data.targeting}`;
  const running = inflight.get(scenario);
  if (running) return done(await running, { coalesced: true });

  const client = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const mine = perClient.check(client);
  if (!mine.ok) return done(offline("rate_limited", { retryAfterSec: mine.retryAfterSec }));
  const all = global.check("all");
  if (!all.ok) return done(offline("rate_limited", { retryAfterSec: all.retryAfterSec }));

  const run = async (): Promise<{ payload: Payload; extra: Record<string, unknown> }> => {
    const ai = new GoogleGenAI({ apiKey }); // no httpOptions.timeout: it would make Gemini enforce the deadline and answer 504 (see lib/gemini.ts)
    const level = thinkingLevel();
    const prompt = buildPrompt(f);
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const onAttempt = (a: AttemptLog) =>
      log(a.outcome === "ok" ? "info" : "warn", "gemini_attempt", { requestId, vercelId, ...a });

    const outcome = await generateWithRetry({
      model, fallbackModel: FALLBACK_MODEL, secret: apiKey, onAttempt, policy: policyFromEnv(),
      // Gemini 3.x ignores sampling settings such as temperature, so none are sent.
      generate: ({ model: m, useThinking, signal }) =>
        ai.models.generateContent({
          model: m, contents: prompt,
          config: {
            responseMimeType: "application/json", maxOutputTokens: MAX_OUTPUT_TOKENS, abortSignal: signal,
            ...(useThinking && supportsThinkingLevel(m) ? { thinkingConfig: { thinkingLevel: level } } : {}),
          },
        }),
    });
    const base = { model: outcome.model, attempts: outcome.attempts.length };

    if (!outcome.ok) {
      const httpStatus = outcome.error.status;
      log("error", "gemini_failed", { requestId, vercelId, kind: outcome.error.kind, origin: outcome.error.origin, httpStatus, errorName: outcome.error.errorName, ...base });
      return { payload: offline(reasonFor(outcome), { httpStatus }), extra: { ...base, kind: outcome.error.kind, origin: outcome.error.origin } };
    }

    const usage = outcome.reply.usageMetadata;
    const finishReason = outcome.reply.candidates?.[0]?.finishReason;
    const extra = { ...base, finishReason, promptTokens: usage?.promptTokenCount, outputTokens: usage?.candidatesTokenCount, thoughtTokens: usage?.thoughtsTokenCount };
    let parsed;
    try {
      parsed = aiSchema.safeParse(parseAiJson(outcome.reply.text ?? ""));
    } catch (error) {
      log("error", "gemini_bad_json", { requestId, vercelId, errorName: error instanceof Error ? error.name : "unknown", detail: safeDetail((error as Error)?.message, apiKey), ...extra });
      return { payload: offline("invalid_response"), extra };
    }
    if (!parsed.success || !validateAiText(parsed.data, f)) {
      log("error", "gemini_invalid_response", { requestId, vercelId, schemaOk: parsed.success, ...extra });
      return { payload: offline("invalid_response"), extra };
    }
    return { payload: { source: "gemini", brief: combine(f, parsed.data) }, extra };
  };

  const promise = run();
  inflight.set(scenario, promise.then((r) => r.payload, () => offline("unavailable"))); // never rejects, so waiting requests cannot crash
  try {
    const { payload, extra } = await promise;
    return done(payload, extra);
  } catch (error) {
    // Only reachable for a bug in this file. Log type and short message, never the prompt or reply.
    log("error", "brief_unexpected", { requestId, vercelId, errorName: error instanceof Error ? error.name : "unknown", detail: safeDetail((error as Error)?.message, apiKey) });
    return done(offline("unavailable"));
  } finally {
    inflight.delete(scenario);
  }
}