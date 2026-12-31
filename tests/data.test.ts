import { describe, expect, it } from "vitest";
import data from "../data/dataset.json";

describe("dataset integrity", () => {
  const ids = data.demographics.map((d) => d.ward_id);
  it("has 25 unique wards: 13 DNCC and 12 DSCC, all flagged synthetic", () => {
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
    expect(data.demographics.filter((d) => d.city_corporation === "DNCC")).toHaveLength(13);
    expect(data.demographics.filter((d) => d.city_corporation === "DSCC")).toHaveLength(12);
    expect(ids.every((id) => /^D[NS]CC-SIM-\d{2}$/.test(id))).toBe(true);
    expect(data.demographics.every((d) => d.is_synthetic && d.locality_mapping_verified === false && d.official_ward_no === null)).toBe(true);
  });
  it("has 125 cohorts, five bands per ward, with consistent non-negative counts", () => {
    expect(data.cohorts).toHaveLength(125);
    for (const id of ids) expect(data.cohorts.filter((c) => c.ward_id === id).map((c) => c.age_band_months).sort()).toEqual(["06-08", "09-11", "12-14", "15-23", "24-59"]);
    for (const c of data.cohorts) {
      const counts = [c.sample_zero_dose_n, c.sample_mcv0_only_n, c.sample_one_dose_9_11_n, c.sample_one_dose_12plus_n, c.sample_two_plus_doses_n, c.sample_unknown_status_n];
      expect(counts.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
      expect(counts.reduce((s, x) => s + x, 0)).toBe(c.coverage_sample_n);
      expect(c.cohort_population_low).toBeLessThanOrEqual(c.cohort_population_central);
      expect(c.cohort_population_central).toBeLessThanOrEqual(c.cohort_population_high);
      expect(c.cohort_population_low).toBeGreaterThanOrEqual(0);
      expect(c.is_synthetic).toBe(true);
      if (c.age_band_months === "06-08") expect(c.sample_two_plus_doses_n + c.sample_one_dose_9_11_n + c.sample_one_dose_12plus_n).toBe(0); // not yet eligible
    }
  });
  it("has 30 valid stockout events for known wards", () => {
    expect(data.stockouts).toHaveLength(30);
    expect(new Set(data.stockouts.map((s) => s.event_id)).size).toBe(30);
    for (const s of data.stockouts) {
      expect(ids).toContain(s.ward_id);
      expect(Date.parse(s.end_date)).toBeGreaterThanOrEqual(Date.parse(s.start_date));
      expect(Math.round((Date.parse(s.end_date) - Date.parse(s.start_date)) / 86400000) + 1).toBe(s.duration_days);
      expect(s.service_points_affected).toBeGreaterThan(0);
      expect(s.service_points_affected).toBeLessThanOrEqual(s.service_points_total);
      expect(s.is_synthetic).toBe(true);
    }
  });
});