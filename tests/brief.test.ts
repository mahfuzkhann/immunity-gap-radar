import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/brief/route";

const post = (body: unknown) => POST(new Request("http://x/api/brief", { method: "POST", body: JSON.stringify(body) }));
afterEach(() => vi.unstubAllEnvs());

describe("brief API", () => {
  it("rejects invalid input", async () => {
    expect((await post({ wardId: "x", doses: 1 })).status).toBe(400);
    expect((await post({ wardId: "DNCC-SIM-99", doses: 5000 })).status).toBe(404);
  });
  it("falls back to a bilingual brief without a key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const json = await (await post({ wardId: "DNCC-SIM-01", doses: 20000 })).json();
    expect(json.source).toBe("offline");
    expect(json.brief.en[0].points[0]).toContain("DNCC-SIM-01");
    expect(json.brief.bn.length).toBe(json.brief.en.length);
  });
});