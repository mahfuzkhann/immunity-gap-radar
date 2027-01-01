import { GoogleGenAI } from "@google/genai";
import { aiSchema, buildPrompt, combine, facts, offlinePlan, parseAiJson, requestSchema, validateAiText } from "../../../lib/brief";
import { scoreWards, type Ward } from "../../../lib/engine";
import { global, perClient } from "../../../lib/limits";

export const maxDuration = 60;

const TIMEOUT_MS = 30_000;
const DEFAULT_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-flash-latest";
let cache: Ward[] | undefined;
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const text = await request.text().catch(() => "");
  if (text.length > 2000) return Response.json({ error: "Request too large." }, { status: 413, headers });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* handled by validation below */ }
  const input = requestSchema.safeParse(body);
  if (!input.success) return Response.json({ error: "Invalid ward, dose count or targeting value." }, { status: 400, headers });

  const wards = (cache ??= scoreWards());
  const ward = wards.find((w) => w.id === input.data.wardId);
  if (!ward) return Response.json({ error: "Unknown ward." }, { status: 404, headers });

  const f = facts(ward, wards, input.data.doses, input.data.targeting);
  const offline = (reason: string, retryAfterSec?: number, httpStatus?: number) =>
    Response.json({ source: "offline", reason, retryAfterSec, httpStatus, brief: combine(f, offlinePlan(f)) }, { headers });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return offline("no_key");

  const client = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const mine = perClient.check(client);
  if (!mine.ok) return offline("rate_limited", mine.retryAfterSec);
  const all = global.check("all");
  if (!all.ok) return offline("rate_limited", all.retryAfterSec);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: TIMEOUT_MS } });
    // Gemini 3.x models reject or ignore sampling settings such as temperature, so only the JSON mime type is sent.
    const generate = (model: string) =>
      ai.models.generateContent({ model, contents: buildPrompt(f), config: { responseMimeType: "application/json" } });
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), TIMEOUT_MS); });
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    let res;
    try {
      res = await Promise.race([generate(model), timeout]);
    } catch (first) {
      // A retired or misspelled model name returns 404: retry once with Google's "latest Flash" alias.
      if ((first as { status?: number }).status === 404 && model !== FALLBACK_MODEL) res = await Promise.race([generate(FALLBACK_MODEL), timeout]);
      else throw first;
    }
    const parsed = aiSchema.safeParse(parseAiJson(res.text ?? ""));
    if (!parsed.success || !validateAiText(parsed.data, f)) return offline("invalid_response");
    return Response.json({ source: "gemini", brief: combine(f, parsed.data) }, { headers });
  } catch (error) {
    // Log only the error type, HTTP status and a short message with the key removed. Never the prompt or reply.
    const status = (error as { status?: number }).status;
    const detail = String((error as Error)?.message ?? "").split(apiKey).join("[key]").replace(/\s+/g, " ").slice(0, 200);
    console.error("Gemini request failed:", error instanceof Error ? error.name : "unknown", status ?? "", detail);
    if (error instanceof SyntaxError) return offline("invalid_response");
    if ((error as Error).name === "TimeoutError") return offline("timeout");
    return offline(status === 429 ? "gemini_rate_limited" : "unavailable", undefined, status);
  } finally {
    clearTimeout(timer);
  }
}