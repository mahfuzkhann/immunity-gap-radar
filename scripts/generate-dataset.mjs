// Deterministic synthetic data for 25 Dhaka simulation units.
// Run from the project root: node scripts/generate-dataset.mjs
import { readFileSync, writeFileSync } from "node:fs";

const config = JSON.parse(readFileSync("data/model_config.json", "utf8"));

// Seeded PRNG (mulberry32): same seed, same dataset.
let state = config.seed;
const rand = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (lo, hi) => lo + rand() * (hi - lo);
const int = (lo, hi) => Math.round(between(lo, hi));

// access: assumed multiplier on national coverage (not a measured value)
const ARCHETYPES = {
  dense_informal: { access: 0.9, density: [60000, 110000], slum: [0.55, 0.85] },
  mixed_dense: { access: 0.98, density: [40000, 70000], slum: [0.2, 0.45] },
  formal_dense: { access: 1.03, density: [30000, 60000], slum: [0.02, 0.1] },
  peri_urban: { access: 0.93, density: [8000, 22000], slum: [0.15, 0.4] },
};
const LOCALITIES = ["Korail", "Mirpur", "Demra", "Jatrabari", "Kamrangirchar", "Tejgaon"];
const BANDS = { "06-08": 3, "09-11": 3, "12-14": 3, "15-23": 9, "24-59": 36 }; // months wide
const STATUS = ["zero_dose", "mcv0_only", "one_dose_9_11", "one_dose_12plus", "two_plus_doses", "unknown_status"];

// Probabilities in STATUS order (zero dose takes the remainder).
// Older bands use the 2023 national references: MR1 86%, MR2 80.7%.
function statusProbs(band, a) {
  let p; // [mcv0, one9_11, one12plus, two, unknown]
  if (band === "06-08") p = [0.05, 0, 0, 0, 0.05];
  else if (band === "09-11") p = [0.02, 0.7 * a, 0, 0, 0.06];
  else if (band === "12-14") p = [0.01, 0.78 * a, 0.05 * a, 0, 0.06];
  else p = [0.01, 0.033 * a, 0.02 * a, 0.807 * a, 0.05];
  return [1 - p.reduce((s, x) => s + x, 0), ...p];
}

function sample(n, probs) {
  const counts = probs.map(() => 0);
  for (let i = 0; i < n; i++) {
    let r = rand();
    let k = 0;
    while (k < probs.length - 1 && r >= probs[k]) r -= probs[k++];
    counts[k]++;
  }
  return counts;
}

const demographics = [], cohorts = [], stockouts = [];
const types = Object.keys(ARCHETYPES);

for (let i = 0; i < 25; i++) {
  const corp = i < 13 ? "DNCC" : "DSCC";
  const unit = i < 13 ? i + 1 : i - 12;
  const ward_id = `${corp}-SIM-${String(unit).padStart(2, "0")}`;
  const type = types[i % types.length];
  const arch = ARCHETYPES[type];
  const area = +between(0.8, 3.5).toFixed(2);
  const population = Math.round(area * between(...arch.density));
  const monthlyBirths = population * 0.0015; // assumption: ~18 births per 1,000 per year
  let children = 0;

  for (const [band, width] of Object.entries(BANDS)) {
    const births = Math.round(monthlyBirths * width);
    const survival = 0.97;
    const migration = +between(0.95, 1.05).toFixed(3);
    const central = Math.round(births * survival * migration);
    const spread = type === "dense_informal" ? 0.2 : 0.12;
    const counts = sample(100, statusProbs(band, arch.access));
    children += central;
    cohorts.push({
      ward_id, age_band_months: band, as_of_date: config.scenario_as_of,
      births_in_band_est: births,
      cohort_population_low: Math.round(central * (1 - spread)),
      cohort_population_central: central,
      cohort_population_high: Math.round(central * (1 + spread)),
      survival_adjustment: survival, migration_adjustment: migration,
      coverage_sample_n: 100,
      ...Object.fromEntries(STATUS.map((s, k) => [`sample_${s}_n`, counts[k]])),
      sample_mcv0_any_n: counts[1], // overlapping indicator: never add to the total
      coverage_as_of: config.scenario_as_of, coverage_source: "simulated",
      design_effect: 1.5, is_synthetic: true,
    });
  }

  const slumShare = between(...arch.slum);
  const north = corp === "DNCC";
  demographics.push({
    scenario_id: "dhaka-pre-2026-03-15", ward_id, city_corporation: corp, sim_unit: unit,
    official_ward_no: null, settlement_archetype: type,
    reference_locality: type === "dense_informal" ? `${LOCALITIES[Math.floor(i / 4) % 6]}-type` : null,
    locality_mapping_verified: false,
    area_km2: area, total_population_est: population, population_as_of: config.scenario_as_of,
    population_density: Math.round(population / area),
    slum_population_est: Math.round(population * slumShare),
    total_children_6_59m_est: children,
    slum_children_6_59m_est: Math.round(children * slumShare),
    latitude: +between(north ? 23.77 : 23.705, north ? 23.87 : 23.755).toFixed(5),
    longitude: +between(north ? 90.355 : 90.38, north ? 90.425 : 90.445).toFixed(5),
    coordinates_are_synthetic: true, population_source: "simulation", is_synthetic: true,
  });

  // One event per year at most, so events in a ward never overlap.
  for (const year of [2024, 2025]) {
    if (rand() > (type === "dense_informal" ? 0.85 : 0.55)) continue;
    const days = int(10, 60);
    const start = new Date(Date.UTC(year, int(0, 8), int(1, 28)));
    const end = new Date(start.getTime() + (days - 1) * 86400000);
    const points = int(4, 10);
    stockouts.push({
      event_id: `SO-${ward_id}-${year}`, ward_id, vaccine_code: "MR",
      start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10),
      duration_days: days, service_points_total: points, service_points_affected: int(1, points),
      eligible_mcv1_opportunities: Math.round((monthlyBirths * days) / 30),
      eligible_mcv2_opportunities: Math.round((monthlyBirths * days) / 30),
      baseline_mcv1_completion_rate: 0.86, baseline_mcv2_completion_rate: 0.807,
      catchup_rate: +between(0.3, 0.8).toFixed(2),
      stockout_source: "simulated", is_synthetic: true,
    });
  }
}

const toCsv = (rows) => {
  const keys = Object.keys(rows[0]);
  const cell = (v) => (v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v);
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n") + "\n";
};

// Published context, kept out of scoring. Values are copied from WHO DON598 (23 April 2026).
// WHO's page gives 2,897 lab-confirmed cases in the summary and 2,973 in the body text; both are recorded.
const DON = "https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598";
const SRC = "WHO Disease Outbreak News, 23 April 2026";
const ctx = (geography_level, geography_name, measure, value, unit, note = "") => ({
  context_id: `who-don598-${geography_name.toLowerCase()}-${measure}`, geography_level, geography_name,
  period_start: "2026-03-15", period_end: "2026-04-14", measure, value, unit,
  source_name: note ? `${SRC} (${note})` : SRC, source_url: DON, used_in_scoring: false,
});
const context = [
  ctx("national", "Bangladesh", "suspected_cases", 19161, "cases"),
  ctx("national", "Bangladesh", "lab_confirmed_cases", 2973, "cases", "body text"),
  ctx("national", "Bangladesh", "lab_confirmed_cases_summary", 2897, "cases", "summary text; differs from body"),
  ctx("national", "Bangladesh", "suspected_deaths", 166, "deaths"),
  ctx("national", "Bangladesh", "share_cases_under_5_years", 79, "percent"),
  ctx("national", "Bangladesh", "share_cases_under_9_months", 33, "percent"),
  ctx("national", "Bangladesh", "districts_affected_of_64", 58, "districts"),
  ctx("division", "Dhaka", "suspected_cases", 8263, "cases"),
];

writeFileSync("data/dataset.json", JSON.stringify({ demographics, cohorts, stockouts }, null, 2));
writeFileSync("data/ward_demographics.csv", toCsv(demographics));
writeFileSync("data/ward_age_cohorts.csv", toCsv(cohorts));
writeFileSync("data/stockout_events.csv", toCsv(stockouts));
writeFileSync("data/outbreak_context.csv", toCsv(context));
console.log(`Wards ${demographics.length}, cohorts ${cohorts.length}, stockouts ${stockouts.length}`);