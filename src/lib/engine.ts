import data from "../../data/dataset.json";
import config from "../../data/model_config.json";

export type Cohort = (typeof data.cohorts)[number];
export type Stockout = (typeof data.stockouts)[number];
export type Risk = "Critical" | "High" | "Moderate" | "Low";
type VE = { d911: number; d12: number; d2: number };

const ve = config.vaccine_effectiveness;
const RANGES = [ve.one_dose_9_11_months, ve.one_dose_12_plus_months, ve.two_or_more_doses];
/** Central vaccine effectiveness (Uzicanin & Zimmerman 2011, verified-history analysis). */
export const CENTRAL_VE: VE = { d911: RANGES[0].median, d12: RANGES[1].median, d2: RANGES[2].median };
/** Priority-score thresholds live in data/model_config.json, highest first. */
export const RISK_BANDS = config.risk_bands as { min: number; label: Risk }[];
export const SIM = config.simulator;
export const MODEL = { seed: config.seed, iterations: config.uncertainty.monte_carlo_iterations, weights: config.priority_weights };

/** [zero dose, MCV0 only, one dose at 9-11m, one dose at 12m+, two or more doses] */
const known = (c: Cohort) => [c.sample_zero_dose_n, c.sample_mcv0_only_n, c.sample_one_dose_9_11_n, c.sample_one_dose_12plus_n, c.sample_two_plus_doses_n];
/** Share of each category still unprotected. Zero-dose and MCV0-only count as fully unprotected. */
const residual = (v: VE) => [1, 1, 1 - v.d911, 1 - v.d12, 1 - v.d2];
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/**
 * Unprotected share of one age band.
 * unknownAs undefined: unknown records behave like known ones (central estimate).
 * unknownAs 1: every unknown record counts as unprotected (conservative).
 * Invalid counts throw instead of silently becoming zero.
 */
export function unprotectedShare(c: Cohort, unknownAs?: number): number {
  const k = known(c), n = sum(k), unknown = c.sample_unknown_status_n;
  if ([...k, unknown].some((x) => !Number.isFinite(x) || x < 0) || n + unknown !== c.coverage_sample_n || n === 0)
    throw new Error(`Invalid vaccination counts: ${c.ward_id} ${c.age_band_months}`);
  const u = dot(k, residual(CENTRAL_VE)) / n;
  return (u * n + (unknownAs ?? u) * unknown) / (n + unknown);
}

/** Service-point-equivalent stockout days. Overlapping events count once per day (the larger share wins). */
export function stockoutDays(events: Stockout[]): number {
  const days = new Map<number, number>();
  for (const e of events)
    for (let t = Date.parse(e.start_date); t <= Date.parse(e.end_date); t += 86400000)
      days.set(t, Math.max(days.get(t) ?? 0, e.service_points_affected / e.service_points_total));
  return sum([...days.values()]);
}

/** Percentile rank in 0-1. Ties take the average rank; fewer than two values gives 0. */
export function percentileRanks(x: number[]): number[] {
  return x.map((v) => (x.length < 2 ? 0 : (x.filter((y) => y < v).length + (x.filter((y) => y === v).length - 1) / 2) / (x.length - 1)));
}

/** Seeded random numbers so every run gives the same output. */
export function makeRandom(seed: number) {
  let s = seed;
  const uni = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uni() || 1e-12)) * Math.cos(2 * Math.PI * uni());
  const triangular = (lo: number, mode: number, hi: number) => {
    if (hi === lo) return lo;
    const r = uni(), f = (mode - lo) / (hi - lo);
    return r < f ? lo + Math.sqrt(r * (hi - lo) * (mode - lo)) : hi - Math.sqrt((1 - r) * (hi - lo) * (hi - mode));
  };
  /** Two-piece normal whose median and quartiles match the published median and IQR. */
  const splitNormal = (median: number, q1: number, q3: number) => {
    const z = normal();
    const sd = ((z < 0 ? median - q1 : q3 - median) / 0.6745);
    return Math.min(0.999, Math.max(0.3, median + z * sd));
  };
  const gamma = (a: number): number => {
    if (a < 1) return gamma(a + 1) * Math.pow(uni() || 1e-12, 1 / a);
    const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const z = normal();
      const v = (1 + c * z) ** 3;
      if (v > 0 && Math.log(uni() || 1e-12) < (z * z) / 2 + d - d * v + d * Math.log(v)) return d * v;
    }
  };
  return { uni, normal, triangular, splitNormal, gamma };
}

/** Dose categories that are possible at each age; impossible ones get no prior. */
const ELIGIBLE: Record<string, number[]> = { "06-08": [0, 1], "09-11": [0, 1, 2], "12-14": [0, 1, 2, 3] };

/** Monte Carlo over population, vaccination-status sampling, unknown records and vaccine effectiveness. */
export function simulate(cohorts: Cohort[], iterations: number, seed: number) {
  const rng = makeRandom(seed), prior = config.uncertainty.jeffreys_prior;
  const out = Array.from({ length: iterations }, () => {
    const [d911, d12, d2] = RANGES.map((r) => rng.splitNormal(r.median, r.iqr_low, r.iqr_high));
    const res = residual({ d911, d12, d2 });
    return sum(cohorts.map((c) => {
      const k = known(c), idx = ELIGIBLE[c.age_band_months] ?? [0, 1, 2, 3, 4];
      // Cluster surveys carry less information than simple random samples: divide counts by the design effect.
      const deff = c.design_effect > 1 ? c.design_effect : 1;
      const g = idx.map((i) => rng.gamma(k[i] / deff + prior));
      const gu = rng.gamma(c.sample_unknown_status_n / deff + prior);
      const u = dot(g, idx.map((i) => res[i])) / sum(g);
      const share = (u * sum(g) + (u + (1 - u) * rng.uni()) * gu) / (sum(g) + gu);
      return share * rng.triangular(c.cohort_population_low, c.cohort_population_central, c.cohort_population_high);
    }));
  }).sort((a, b) => a - b);
  const q = (p: number) => out[Math.floor(p * (out.length - 1))];
  return { p10: q(0.1), p50: q(0.5), p90: q(0.9) };
}

/** Expected protection from one catch-up dose given to an unvaccinated child in this band. */
const bandGain = (band: string) => (band === "06-08" ? 0 : band === "09-11" ? CENTRAL_VE.d911 : CENTRAL_VE.d12);

export function scoreWards(iterations: number = MODEL.iterations) {
  const rows = data.demographics.map((d, i) => {
    const cohorts = data.cohorts.filter((c) => c.ward_id === d.ward_id);
    if (cohorts.length !== 5) throw new Error(`Expected 5 age bands: ${d.ward_id}`);
    const total = (unknownAs?: number) => sum(cohorts.map((c) => c.cohort_population_central * unprotectedShare(c, unknownAs)));
    const bands = cohorts.map((c) => {
      const k = known(c);
      const N = c.cohort_population_central;
      return { band: c.age_band_months, children: N, underProtected: N * unprotectedShare(c), unvaccinated: (N * (k[0] + k[1])) / sum(k) };
    });
    const children = sum(bands.map((b) => b.children));
    const gap = total();
    const catchUp = bands.filter((b) => b.band !== "06-08");
    const reachable = sum(catchUp.map((b) => b.unvaccinated));
    const events = data.stockouts.filter((s) => s.ward_id === d.ward_id);
    const sim = simulate(cohorts, iterations, MODEL.seed + i);
    return {
      id: d.ward_id, city: d.city_corporation, type: d.settlement_archetype.replace("_", " "), children, gap, bands,
      /** Children with no routine dose (zero-dose or early-dose only), all ages. */
      unvaccinated: sum(bands.map((b) => b.unvaccinated)),
      /** Unvaccinated children aged 9-59 months, who a catch-up dose can protect. */
      reachable,
      /** Average protection gained per catch-up dose given to one of them. */
      gainPerChild: reachable > 0 ? sum(catchUp.map((b) => b.unvaccinated * bandGain(b.band))) / reachable : 0,
      infants: bands.find((b) => b.band === "06-08")?.children ?? 0,
      low: total(1 - CENTRAL_VE.d2), high: total(1),
      igr: children ? (100 * gap) / children : 0,
      density: d.population_density, slum: children ? d.slum_children_6_59m_est / d.total_children_6_59m_est : 0,
      stockout: stockoutDays(events), stockoutEvents: events.length,
      ...sim, uncertainty: 100 * Math.min((sim.p90 - sim.p10) / (2 * Math.max(sim.p50, 1)), 1),
    };
  });
  const w = MODEL.weights;
  const parts = ([
    ["Number of under-protected children", "gap", w.susceptible_burden],
    ["Share of children under-protected", "igr", w.immunity_gap_rate],
    ["Population density", "density", w.population_density],
    ["Informal-settlement share", "slum", w.slum_child_share],
    ["Vaccine stockouts", "stockout", w.stockout_disruption],
  ] as const).map(([label, key, weight]) => ({ label, max: 100 * weight, ranks: percentileRanks(rows.map((r) => r[key])) }));
  return rows.map((r, i) => {
    const factors = parts.map((p) => ({ label: p.label, points: p.max * p.ranks[i], max: p.max }));
    const score = sum(factors.map((f) => f.points)); // all five terms are added
    return { ...r, factors, score, risk: (RISK_BANDS.find((b) => score >= b.min) ?? RISK_BANDS[RISK_BANDS.length - 1]).label };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((r, i) => ({ ...r, rank: i + 1 }));
}
export type Ward = ReturnType<typeof scoreWards>[number];