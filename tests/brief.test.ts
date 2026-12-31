import { describe, expect, it } from "vitest";
import { AI_IDS, SECTION_IDS, combine, facts, offlinePlan, parseAiJson, requestSchema, validateAiText } from "../src/lib/brief";
import { scoreWards } from "../src/lib/engine";

const wards = scoreWards(200);
const f = facts(wards[0], wards, 20000, 0.6);
const BANGLA = /[\u0980-\u09FF]/;

describe("offline brief", () => {
  const brief = combine(f, offlinePlan(f));
  it("has the same 12 sections in English and Bangla", () => {
    expect(brief.en.map((s) => s.id)).toEqual([...SECTION_IDS]);
    expect(brief.bn.map((s) => s.id)).toEqual([...SECTION_IDS]);
    for (const l of ["en", "bn"] as const) brief[l].forEach((s) => expect(s.points.length).toBeGreaterThan(0));
  });
  it("writes Bangla points in Bangla script and English points without it", () => {
    brief.bn.forEach((s) => s.points.forEach((p) => expect(p).toMatch(BANGLA)));
    brief.en.forEach((s) => s.points.forEach((p) => expect(p).not.toMatch(BANGLA)));
  });
  it("uses formatted numbers taken from the engine, not unformatted ones", () => {
    const text = brief.en[0].points.join(" ");
    expect(text).toContain(f.ward);
    expect(text).toContain(f.underProtected.toLocaleString("en-US"));
    expect(text).toMatch(/\d,\d{3}/);
    expect(text).not.toMatch(/(?<![\d,])\d{4,}(?![\d,])/);
  });
  it("marks engine sections as model estimates and the rest as suggestions", () => {
    expect(brief.en[0].source).toBe("model");
    expect(brief.en[11].source).toBe("model");
    expect(brief.en[1].source).toBe("suggestion");
  });
  it("passes its own grounding check", () => expect(validateAiText(offlinePlan(f), f)).toBe(true));
  it("passes the age bands to the AI facts", () => {
    expect(f.ageBands).toHaveLength(5);
    expect(f.ageBands[0].ageMonths).toBe("6–8");
  });
});

describe("AI text validation", () => {
  const good = offlinePlan(f);
  const withPoint = (lang: "en" | "bn", text: string) => ({ ...good, [lang]: { ...good[lang], target_group: [text] } });
  it("accepts numbers that come from the facts and age ranges", () => {
    expect(validateAiText(withPoint("en", `Focus on ${f.underProtected.toLocaleString("en-US")} children aged 9–11 months.`), f)).toBe(true);
  });
  it("rejects invented numbers, links and wrong scripts", () => {
    expect(validateAiText(withPoint("en", "Vaccinate 7,777 children in 3 days."), f)).toBe(false);
    expect(validateAiText(withPoint("en", "See https://example.org for details."), f)).toBe(false);
    expect(validateAiText(withPoint("en", "এটি বাংলায় লেখা।"), f)).toBe(false);
    expect(validateAiText(withPoint("bn", "This is English only text."), f)).toBe(false);
    expect(validateAiText(withPoint("bn", "প্রায় ৭৭৭৭ শিশুকে টিকা দিন।"), f)).toBe(false);
  });
});

describe("parsing and request validation", () => {
  it("parses JSON with or without a code fence and throws on junk", () => {
    expect(parseAiJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseAiJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseAiJson("not json")).toThrow();
  });
  it("validates ward id, dose range and targeting", () => {
    expect(requestSchema.safeParse({ wardId: "DNCC-SIM-01", doses: 20000 }).data?.targeting).toBe(0.6);
    for (const bad of [{ wardId: "x", doses: 20000 }, { wardId: "DNCC-SIM-01", doses: 100 }, { wardId: "DNCC-SIM-01", doses: 2e6 }, { wardId: "DNCC-SIM-01", doses: 20000.5 }, { wardId: "DNCC-SIM-01", doses: 20000, targeting: 5 }])
      expect(requestSchema.safeParse(bad).success).toBe(false);
  });
  it("AI sections exclude the two engine-written sections", () => expect(AI_IDS).toHaveLength(10));
});