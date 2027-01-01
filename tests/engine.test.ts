import { describe, expect, it } from "vitest";
import data from "../data/dataset.json";
import config from "../data/model_config.json";
import { CENTRAL_VE, makeRandom, percentileRanks, scoreWards, simulate, stockoutDays, unprotectedShare } from "../src/lib/engine";

const base = data.cohorts.find((c) => c.age_band_months === "24-59")!;
const cohort = { ...base, sample_zero_dose_n: 50, sample_mcv0_only_n: 0, sample_one_dose_9_11_n: 0, sample_one_dose_12plus_n: 0, sample_two_plus_doses_n: 40, sample_unknown_status_n: 10, coverage_sample_n: 100 };
const event = { ...data.stockouts[0], start_date: "2025-01-01", end_date: "2025-01-10", service_points_total: 4, service_points_affected: 2 };
const wards = scoreWards(300);

describe("vaccination status", () => {
  it("weights each dose history by its residual susceptibility", () => {
    expect(unprotectedShare(cohort)).toBeCloseTo((50 + 40 * (1 - CENTRAL_VE.d2)) / 90);
    const mixed = { ...cohort, sample_zero_dose_n: 10, sample_mcv0_only_n: 10, sample_one_dose_9_11_n: 20, sample_one_dose_12plus_n: 20, sample_two_plus_doses_n: 40, sample_unknown_status_n: 0 };
    expect(unprotectedShare(mixed)).toBeCloseTo((20 + 20 * 0.16 + 20 * 0.075 + 40 * 0.059) / 100);
  });
  it("never counts an early-dose-only child as protected", () => {
    const early = { ...cohort, sample_zero_dose_n: 0, sample_mcv0_only_n: 90, sample_two_plus_doses_n: 0 };
    expect(unprotectedShare(early)).toBeCloseTo(1);
  });
  it("keeps unknown records separate from zero-dose records", () => {
    const central = unprotectedShare(cohort);
    expect(central).toBeCloseTo((50 + 40 * 0.059) / 90); // unknown behave like known
    expect(unprotectedShare(cohort, 1)).toBeCloseTo((central * 90 + 10) / 100); // conservative
    expect(unprotectedShare(cohort, 1)).toBeGreaterThan(central);
  });
  it("rejects inconsistent, negative or empty counts instead of guessing", () => {
    expect(() => unprotectedShare({ ...cohort, coverage_sample_n: 99 })).toThrow();
    expect(() => unprotectedShare({ ...cohort, sample_zero_dose_n: -1 })).toThrow();
    expect(() => unprotectedShare({ ...cohort, sample_zero_dose_n: 0, sample_two_plus_doses_n: 0, sample_unknown_status_n: 100 })).toThrow();
    expect(() => unprotectedShare({ ...cohort, sample_zero_dose_n: Number.NaN })).toThrow();
  });
});

describe("ranks and stockouts", () => {
  it("averages tied ranks and handles tiny inputs", () => {
    expect(percentileRanks([1, 2, 2, 3])).toEqual([0, 0.5, 0.5, 1]);
    expect(percentileRanks([5])).toEqual([0]);
    expect(percentileRanks([])).toEqual([]);
  });
  it("counts overlapping stockouts once per day", () => {
    expect(stockoutDays([event])).toBeCloseTo(5);
    expect(stockoutDays([event, event])).toBeCloseTo(5);
    expect(stockoutDays([event, { ...event, start_date: "2025-01-06", end_date: "2025-01-15", service_points_affected: 4 }])).toBeCloseTo(5 * 0.5 + 5 * 1 + 5 * 1); // days 1-5 half, 6-10 overlap (larger share wins), 11-15 full
    expect(stockoutDays([])).toBe(0);
  });
});

describe("priority score", () => {
  it("uses five positive weights that sum to 1", () => {
    const w = Object.values(config.priority_weights);
    expect(w).toHaveLength(5);
    expect(w.every((x) => x > 0)).toBe(true);
    expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(1);
  });
  it("equals 100 x the weighted sum of percentile ranks, recomputed independently", () => {
    const w = config.priority_weights;
    const r = (f: (x: (typeof wards)[number]) => number) => percentileRanks(wards.map(f));
    const [a, b, c, d, e] = [r((x) => x.gap), r((x) => x.igr), r((x) => x.density), r((x) => x.slum), r((x) => x.stockout)];
    wards.forEach((x) => {
      const i = wards.findIndex((y) => y.id === x.id);
      expect(x.score).toBeCloseTo(100 * (w.susceptible_burden * a[i] + w.immunity_gap_rate * b[i] + w.population_density * c[i] + w.slum_child_share * d[i] + w.stockout_disruption * e[i]), 6);
    });
  });
  it("orders and numbers wards by score and assigns documented risk bands", () => {
    expect(wards).toHaveLength(25);
    wards.forEach((x, i) => {
      expect(x.rank).toBe(i + 1);
      expect(x.score).toBeGreaterThanOrEqual(0);
      expect(x.score).toBeLessThanOrEqual(100);
      const band = config.risk_bands.find((b) => x.score >= b.min)!;
      expect(x.risk).toBe(band.label);
      if (i) expect(wards[i - 1].score).toBeGreaterThanOrEqual(x.score);
    });
  });
});

describe("estimates and uncertainty", () => {
  it("splits the gap into reachable, infant and residual parts consistently", () => {
    for (const x of wards) {
      expect(x.gap).toBeGreaterThan(0);
      expect(x.unvaccinated).toBeLessThanOrEqual(x.gap + 1e-6);
      expect(x.reachable + x.infants).toBeCloseTo(x.unvaccinated, 6);
      expect(x.gainPerChild).toBeGreaterThanOrEqual(CENTRAL_VE.d911);
      expect(x.gainPerChild).toBeLessThanOrEqual(CENTRAL_VE.d12);
      expect(x.low).toBeLessThanOrEqual(x.gap);
      expect(x.gap).toBeLessThanOrEqual(x.high);
    }
  });
  it("orders P10 <= P50 <= P90 and keeps uncertainty within 0-100", () => {
    for (const x of wards) {
      expect(x.p10).toBeLessThanOrEqual(x.p50);
      expect(x.p50).toBeLessThanOrEqual(x.p90);
      expect(x.uncertainty).toBeGreaterThanOrEqual(0);
      expect(x.uncertainty).toBeLessThanOrEqual(100);
    }
  });
  it("is reproducible for a fixed seed and varies with the seed", () => {
    expect(scoreWards(300)).toEqual(wards);
    const c = data.cohorts.filter((x) => x.ward_id === "DNCC-SIM-01");
    expect(simulate(c, 200, 1)).toEqual(simulate(c, 200, 1));
    expect(simulate(c, 200, 1).p50).not.toBe(simulate(c, 200, 2).p50);
  });
  it("draws vaccine effectiveness whose median and quartiles match the published ones", () => {
    const rng = makeRandom(7), r = config.vaccine_effectiveness.one_dose_9_11_months;
    const xs = Array.from({ length: 20000 }, () => rng.splitNormal(r.median, r.iqr_low, r.iqr_high)).sort((a, b) => a - b);
    expect(xs[10000]).toBeCloseTo(r.median, 1);
    expect(xs[5000]).toBeCloseTo(r.iqr_low, 1);
    expect(xs[15000]).toBeCloseTo(r.iqr_high, 1);
  });
  it("widens the range when the survey design effect is larger", () => {
    const c = data.cohorts.filter((x) => x.ward_id === "DNCC-SIM-01");
    const width = (deff: number) => { const r = simulate(c.map((x) => ({ ...x, design_effect: deff })), 1500, 3); return r.p90 - r.p10; };
    expect(width(4)).toBeGreaterThan(width(1));
  });
  it("handles a zero-population cohort", () => {
    const empty = data.cohorts.filter((x) => x.ward_id === "DNCC-SIM-01").map((x) => ({ ...x, cohort_population_low: 0, cohort_population_central: 0, cohort_population_high: 0 }));
    expect(simulate(empty, 50, 1)).toEqual({ p10: 0, p50: 0, p90: 0 });
  });
});