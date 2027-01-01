import { describe, expect, it } from "vitest";
import { AppTimeoutError, POLICY, backoffDelay, classify, generateWithRetry, policyFromEnv, safeDetail, supportsThinkingLevel, thinkingLevel } from "../src/lib/gemini";

const upstream = (status: number) => Object.assign(new Error("x"), { name: "ApiError", status });

describe("time budget", () => {
  it("stays below the 60 s Vercel limit and the 56 s browser timeout", () => {
    expect(POLICY.totalBudgetMs).toBeLessThan(56_000);
    expect(POLICY.attemptTimeoutMs).toBeLessThan(POLICY.totalBudgetMs);
    // two full attempts plus the longest backoff would not fit, which is why the second attempt gets only the remainder
    expect(POLICY.attemptTimeoutMs + POLICY.baseDelayMs + POLICY.minAttemptMs).toBeLessThanOrEqual(POLICY.totalBudgetMs);
  });
  it("clamps env overrides so they can never exceed the function limit", () => {
    expect(policyFromEnv({ GEMINI_TOTAL_BUDGET_MS: "600000", GEMINI_ATTEMPT_TIMEOUT_MS: "600000" })).toMatchObject({ totalBudgetMs: 55_000, attemptTimeoutMs: 55_000 });
    expect(policyFromEnv({ GEMINI_ATTEMPT_TIMEOUT_MS: "abc" })).toMatchObject({ attemptTimeoutMs: POLICY.attemptTimeoutMs, totalBudgetMs: POLICY.totalBudgetMs });
    expect(policyFromEnv({ GEMINI_ATTEMPT_TIMEOUT_MS: "-5" }).attemptTimeoutMs).toBe(POLICY.attemptTimeoutMs);
    expect(policyFromEnv({}).totalBudgetMs).toBe(POLICY.totalBudgetMs);
  });
});

describe("classify", () => {
  it.each([
    [504, "upstream_timeout", true], [408, "upstream_timeout", true], [500, "upstream_unavailable", true], [502, "upstream_unavailable", true], [503, "upstream_unavailable", true],
    [429, "rate_limited", false], [401, "auth", false], [403, "auth", false], [404, "model_not_found", false], [400, "bad_request", false], [413, "bad_request", false],
  ])("HTTP %i -> %s (retryable: %s)", (status, kind, retryable) => {
    expect(classify(upstream(status))).toMatchObject({ kind, retryable, status, origin: "gemini" });
  });
  it("tells an app timeout apart from an upstream 504", () => {
    expect(classify(new AppTimeoutError(28000))).toMatchObject({ kind: "app_timeout", origin: "app", retryable: true });
    expect(classify(upstream(504))).toMatchObject({ kind: "upstream_timeout", origin: "gemini" });
  });
  it("treats an error without an HTTP status as a retryable network error", () => {
    expect(classify(new TypeError("fetch failed"))).toMatchObject({ kind: "network", retryable: true });
    expect(classify(undefined)).toMatchObject({ kind: "network" });
  });
});

describe("backoff with jitter", () => {
  const p = { baseDelayMs: 1000, maxDelayMs: 4000 };
  it("grows exponentially, is capped, and stays inside [ceiling/2, ceiling]", () => {
    expect(backoffDelay(1, p, () => 0)).toBe(500);
    expect(backoffDelay(1, p, () => 1)).toBe(1000);
    expect(backoffDelay(2, p, () => 1)).toBe(2000);
    expect(backoffDelay(3, p, () => 1)).toBe(4000);
    expect(backoffDelay(9, p, () => 1)).toBe(4000);
  });
  it("actually varies", () => {
    const values = new Set(Array.from({ length: 50 }, () => backoffDelay(1, p)));
    expect(values.size).toBeGreaterThan(5);
    for (const v of values) { expect(v).toBeGreaterThanOrEqual(500); expect(v).toBeLessThanOrEqual(1000); }
  });
});

describe("thinking level", () => {
  it("defaults to LOW and never uses MINIMAL, which Gemini 3.8 Flash does not support", () => {
    expect(thinkingLevel(undefined)).toBe("LOW");
    expect(thinkingLevel("minimal")).toBe("LOW");
    expect(thinkingLevel("nonsense")).toBe("LOW");
    expect(thinkingLevel(" medium ")).toBe("MEDIUM");
    expect(thinkingLevel("HIGH")).toBe("HIGH");
  });
  it("is only sent to Gemini 3.x models", () => {
    expect(supportsThinkingLevel("gemini-3.8-flash")).toBe(true);
    expect(supportsThinkingLevel("gemini-2.5-flash")).toBe(false);
    expect(supportsThinkingLevel("gemini-flash-latest")).toBe(false);
  });
});

describe("safeDetail", () => {
  it("removes the key, key-shaped strings and extra whitespace, and truncates", () => {
    const out = safeDetail("bad key  SECRET123 and AIzaSyA1234567890abcdefghijklmnopqrstuv\n" + "x".repeat(500), "SECRET123");
    expect(out).not.toContain("SECRET123");
    expect(out).not.toMatch(/AIza/);
    expect(out.length).toBeLessThanOrEqual(200);
  });
});

/** A fake clock and sleep so the retry loop can be tested without waiting. */
function harness(steps: (() => Promise<{ text: string }>)[]) {
  let t = 0;
  const sleeps: number[] = [];
  const calls: { model: string; useThinking: boolean }[] = [];
  let i = 0;
  const deps = {
    model: "gemini-3.8-flash", fallbackModel: "gemini-flash-latest", random: () => 0, now: () => t,
    sleep: async (ms: number) => { sleeps.push(ms); t += ms; },
    generate: async (req: { model: string; useThinking: boolean }) => { calls.push({ model: req.model, useThinking: req.useThinking }); const step = steps[Math.min(i++, steps.length - 1)]; return step(); },
  };
  return { deps, sleeps, calls, advance: (ms: number) => { t += ms; } };
}

describe("generateWithRetry", () => {
  it("returns the first success without sleeping", async () => {
    const h = harness([async () => ({ text: "{}" })]);
    const out = await generateWithRetry(h.deps);
    expect(out.ok).toBe(true);
    expect(h.sleeps).toEqual([]);
    expect(out.attempts).toHaveLength(1);
  });
  it("retries a transient error once with a backoff sleep", async () => {
    const h = harness([async () => { throw upstream(503); }, async () => ({ text: "{}" })]);
    const out = await generateWithRetry(h.deps);
    expect(out.ok).toBe(true);
    expect(h.sleeps).toEqual([500]);
    expect(out.attempts.map((a) => a.outcome)).toEqual(["upstream_unavailable", "ok"]);
  });
  it.each([400, 401, 403, 429])("never retries HTTP %i (after its single allowed downgrade, for 400)", async (status) => {
    const h = harness([async () => { throw upstream(status); }]);
    const out = await generateWithRetry(h.deps);
    expect(out.ok).toBe(false);
    expect(h.sleeps).toEqual([]);
    expect(h.calls.length).toBe(status === 400 ? 2 : 1);
  });
  it("gives up after two transient failures", async () => {
    const h = harness([async () => { throw upstream(504); }]);
    const out = await generateWithRetry(h.deps);
    expect(out.ok).toBe(false);
    expect(h.calls).toHaveLength(2);
    if (!out.ok) expect(out.error.kind).toBe("upstream_timeout");
  });
  it("does not start a retry when too little of the time budget is left", async () => {
    const h = harness([async () => { h.advance(45_000); throw upstream(504); }, async () => ({ text: "{}" })]);
    const out = await generateWithRetry(h.deps);
    expect(out.ok).toBe(false);
    expect(h.calls).toHaveLength(1);
  });
  it("switches to the fallback model once on 404 without a backoff, and then stops", async () => {
    const h = harness([async () => { throw upstream(404); }]);
    const out = await generateWithRetry(h.deps);
    expect(h.calls.map((c) => c.model)).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
    expect(h.sleeps).toEqual([]);
    expect(out.ok).toBe(false);
  });
  it("sends no thinking level to a model that does not support it", async () => {
    const h = harness([async () => { throw upstream(404); }, async () => ({ text: "{}" })]);
    await generateWithRetry(h.deps);
    expect(h.calls.map((c) => c.useThinking)).toEqual([true, false]);
  });
  it("calls onAttempt for every attempt with duration and outcome", async () => {
    const h = harness([async () => { h.advance(1234); throw upstream(503); }, async () => ({ text: "{}" })]);
    const seen: { outcome: string; durationMs: number }[] = [];
    await generateWithRetry({ ...h.deps, onAttempt: (a) => seen.push(a) });
    expect(seen).toMatchObject([{ outcome: "upstream_unavailable", durationMs: 1234 }, { outcome: "ok" }]);
  });
});