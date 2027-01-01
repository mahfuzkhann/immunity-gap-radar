import type { ThinkingLevel } from "@google/genai";

/**
 * Reliability layer for the Gemini call.
 *
 * Time budget (Vercel function limit is `maxDuration` = 60 s in the route):
 *   attempt 1 (<= 28 s) + backoff (0.5 to 1 s) + attempt 2 (whatever is left of 52 s) + parsing, well under 60 s.
 * The browser gives up after 56 s (Planner.tsx), so the server always answers first.
 *
 * IMPORTANT: do NOT pass `httpOptions.timeout` to the SDK. The SDK turns it into an `X-Server-Timeout` header, which makes
 * Gemini enforce that deadline itself and answer HTTP 504 DEADLINE_EXCEEDED. We enforce the deadline locally with an
 * AbortSignal instead, so an app timeout and an upstream 504 can be told apart.
 */
export const POLICY = {
  attemptTimeoutMs: 28_000,
  totalBudgetMs: 52_000,
  minAttemptMs: 12_000, // never start an attempt that has less than this left
  maxAttempts: 2, // first try + one retry for transient failures
  maxCalls: 3, // hard ceiling on upstream calls per request, including a one-time model or config downgrade
  baseDelayMs: 1_000,
  maxDelayMs: 4_000,
} as const;

export type Policy = { -readonly [K in keyof typeof POLICY]: number };

const clamp = (v: string | undefined, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
/**
 * Optional tuning without a code change: GEMINI_ATTEMPT_TIMEOUT_MS (1 to 55 s) and GEMINI_TOTAL_BUDGET_MS (2 to 55 s).
 * The total is capped at 55 s so it can never exceed the route's 60 s `maxDuration`.
 */
export function policyFromEnv(env: Record<string, string | undefined> = process.env): Partial<Policy> {
  const totalBudgetMs = clamp(env.GEMINI_TOTAL_BUDGET_MS, 2_000, 55_000, POLICY.totalBudgetMs);
  const attemptTimeoutMs = Math.min(totalBudgetMs, clamp(env.GEMINI_ATTEMPT_TIMEOUT_MS, 1_000, 55_000, POLICY.attemptTimeoutMs));
  return { totalBudgetMs, attemptTimeoutMs, minAttemptMs: Math.min(POLICY.minAttemptMs, Math.floor(attemptTimeoutMs / 2)) };
}

export type FailureKind =
  | "app_timeout" // our own deadline fired: the request was aborted by this app
  | "upstream_timeout" // Gemini answered HTTP 504 or 408 (its own deadline expired)
  | "upstream_unavailable" // Gemini answered 500, 502, 503 or another 5xx
  | "rate_limited" // HTTP 429
  | "auth" // HTTP 401 or 403
  | "model_not_found" // HTTP 404
  | "bad_request" // other 4xx
  | "network"; // no HTTP status: connection reset, DNS, fetch failed

export type Classified = { kind: FailureKind; status?: number; retryable: boolean; origin: "app" | "gemini" | "network"; errorName: string };

export class AppTimeoutError extends Error {
  // Name kept as "TimeoutError" so older code and tests recognise it.
  constructor(public readonly timeoutMs: number) {
    super(`Gemini request exceeded the app deadline of ${timeoutMs} ms`);
    this.name = "TimeoutError";
  }
}

export function classify(error: unknown): Classified {
  const e = error as { status?: unknown; name?: unknown };
  const errorName = typeof e?.name === "string" ? e.name : "unknown";
  if (error instanceof AppTimeoutError) return { kind: "app_timeout", retryable: true, origin: "app", errorName };
  const status = typeof e?.status === "number" ? e.status : undefined;
  if (status === undefined) return { kind: "network", retryable: true, origin: "network", errorName };
  const base = { status, origin: "gemini" as const, errorName };
  if (status === 504 || status === 408) return { ...base, kind: "upstream_timeout", retryable: true };
  if (status >= 500) return { ...base, kind: "upstream_unavailable", retryable: true };
  if (status === 429) return { ...base, kind: "rate_limited", retryable: false }; // retrying inside the same minute only burns quota
  if (status === 401 || status === 403) return { ...base, kind: "auth", retryable: false };
  if (status === 404) return { ...base, kind: "model_not_found", retryable: false };
  return { ...base, kind: "bad_request", retryable: false };
}

/** Equal-jitter exponential backoff: half fixed, half random. failures = number of transient failures so far (1 for the first). */
export function backoffDelay(failures: number, p: Pick<Policy, "baseDelayMs" | "maxDelayMs">, random: () => number = Math.random): number {
  const ceiling = Math.min(p.maxDelayMs, p.baseDelayMs * 2 ** (failures - 1));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

/** Remove anything that looks like a key and keep messages short, so they are safe to log. */
export function safeDetail(message: unknown, secret?: string): string {
  let s = String(message ?? "");
  if (secret) s = s.split(secret).join("[key]");
  return s.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[key]").replace(/\s+/g, " ").slice(0, 200);
}

const LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
/** Thinking level for Gemini 3.x. Gemini 3.8 Flash defaults to MEDIUM and does not support MINIMAL. Default here: LOW. */
export function thinkingLevel(value = process.env.GEMINI_THINKING_LEVEL): ThinkingLevel {
  const v = (value ?? "").trim().toUpperCase();
  return ((LEVELS as readonly string[]).includes(v) ? v : "LOW") as ThinkingLevel;
}
export const supportsThinkingLevel = (model: string) => /^gemini-3/.test(model);

export type Reply = {
  text?: string;
  candidates?: { finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};
export type CallRequest = { model: string; useThinking: boolean; signal: AbortSignal };
export type AttemptLog = { attempt: number; model: string; durationMs: number; outcome: "ok" | FailureKind; status?: number; errorName?: string; timeoutMs: number; thinking: boolean; detail?: string };

export type Outcome =
  | { ok: true; reply: Reply; model: string; attempts: AttemptLog[] }
  | { ok: false; error: Classified; model: string; attempts: AttemptLog[] };

type Deps = {
  generate: (req: CallRequest) => Promise<Reply>;
  model: string;
  fallbackModel: string;
  policy?: Partial<Policy>;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  secret?: string;
  onAttempt?: (log: AttemptLog) => void;
};

async function runOnce(generate: Deps["generate"], req: Omit<CallRequest, "signal">, timeoutMs: number): Promise<Reply> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AppTimeoutError(timeoutMs)); // reject first so the app timeout wins over the AbortError the abort triggers
      controller.abort();
    }, timeoutMs);
  });
  const call = Promise.resolve().then(() => generate({ ...req, signal: controller.signal }));
  call.catch(() => {}); // the losing promise must never become an unhandled rejection
  try {
    return await Promise.race([call, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls Gemini with a bounded number of controlled retries.
 * Retried: app timeout, HTTP 504/408, other 5xx, network errors. Never retried: 429, 400, 401, 403.
 * One-time downgrades that do not count as retries and have no backoff: HTTP 404 switches to the fallback model,
 * and an HTTP 400 on a request that carried a thinking level is repeated once without it.
 */
export async function generateWithRetry(deps: Deps): Promise<Outcome> {
  const p: Policy = { ...POLICY, ...deps.policy };
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const deadline = now() + p.totalBudgetMs;
  const attempts: AttemptLog[] = [];
  let model = deps.model;
  let useThinking = supportsThinkingLevel(model);
  let transientFailures = 0;
  let switchedModel = false;
  let droppedThinking = false;
  let last: Classified = { kind: "network", retryable: true, origin: "network", errorName: "unknown" };

  for (let call = 1; call <= p.maxCalls; call++) {
    const timeoutMs = Math.floor(Math.min(p.attemptTimeoutMs, deadline - now()));
    if (call > 1 && timeoutMs < p.minAttemptMs) break;
    const started = now();
    try {
      const reply = await runOnce(deps.generate, { model, useThinking }, timeoutMs);
      const log: AttemptLog = { attempt: call, model, durationMs: now() - started, outcome: "ok", timeoutMs, thinking: useThinking };
      attempts.push(log); deps.onAttempt?.(log);
      return { ok: true, reply, model, attempts };
    } catch (error) {
      last = classify(error);
      const log: AttemptLog = { attempt: call, model, durationMs: now() - started, outcome: last.kind, status: last.status, errorName: last.errorName, timeoutMs, thinking: useThinking, detail: safeDetail((error as Error)?.message, deps.secret) };
      attempts.push(log); deps.onAttempt?.(log);
    }
    if (last.kind === "model_not_found" && !switchedModel && model !== deps.fallbackModel) {
      switchedModel = true; model = deps.fallbackModel; useThinking = supportsThinkingLevel(model);
      continue;
    }
    if (last.kind === "bad_request" && last.status === 400 && useThinking && !droppedThinking) {
      droppedThinking = true; useThinking = false;
      continue;
    }
    if (!last.retryable) break;
    transientFailures++;
    if (transientFailures >= p.maxAttempts) break;
    const delay = backoffDelay(transientFailures, p, deps.random);
    if (deadline - now() - delay < p.minAttemptMs) break;
    await sleep(delay);
  }
  return { ok: false, error: last, model, attempts };
}