import { describe, expect, it } from "vitest";
import { CENTRAL_VE, scoreWards } from "../src/lib/engine";
import { allocate, hypotheticalCasesAverted, simulateCampaign } from "../src/lib/simulator";

const wards = scoreWards(200);
const total = (o: Record<string, number>) => Object.values(o).reduce((s, x) => s + x, 0);

describe("dose allocation", () => {
  it("never allocates more than available or more than a ward can use", () => {
    for (const t of [1, 0.6, 0.1]) for (const doses of [0, 5000, 20000, 100000, 1e7]) {
      const a = allocate(wards, doses, t);
      expect(total(a)).toBeLessThanOrEqual(doses);
      for (const w of wards) expect(a[w.id] * t).toBeLessThanOrEqual(w.reachable + 1e-9);
    }
  });
  it("uses every dose when capacity allows, and stops at total capacity otherwise", () => {
    expect(total(allocate(wards, 20000, 0.6))).toBe(20000);
    const cap = wards.reduce((s, w) => s + Math.floor(w.reachable / 0.6), 0);
    expect(total(allocate(wards, 1e8, 0.6))).toBe(cap);
  });
  it("never decreases a ward's doses when more doses are available", () => {
    const small = allocate(wards, 10000, 0.6), large = allocate(wards, 30000, 0.6);
    for (const w of wards) expect(large[w.id]).toBeGreaterThanOrEqual(small[w.id]);
  });
  it("gives the top-ranked ward more than the lowest, and handles bad input", () => {
    const a = allocate(wards, 10000, 0.6);
    expect(a[wards[0].id]).toBeGreaterThan(a[wards[24].id]);
    expect(total(allocate(wards, Number.NaN))).toBe(0);
    expect(total(allocate(wards, -5))).toBe(0);
    expect(total(allocate([], 1000))).toBe(0);
    expect(allocate([{ id: "x", reachable: 0, score: 50 }], 1000)).toEqual({ x: 0 });
  });
});

describe("campaign outcomes", () => {
  it("credits protection only to reached unvaccinated children, using dose-specific effectiveness", () => {
    const s = simulateCampaign(wards, 20000, 0.6);
    expect(s.totals.protectedN).toBeLessThanOrEqual(s.totals.reached * CENTRAL_VE.d12 + 1e-6);
    expect(s.totals.protectedN).toBeGreaterThanOrEqual(s.totals.reached * CENTRAL_VE.d911 - 1e-6);
    expect(s.totals.reached).toBeLessThanOrEqual(20000 * 0.6 + 1e-6);
  });
  it("keeps the remaining gap consistent and never below the vaccinated residual", () => {
    const s = simulateCampaign(wards, 1e8, 1);
    const gap = wards.reduce((a, w) => a + w.gap, 0);
    expect(s.totals.remainingGap).toBeCloseTo(gap - s.totals.protectedN, 4);
    expect(s.totals.remainingGap).toBeGreaterThan(0); // infants and residual susceptibility stay
    expect(s.totals.unreachedUnvaccinated).toBeLessThan(wards.length + 1);
  });
  it("lower targeting accuracy protects fewer children for the same doses", () => {
    expect(simulateCampaign(wards, 20000, 0.3).totals.protectedN).toBeLessThan(simulateCampaign(wards, 20000, 1).totals.protectedN);
  });
  it("labels cases averted as simply protected x assumed attack rate", () => {
    expect(hypotheticalCasesAverted(1000, 0.1)).toBeCloseTo(100);
    expect(hypotheticalCasesAverted(1000, 0)).toBe(0);
    expect(hypotheticalCasesAverted(1000, -1)).toBe(0);
  });
});