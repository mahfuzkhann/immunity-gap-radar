import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const generate = vi.hoisted(() => vi.fn());
const ctor = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({ GoogleGenAI: class { models = { generateContent: generate }; constructor(options: unknown) { ctor(options); } } }));

import { POST } from "../src/app/api/brief/route";
import { facts, offlinePlan } from "../src/lib/brief";
import { resetLimits } from "../src/lib/limits";
import { scoreWards } from "../src/lib/engine";
import { WARM_UP_TIMEOUT_MS, warmRouteCache } from "./helpers/warm-route";

const wards = scoreWards(200);
const f = facts(wards.find((w) => w.id === "DNCC-SIM-01")!, wards, 20000, 0.6);
const post = (body: unknown, ip = "1.1.1.1") =>
  POST(new Request("http://x/api/brief", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const ok = { wardId: "DNCC-SIM-01", doses: 20000, targeting: 0.6 };

const logged = () => JSON.stringify(["error", "warn", "info"].map((m) => (console[m as "error"] as unknown as { mock: { calls: unknown[] } }).mock.calls));
const lines = (level: "error" | "warn" | "info") => (console[level] as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => JSON.parse(c[0]));
const hang = () => new Promise(() => {});
const upstream = (status: number, message = "upstream problem") => Object.assign(new Error(message), { name: "ApiError", status });
/** Runs a request with fake timers so 28 s timeouts and backoff cost no real time. */
async function timed(body: unknown = ok, ip?: string) {
  vi.useFakeTimers();
  const pending = post(body, ip);
  await vi.advanceTimersByTimeAsync(60_000);
  const res = await pending;
  vi.useRealTimers();
  return res.json();
}

beforeAll(warmRouteCache, WARM_UP_TIMEOUT_MS); // see helpers/warm-route.ts
beforeEach(() => {
  resetLimits(); generate.mockReset(); ctor.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "test-key-not-real");
  vi.spyOn(Math, "random").mockReturnValue(0); // deterministic backoff: the minimum jitter
  for (const m of ["error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("input validation", () => {
  it("rejects bad JSON, invalid values, unknown wards and oversized bodies", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ wardId: "x", doses: 1 })).status).toBe(400);
    expect((await post({ wardId: "DNCC-SIM-99", doses: 20000 })).status).toBe(404);
    expect((await post("x".repeat(3000))).status).toBe(413);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("offline fallback", () => {
  it("returns a full bilingual brief without a key and never calls Gemini", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const json = await (await post(ok)).json();
    expect(json).toMatchObject({ source: "offline", reason: "no_key" });
    expect(json.brief.en).toHaveLength(12);
    expect(json.brief.bn).toHaveLength(12);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("Gemini responses", () => {
  const goodText = () => JSON.stringify(offlinePlan(f));
  it("returns the AI brief when the response is valid and grounded", async () => {
    generate.mockResolvedValue({ text: goodText() });
    const json = await (await post(ok)).json();
    expect(json.source).toBe("gemini");
    expect(json.brief.bn[1].points[0]).toMatch(/[\u0980-\u09FF]/);
    expect(json.brief.en[0].points[0]).toContain("DNCC-SIM-01"); // situation is engine-written
  });
  it("sends JSON mode, a low thinking level and an output cap, and no sampling settings (Gemini 3.x ignores them)", async () => {
    generate.mockResolvedValue({ text: goodText() });
    await post(ok);
    const config = generate.mock.calls[0][0].config;
    expect(config).toMatchObject({ responseMimeType: "application/json", maxOutputTokens: 12288, thinkingConfig: { thinkingLevel: "LOW" } });
    expect(config.abortSignal).toBeInstanceOf(AbortSignal);
    for (const k of ["temperature", "topP", "topK", "candidateCount"]) expect(config).not.toHaveProperty(k);
  });
  it("never gives the SDK httpOptions.timeout, because the SDK would send X-Server-Timeout and make Gemini answer 504 itself", async () => {
    generate.mockResolvedValue({ text: goodText() });
    await post(ok);
    expect(ctor.mock.calls[0][0]).toEqual({ apiKey: "test-key-not-real" });
  });
  it("retries once with the latest Flash alias when the model name is not found", async () => {
    generate.mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }));
    generate.mockResolvedValueOnce({ text: goodText() });
    expect((await (await post(ok)).json()).source).toBe("gemini");
    expect(generate.mock.calls.map((c) => c[0].model)).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
  });
  it("reports the HTTP status of a Gemini error so it can be diagnosed", async () => {
    generate.mockRejectedValue(upstream(400, "bad request"));
    expect(await (await post(ok)).json()).toMatchObject({ source: "offline", reason: "unavailable", httpStatus: 400 });
    // one single repeat without the thinking level, in case that parameter is what Gemini rejected; then it stops
    expect(generate.mock.calls.map((c) => Boolean(c[0].config.thinkingConfig))).toEqual([true, false]);
  });
  it("sends age-band data to Gemini and never puts the key in the prompt", async () => {
    generate.mockResolvedValue({ text: goodText() });
    await post(ok);
    const prompt = generate.mock.calls[0][0].contents as string;
    expect(prompt).toContain("ageBands");
    expect(prompt).not.toContain("test-key-not-real");
  });
  it.each([
    ["invalid JSON", { text: "sorry, here is a plan" }, "invalid_response"],
    ["empty reply", { text: "" }, "invalid_response"],
    ["wrong shape", { text: '{"en":{},"bn":{}}' }, "invalid_response"],
    ["invented numbers", { text: goodText().replace("Match stock", "Vaccinate 7,777 children in 3 days. Match stock") }, "invalid_response"],
  ])("falls back on %s", async (_n, reply, reason) => {
    generate.mockResolvedValue(reply);
    expect(await (await post(ok)).json()).toMatchObject({ source: "offline", reason });
  });
  it("does not retry malformed output; it falls back after one call", async () => {
    generate.mockResolvedValue({ text: "```json\n{ not json" });
    expect(await (await post(ok)).json()).toMatchObject({ source: "offline", reason: "invalid_response" });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not leak the key, key-like strings, prompt or reply into any log level", async () => {
    generate.mockRejectedValue(Object.assign(new Error("key test-key-not-real rejected; AIzaSyA1234567890abcdefghijklmnopqrstuv"), { status: 403 }));
    await post(ok);
    const all = logged();
    expect(all).not.toContain("test-key-not-real");
    expect(all).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(all).not.toContain("ageBands"); // the prompt
  });
});

describe("retries, timeouts and upstream errors (mocked SDK, fake timers)", () => {
  const good = () => ({ text: JSON.stringify(offlinePlan(f)), usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 3100, thoughtsTokenCount: 400 }, candidates: [{ finishReason: "STOP" }] });

  it("first attempt times out in the app, the retry succeeds", async () => {
    generate.mockReturnValueOnce(hang()).mockResolvedValueOnce(good());
    const json = await timed();
    expect(json.source).toBe("gemini");
    expect(generate).toHaveBeenCalledTimes(2);
    const attempts = lines("warn").filter((l) => l.event === "gemini_attempt");
    expect(attempts[0]).toMatchObject({ attempt: 1, outcome: "app_timeout", timeoutMs: 28000 });
  });
  it("aborts the upstream request when the app deadline fires", async () => {
    generate.mockReturnValueOnce(hang()).mockResolvedValueOnce(good());
    await timed();
    expect(generate.mock.calls[0][0].config.abortSignal.aborted).toBe(true);
    expect(generate.mock.calls[1][0].config.abortSignal.aborted).toBe(false);
  });
  it("both attempts time out: offline brief, reason 'timeout' (an app timeout, not a Gemini error), exactly two calls, within the Vercel limit", async () => {
    generate.mockImplementation(hang);
    vi.useFakeTimers();
    const pending = post(ok);
    await vi.advanceTimersByTimeAsync(60_000);
    const json = await (await pending).json();
    expect(json).toMatchObject({ source: "offline", reason: "timeout" });
    expect(json.httpStatus).toBeUndefined();
    expect(json.brief.en).toHaveLength(12);
    expect(generate).toHaveBeenCalledTimes(2);
    const done = lines("warn").find((l) => l.event === "brief_result")!;
    expect(done.totalMs).toBeLessThan(55_000); // under the 60 s Vercel limit and the 56 s browser timeout
    expect(done.totalMs).toBeGreaterThan(50_000); // it really used its budget: 28 s + backoff + the rest
  });
  it("504 twice: reason 'gemini_timeout' with httpStatus 504 (an upstream error, different from the app timeout)", async () => {
    generate.mockRejectedValue(upstream(504, "Deadline expired"));
    const json = await timed();
    expect(json).toMatchObject({ source: "offline", reason: "gemini_timeout", httpStatus: 504 });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(lines("error").find((l) => l.event === "gemini_failed")).toMatchObject({ kind: "upstream_timeout", origin: "gemini", httpStatus: 504 });
  });
  it("504 then success: the retry recovers", async () => {
    generate.mockRejectedValueOnce(upstream(504)).mockResolvedValueOnce(good());
    expect((await timed()).source).toBe("gemini");
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it.each([500, 502, 503])("%i is retried once; two failures give reason 'unavailable' with the status", async (status) => {
    generate.mockRejectedValue(upstream(status));
    expect(await timed()).toMatchObject({ source: "offline", reason: "unavailable", httpStatus: status });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("503 then success recovers", async () => {
    generate.mockRejectedValueOnce(upstream(503)).mockResolvedValueOnce(good());
    expect((await timed()).source).toBe("gemini");
  });
  it("429 is not retried: one call, reason 'gemini_rate_limited'", async () => {
    generate.mockRejectedValue(upstream(429, "quota"));
    expect(await timed()).toMatchObject({ source: "offline", reason: "gemini_rate_limited", httpStatus: 429 });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it.each([401, 403])("%i is not retried and gets its own reason, without details", async (status) => {
    generate.mockRejectedValue(upstream(status, "API key not valid test-key-not-real"));
    const json = await timed();
    expect(json).toMatchObject({ source: "offline", reason: "gemini_auth", httpStatus: status });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(json)).not.toContain("test-key-not-real");
  });
  it("a network error without a status is retried once", async () => {
    generate.mockRejectedValue(new TypeError("fetch failed"));
    expect(await timed()).toMatchObject({ source: "offline", reason: "unavailable" });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("never makes more than 3 upstream calls for one request", async () => {
    generate.mockRejectedValue(upstream(404));
    await timed();
    expect(generate.mock.calls.length).toBeLessThanOrEqual(3);
  });
  it("two identical requests at the same time call Gemini once", async () => {
    let release!: (v: unknown) => void;
    generate.mockReturnValueOnce(new Promise((r) => { release = r; }));
    const a = post(ok, "3.3.3.3"), b = post(ok, "4.4.4.4");
    await new Promise((r) => setTimeout(r, 20));
    release(good());
    const [x, y] = await Promise.all([a, b].map(async (p) => (await p).json()));
    expect(generate).toHaveBeenCalledTimes(1);
    expect(x.source).toBe("gemini"); expect(y.source).toBe("gemini");
    expect(x.requestId).not.toBe(y.requestId);
  });
  it("logs duration, model, attempt, status, request id and token usage, and returns the request id", async () => {
    generate.mockRejectedValueOnce(upstream(503)).mockResolvedValueOnce(good());
    const res = await (async () => { vi.useFakeTimers(); const p = post(ok); await vi.advanceTimersByTimeAsync(60_000); const r = await p; vi.useRealTimers(); return r; })();
    const json = await res.json();
    expect(res.headers.get("x-request-id")).toBe(json.requestId);
    const fail = lines("warn").find((l) => l.event === "gemini_attempt")!;
    expect(fail).toMatchObject({ requestId: json.requestId, model: "gemini-3.8-flash", attempt: 1, outcome: "upstream_unavailable", status: 503, thinking: true });
    expect(typeof fail.durationMs).toBe("number");
    const okLog = lines("info").find((l) => l.event === "gemini_attempt")!;
    expect(okLog).toMatchObject({ attempt: 2, outcome: "ok" });
    expect(lines("info").find((l) => l.event === "brief_result")).toMatchObject({ source: "gemini", attempts: 2, finishReason: "STOP", promptTokens: 900, outputTokens: 3100, thoughtTokens: 400 });
  });
});

describe("abuse protection", () => {
  it("falls back to the template after 5 requests per client per minute, but other clients still get Gemini", async () => {
    generate.mockResolvedValue({ text: JSON.stringify(offlinePlan(f)) });
    for (let i = 0; i < 5; i++) expect((await (await post(ok, "9.9.9.9")).json()).source).toBe("gemini");
    const limited = await (await post(ok, "9.9.9.9")).json();
    expect(limited).toMatchObject({ source: "offline", reason: "rate_limited" });
    expect(limited.retryAfterSec).toBeGreaterThan(0);
    expect((await (await post(ok, "8.8.8.8")).json()).source).toBe("gemini");
  });
});