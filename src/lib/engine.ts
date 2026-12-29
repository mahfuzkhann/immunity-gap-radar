import data from "../../data/dataset.json";
import config from "../../data/model_config.json";

export type Cohort = (typeof data.cohorts)[number];
type Stockout = (typeof data.stockouts)[number];
type VE = { d911: number; d12: number; d2: number };

const ve = config.vaccine_effectiveness;
const RANGES = [ve.one_dose_9_11_months, ve.one_dose_12_plus_months, ve.two_or_more_doses];
export const CENTRAL_VE: VE = { d911: RANGES[0].median, d12: RANGES[1].median, d2: RANGES[2].median };
/** Relative priority bands (score 0-100), highest first. */
export const RISK_BANDS = [[75, "Critical"], [55, "High"], [35, "Moderate"], [0, "Low"]] as const;

/** [zero, mcv0 only, one dose 9-11m, one dose 12m+, two doses] */
const known = (c: Cohort) => [c.sample_zero_dose_n, c.sample_mcv0_only_n, c.sample_one_dose_9_11_n, c.sample_one_dose_12plus_n, c.sample_two_plus_doses_n];
const residual = (v: VE) => [1, 1, 1 - v.d911, 1 - v.d12, 1 - v.d2];
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** Unprotected share. unknownAs: undefined = same as known records (central). */
export function unprotectedShare(c: Cohort, unknownAs?: number): number {
  const k = known(c), n = sum(k), unknown = c.sample_unknown_status_n;
  if ([...k, unknown].some((x) => !Number.isFinite(x) || x < 0) || n + unknown !== c.coverage_sample_n || n === 0)
    throw new Error(`Invalid vaccination counts: ${c.ward_id} ${c.age_band_months}`);
  const u = dot(k, residual(CENTRAL_VE)) / n;
  return (u * n + (unknownAs ?? u) * unknown) / (n + unknown);
}

/** Service-point-equivalent days. Overlapping events count once per day. */
export function stockoutDays(events: Stockout[]): number {
  const days = new Map<number, number>();
  for (const e of events)
    for (let t = Date.parse(e.start_date); t <= Date.parse(e.end_date); t += 86400000)
      days.set(t, Math.max(days.get(t) ?? 0, e.service_points_affected / e.service_points_total));
  return sum([...days.values()]);
}

/** Percentile rank 0-1; ties take the average rank. */
export function percentileRanks(x: number[]): number[] {
  return x.map((v) => x.length < 2 ? 0 : (x.filter((y) => y < v).length + (x.filter((y) => y === v).length - 1) / 2) / (x.length - 1));
}

function makeRandom(seed: number) {
  let s = seed;
  const uni = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const triangular = (lo: number, mode: number, hi: number) => {
    if (hi === lo) return lo;
    const r = uni(), f = (mode - lo) / (hi - lo);
    return r < f ? lo + Math.sqrt(r * (hi - lo) * (mode - lo)) : hi - Math.sqrt((1 - r) * (hi - lo) * (hi - mode));
  };
  const gamma = (a: number): number => { // Marsaglia-Tsang
    if (a < 1) return gamma(a + 1) * Math.pow(uni() || 1e-12, 1 / a);
    const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const z = Math.sqrt(-2 * Math.log(uni() || 1e-12)) * Math.cos(2 * Math.PI * uni());
      const v = (1 + c * z) ** 3;
      if (v > 0 && Math.log(uni() || 1e-12) < z * z / 2 + d - d * v + d * Math.log(v)) return d * v;
    }
  };
  return { uni, triangular, gamma };
}

/** Dose categories possible at each age; impossible ones get no prior. */
const ELIGIBLE: Record<string, number[]> = { "06-08": [0, 1], "09-11": [0, 1, 2], "12-14": [0, 1, 2, 3] };

export function simulate(cohorts: Cohort[], iterations: number, seed: number) {
  const rng = makeRandom(seed), prior = config.uncertainty.jeffreys_prior;
  const out = Array.from({ length: iterations }, () => {
    const [d911, d12, d2] = RANGES.map((r) => rng.triangular(r.iqr_low, r.median, r.iqr_high));
    const res = residual({ d911, d12, d2 });
    return sum(cohorts.map((c) => {
      const k = known(c), idx = ELIGIBLE[c.age_band_months] ?? [0, 1, 2, 3, 4];
      const g = idx.map((i) => rng.gamma(k[i] + prior));
      const gu = rng.gamma(c.sample_unknown_status_n + prior);
      const u = dot(g, idx.map((i) => res[i])) / sum(g);
      const share = (u * sum(g) + (u + (1 - u) * rng.uni()) * gu) / (sum(g) + gu);
      return share * rng.triangular(c.cohort_population_low, c.cohort_population_central, c.cohort_population_high);
    }));
  }).sort((a, b) => a - b);
  const q = (p: number) => out[Math.floor(p * (out.length - 1))];
  return { p10: q(0.1), p50: q(0.5), p90: q(0.9) };
}

export function scoreWards(iterations = config.uncertainty.monte_carlo_iterations) {
  const rows = data.demographics.map((d, i) => {
    const cohorts = data.cohorts.filter((c) => c.ward_id === d.ward_id);
    if (cohorts.length !== 5) throw new Error(`Expected 5 age bands: ${d.ward_id}`);
    const total = (unknownAs?: number) => sum(cohorts.map((c) => c.cohort_population_central * unprotectedShare(c, unknownAs)));
    const children = sum(cohorts.map((c) => c.cohort_population_central));
    const gap = total();
    const sim = simulate(cohorts, iterations, config.seed + i);
    return {
      id: d.ward_id, type: d.settlement_archetype.replace("_", " "), children, gap,
      low: total(1 - CENTRAL_VE.d2), high: total(1),
      igr: children ? (100 * gap) / children : 0,
      density: d.population_density, slum: children ? d.slum_children_6_59m_est / d.total_children_6_59m_est : 0,
      stockout: stockoutDays(data.stockouts.filter((s) => s.ward_id === d.ward_id)),
      ...sim, uncertainty: 100 * Math.min((sim.p90 - sim.p10) / (2 * Math.max(sim.p50, 1)), 1),
    };
  });
  const w = config.priority_weights;
  const parts = ([["Under-protected children", "gap", w.susceptible_burden], ["Gap rate", "igr", w.immunity_gap_rate],
    ["Density", "density", w.population_density], ["Slum share", "slum", w.slum_child_share],
    ["Stockouts", "stockout", w.stockout_disruption]] as const)
    .map(([label, key, weight]) => ({ label, max: 100 * weight, ranks: percentileRanks(rows.map((r) => r[key])) }));
  return rows.map((r, i) => {
    const factors = parts.map((p) => ({ label: p.label, points: p.max * p.ranks[i], max: p.max }));
    const score = sum(factors.map((f) => f.points));
    return { ...r, factors, score, risk: RISK_BANDS.find(([min]) => score >= min)![1] };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((r, i) => ({ ...r, rank: i + 1 }));
}
export type Ward = ReturnType<typeof scoreWards>[number];

/** Doses weighted by gap x score, capped at each ward's gap, leftovers redistributed. */
export function allocate(wards: Pick<Ward, "id" | "gap" | "score">[], doses: number): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(wards.map((w) => [w.id, 0]));
  let left = Math.max(0, Math.floor(doses));
  let open = wards.filter((w) => w.gap >= 1 && w.score > 0);
  while (left > 0 && open.length) {
    const total = sum(open.map((w) => w.gap * w.score)), pool = left;
    let given = 0;
    for (const w of open) {
      const n = Math.min(Math.floor((pool * w.gap * w.score) / total), Math.floor(w.gap) - out[w.id]);
      out[w.id] += n; given += n;
    }
    if (!given) break;
    left -= given;
    open = open.filter((w) => out[w.id] < Math.floor(w.gap));
  }
  return out;
}