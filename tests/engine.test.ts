import { describe, expect, it } from "vitest";
import data from "../data/dataset.json";
import { allocate, percentileRanks, scoreWards, stockoutDays, unprotectedShare } from "../src/lib/engine";

const cohort = { ...data.cohorts[0], sample_zero_dose_n: 50, sample_mcv0_only_n: 0, sample_one_dose_9_11_n: 0,
  sample_one_dose_12plus_n: 0, sample_two_plus_doses_n: 40, sample_unknown_status_n: 10, coverage_sample_n: 100 };

describe("engine", () => {
  const wards = scoreWards(500);
  it("handles unknown status separately", () => {
    const u = (50 + 40 * 0.059) / 90;
    expect(unprotectedShare(cohort)).toBeCloseTo(u);
    expect(unprotectedShare(cohort, 1)).toBeCloseTo((u * 90 + 10) / 100);
  });
  it("rejects inconsistent counts", () => {
    expect(() => unprotectedShare({ ...cohort, coverage_sample_n: 99 })).toThrow();
  });
  it("averages tied ranks", () => expect(percentileRanks([1, 2, 2, 3])).toEqual([0, 0.5, 0.5, 1]));
  it("counts overlapping stockouts once", () => {
    const e = { ...data.stockouts[0], start_date: "2025-01-01", end_date: "2025-01-10", service_points_total: 4, service_points_affected: 2 };
    expect(stockoutDays([e, e])).toBeCloseTo(5);
  });
  it("scores 25 wards with ordered intervals, reproducibly", () => {
    expect(wards).toHaveLength(25);
    for (const w of wards) {
      expect(w.p10).toBeLessThanOrEqual(w.p50);
      expect(w.p50).toBeLessThanOrEqual(w.p90);
      expect(w.score).toBeGreaterThanOrEqual(0);
      expect(w.score).toBeLessThanOrEqual(100);
    }
    expect(scoreWards(500)).toEqual(wards);
  });
  it("never over-allocates", () => {
    for (const doses of [5000, 1e6]) {
      const a = allocate(wards, doses);
      expect(Object.values(a).reduce((s, x) => s + x, 0)).toBeLessThanOrEqual(doses);
      for (const w of wards) expect(a[w.id]).toBeLessThanOrEqual(w.gap);
    }
  });
});