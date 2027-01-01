import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generate = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({ GoogleGenAI: class { models = { generateContent: generate }; } }));

import { POST } from "../src/app/api/brief/route";
import { facts, offlinePlan } from "../src/lib/brief";
import { resetLimits } from "../src/lib/limits";
import { scoreWards } from "../src/lib/engine";

const wards = scoreWards(200);
const f = facts(wards.find((w) => w.id === "DNCC-SIM-01")!, wards, 20000, 0.6);
const post = (body: unknown, ip = "1.1.1.1") =>
  POST(new Request("http://x/api/brief", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const ok = { wardId: "DNCC-SIM-01", doses: 20000, targeting: 0.6 };

beforeEach(() => { resetLimits(); generate.mockReset(); vi.stubEnv("GEMINI_API_KEY", "test-key-not-real"); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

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
  it("sends no sampling settings: Gemini 3.x rejects or ignores temperature", async () => {
    generate.mockResolvedValue({ text: goodText() });
    await post(ok);
    expect(generate.mock.calls[0][0].config).toEqual({ responseMimeType: "application/json" });
  });
  it("retries once with the latest Flash alias when the model name is not found", async () => {
    generate.mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }));
    generate.mockResolvedValueOnce({ text: goodText() });
    expect((await (await post(ok)).json()).source).toBe("gemini");
    expect(generate.mock.calls.map((c) => c[0].model)).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
  });
  it("reports the HTTP status of a Gemini error so it can be diagnosed", async () => {
    generate.mockRejectedValueOnce(Object.assign(new Error("bad request"), { status: 400 }));
    expect(await (await post(ok)).json()).toMatchObject({ source: "offline", reason: "unavailable", httpStatus: 400 });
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
  it("falls back when Gemini errors, rate-limits or times out", async () => {
    generate.mockRejectedValueOnce(Object.assign(new Error("boom"), { status: 500 }));
    expect((await (await post(ok)).json()).reason).toBe("unavailable");
    generate.mockRejectedValueOnce(Object.assign(new Error("quota"), { status: 429 }));
    expect((await (await post(ok)).json()).reason).toBe("gemini_rate_limited");
    vi.useFakeTimers();
    generate.mockReturnValueOnce(new Promise(() => {}));
    const pending = post(ok);
    await vi.advanceTimersByTimeAsync(31000);
    expect((await (await pending).json()).reason).toBe("timeout");
    vi.useRealTimers();
  });
  it("does not leak the key or response into logs", async () => {
    generate.mockRejectedValue(Object.assign(new Error("key test-key-not-real rejected"), { status: 403 }));
    await post(ok);
    expect(JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls)).not.toContain("test-key-not-real");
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