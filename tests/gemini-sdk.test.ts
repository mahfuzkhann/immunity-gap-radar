/**
 * Runs the real route with the REAL @google/genai SDK over real HTTP, against a local fake Gemini server
 * (GOOGLE_GEMINI_BASE_URL). Real aborts, real 504 responses, real request headers.
 * This is NOT a test of Google's service: see README "Live Gemini check".
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/brief/route";
import { facts, offlinePlan } from "../src/lib/brief";
import { scoreWards } from "../src/lib/engine";
import { resetLimits } from "../src/lib/limits";
import { WARM_UP_TIMEOUT_MS, warmRouteCache } from "./helpers/warm-route";

const wards = scoreWards(200);
const f = facts(wards.find((w) => w.id === "DNCC-SIM-01")!, wards, 20000, 0.6);
const KEY = "fake-key-for-local-server";
type Seen = { url: string; headers: http.IncomingHttpHeaders; body: string; closedEarly: boolean };
let seen: Seen[] = [];
let script: ((n: number, res: http.ServerResponse) => void) = () => {};
let server: http.Server;

const geminiBody = (text: string) => JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 3000, thoughtsTokenCount: 200 } });
const goodBody = () => geminiBody(JSON.stringify(offlinePlan(f)));
const error = (res: http.ServerResponse, code: number, status: string) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { code, message: `${status} from fake`, status } })); };

const post = async () => {
  const res = await POST(new Request("http://x/api/brief", { method: "POST", headers: { "x-forwarded-for": "7.7.7.7" }, body: JSON.stringify({ wardId: "DNCC-SIM-01", doses: 20000, targeting: 0.6 }) }));
  return res.json();
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    const entry: Seen = { url: req.url ?? "", headers: req.headers, body, closedEarly: false };
    seen.push(entry);
    res.on("close", () => { if (!res.writableEnded) entry.closedEarly = true; });
    req.on("end", () => { entry.body = body; script(seen.length, res); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
beforeAll(warmRouteCache, WARM_UP_TIMEOUT_MS); // see helpers/warm-route.ts
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => {
  seen = []; resetLimits();
  vi.stubEnv("GEMINI_API_KEY", KEY);
  vi.stubEnv("GOOGLE_GEMINI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("GEMINI_ATTEMPT_TIMEOUT_MS", "1000");
  vi.stubEnv("GEMINI_TOTAL_BUDGET_MS", "4000");
  for (const m of ["error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("real SDK against a local fake Gemini server", () => {
  it("success: sends the key only as a header, a LOW thinking level and an output cap, and never X-Server-Timeout", async () => {
    script = (_n, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(goodBody()); };
    const json = await post();
    expect(json.source).toBe("gemini");
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toContain("gemini-3.8-flash:generateContent");
    expect(seen[0].headers["x-goog-api-key"]).toBe(KEY);
    expect(seen[0].headers["x-server-timeout"]).toBeUndefined();
    expect(seen[0].body).not.toContain(KEY);
    const cfg = JSON.parse(seen[0].body).generationConfig;
    expect(cfg).toMatchObject({ responseMimeType: "application/json", maxOutputTokens: 12288, thinkingConfig: { thinkingLevel: "LOW" } });
  });
  it("real 504 from upstream twice: offline, reason gemini_timeout, status 504, two requests", async () => {
    script = (_n, res) => error(res, 504, "DEADLINE_EXCEEDED");
    const json = await post();
    expect(json).toMatchObject({ source: "offline", reason: "gemini_timeout", httpStatus: 504 });
    expect(seen).toHaveLength(2);
    expect(json.brief.bn).toHaveLength(12);
  });
  it("real 503 then a valid answer: the retry recovers", async () => {
    script = (n, res) => { if (n === 1) error(res, 503, "UNAVAILABLE"); else { res.writeHead(200, { "content-type": "application/json" }); res.end(goodBody()); } };
    expect((await post()).source).toBe("gemini");
    expect(seen).toHaveLength(2);
  });
  it("real 429: one request only", async () => {
    script = (_n, res) => error(res, 429, "RESOURCE_EXHAUSTED");
    expect(await post()).toMatchObject({ source: "offline", reason: "gemini_rate_limited", httpStatus: 429 });
    expect(seen).toHaveLength(1);
  });
  it("real hang then success: the app aborts the first connection and the retry succeeds", async () => {
    script = (n, res) => { if (n === 1) return; /* never answer */ res.writeHead(200, { "content-type": "application/json" }); res.end(goodBody()); };
    const t0 = Date.now();
    const json = await post();
    expect(json.source).toBe("gemini");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1000);
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(seen).toHaveLength(2);
    await vi.waitFor(() => expect(seen[0].closedEarly).toBe(true)); // the abort really closed the socket
  }, 15_000);
  it("real hang twice: reason 'timeout' (app-generated), no HTTP status, two requests, offline brief", async () => {
    script = () => {};
    const json = await post();
    expect(json).toMatchObject({ source: "offline", reason: "timeout" });
    expect(json.httpStatus).toBeUndefined();
    expect(seen).toHaveLength(2);
  }, 15_000);
  it("real malformed JSON from the model: offline, reason invalid_response, no retry", async () => {
    script = (_n, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(geminiBody("Sorry, here is your plan: {")); };
    expect(await post()).toMatchObject({ source: "offline", reason: "invalid_response" });
    expect(seen).toHaveLength(1);
  });
  it("real 400 on the thinking parameter: repeats once without it and then succeeds", async () => {
    script = (n, res) => { if (n === 1) error(res, 400, "INVALID_ARGUMENT"); else { res.writeHead(200, { "content-type": "application/json" }); res.end(goodBody()); } };
    expect((await post()).source).toBe("gemini");
    expect(JSON.parse(seen[0].body).generationConfig.thinkingConfig).toBeDefined();
    expect(JSON.parse(seen[1].body).generationConfig.thinkingConfig).toBeUndefined();
  });
});