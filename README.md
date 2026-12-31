# Immunity Gap Radar

A planning prototype that shows where young children (6–59 months) may be missing measles protection in Dhaka, and where catch-up vaccination should go first.

> **All ward data and map positions are synthetic.** Ward figures are simulated and calibrated to published national figures. This is a screening and planning demonstration. It is not surveillance, a diagnosis, medical advice or an outbreak forecast.

## Problem
Bangladesh had a large measles outbreak in 2026 after years of falling routine vaccination coverage and national MR vaccine stockouts in 2024–2025 ([WHO](https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598)). In WHO's early data, infants under 9 months were 33% of reported cases, and Dhaka's dense informal settlements were among the affected areas. Planners need to decide where limited catch-up doses should go, but ward-level data on who is unprotected is scarce, and population denominators are uncertain.

## Solution
1. **Estimate** how many children in each ward are not adequately protected, with an honest uncertainty range.
2. **Rank** wards by a transparent, relative catch-up priority score.
3. **Simulate** a catch-up campaign for a chosen number of doses, with explicit assumptions.
4. **Brief** planners in English and Bangla using Gemini AI, grounded in the model's own numbers, with an offline template when AI is unavailable.

The product does not predict when or where measles will spread.

## Architecture
| Path | Role |
|---|---|
| `scripts/generate-dataset.mjs` | Seeded synthetic data generator (reproducible) |
| `data/*.csv`, `data/dataset.json`, `data/model_config.json` | Generated data and all model parameters (weights, effectiveness, risk bands, simulator limits) |
| `src/lib/engine.ts` | Gap estimate, Monte Carlo, priority score |
| `src/lib/simulator.ts` | Dose allocation and campaign outcomes |
| `src/lib/brief.ts` | Facts for the AI, offline template, grounding checks |
| `src/lib/limits.ts` | Per-client and global rate limiting |
| `src/app/api/brief/route.ts` | Server-side Gemini call with validation and fallback |
| `src/app/*.tsx` | Dashboard: map, ward panel, planner, ranking table, charts, brief |
| `scripts/copy-maplibre-worker.mjs` | Copies MapLibre's worker into `public/maplibre` (runs on install, dev and build) |

Stack: Next.js, TypeScript, Tailwind CSS, MapLibre GL, Recharts, Zod, Vitest, Google Gemini API.

## Dataset
25 simulated units (13 Dhaka North `DNCC-SIM-01…13`, 12 Dhaka South `DSCC-SIM-01…12`), 125 age-band cohorts (5 bands × 25), and 30 stockout events. Every record has `is_synthetic: true`. Identifiers and coordinates are synthetic and are not mapped to real wards.

- `ward_demographics.csv`: area, population, density, informal-settlement share, archetype.
- `ward_age_cohorts.csv`: per age band, a low/central/high population estimate and 100 sampled children by vaccination status (zero dose, early dose only, one dose at 9–11 months, one dose at 12+ months, two or more doses, unknown).
- `stockout_events.csv`: simulated MR stockout events in 2024–2025.
- `outbreak_context.csv`: published 2026 national figures (not used in scoring). WHO's notice gives 2,897 lab-confirmed cases in its summary and 2,973 in its text; both are recorded.

## Method
**Protection by dose history.** Residual unprotected fraction: zero dose and early-dose-only 100%; one dose at 9–11 months 16%; one dose at 12+ months 7.5%; two or more doses 5.9%. An early dose before 9 months (MCV0) is supplementary and is **not** counted as a routine dose.

**Unprotected share** of band *a* in ward *i*: `u = (zero + MCV0 + 0.16·d₉₋₁₁ + 0.075·d₁₂₊ + 0.059·d₂) / known records`. Unknown records behave like known ones in the central estimate. A conservative scenario treats all unknown records as unprotected.

**Gap** `S = Σ N·u` and **share under-protected** `IGR = 100·S / N`.

**Priority score** (relative, 0–100, percentile ranks across the 25 units; all five terms are added):
`P = 100 × [0.35·R(S) + 0.30·R(IGR) + 0.15·R(density) + 0.10·R(informal-settlement share) + 0.10·R(stockout days)]`.
Stockouts only enter this score. They are never added to the gap, because the vaccination snapshot already reflects missed doses. Overlapping events count once per day. Bands (in `model_config.json`): Critical ≥ 75, High ≥ 55, Moderate ≥ 35, else Low. These thresholds and weights are judgement calls, not validated.

**Uncertainty.** 5,000 seeded Monte Carlo runs per ward draw: population (triangular between low, central, high); vaccination-status shares (Dirichlet with a 0.5 prior); unknown-record status (uniform between the known rate and fully unprotected); vaccine effectiveness (two-piece normal matched to each published median and quartiles). P10, P50 and P90 follow, and `U = 100·min(1, (P90−P10) / (2·P50))` is shown as "±U%". The range is model-generated, not a confidence interval from a real survey. The P50 can sit above the central estimate because unknown records are allowed to be worse than known ones.

**Catch-up simulator.** Doses are allocated in proportion to (unvaccinated children aged 9–59 months × priority score), capped at what each ward can use, with leftovers redistributed. A "doses reaching an unvaccinated child" slider (default 60%, an assumption) models imperfect targeting. Only reached unvaccinated children gain protection: 84% effectiveness if aged 9–11 months, 92.5% if older. Infants under 9 months get no credit. Residual susceptibility among already-vaccinated children is not reduced. **Cases averted** is `newly protected × an attack rate you choose`; no real attack rate is assumed, so it is a hypothetical, not a forecast.

## Gemini integration
`POST /api/brief` runs only on the server and reads `GEMINI_API_KEY` from the environment; the key is never sent to the browser. The server recomputes all numbers from the engine, sends Gemini a compact set of facts (ward totals, five age bands, range, stockouts, dose scenario, limits) and asks for 10 planning sections in English and Bangla as JSON. The reply is accepted only if it matches the schema, contains no number that is absent from the facts, no links, and uses the right script. The situation and limitations sections are always written by the engine. Otherwise, or if the key is missing, Gemini fails, times out (30 s) or is rate-limited (5 requests per client and 30 in total per minute, per server instance), a deterministic offline brief is returned. Sections are labelled "Model estimate" or "Planning suggestion". Default model `gemini-3.8-flash`; override with `GEMINI_MODEL`.

## Setup
Requires Node 20.9 or newer.
```
npm ci
copy .env.example .env.local     # optional: add GEMINI_API_KEY
npm run dev
```
`npm test`, `npm run lint`, `npm run build`. Regenerate data with `node scripts/generate-dataset.mjs` (output is identical for the fixed seed).

Environment variables: `GEMINI_API_KEY` (optional; the app works without it) and `GEMINI_MODEL` (optional). Never commit `.env.local`.

## Calibration and sources
The generator uses the 2023 national Coverage Evaluation Survey values (MR1 86%, MR2 80.7%; 2019: 88.6% and 89%) reported by [UNICEF Bangladesh](https://www.unicef.org/bangladesh/en/stories/frequently-asked-questions-about-measles-bangladesh). A household survey measures vaccination status directly, which is what this model needs, and does not depend on population denominators. Other estimates exist and differ in definition: WHO and UNICEF's modelled estimates for 2024 are reported in the press as about 96% (MR1) and 93% (MR2), but WHO's own notice reports administrative coverage above 100% in some years, and WUENIC's Bangladesh notes describe recent figures as extrapolated from reported data. Administrative figures depend on the same uncertain denominators that this tool treats as uncertain. The survey figures also predate the 2024–2025 stockouts, so they probably overstate coverage at the 14 March 2026 cutoff. In the generated data, 13.8% of children aged 15–59 months have no routine dose (national: 14%) and 81.1% have two doses (national 80.7%).

Vaccine effectiveness: Uzicanin & Zimmerman, *J Infect Dis* 2011 (doi:10.1093/infdis/jir102): one dose at 9–11 months 84% (IQR 72–95); at 12+ months 92.5% (84.8–97); two doses 94.1% (88.3–98.3). These come from studies with verified vaccination history; analyses of all studies give lower values, so they are optimistic. The WHO measles position paper ([WER 92(17), 2017](https://www.who.int/publications/i/item/who-wer9217)) is the standard policy reference; check the values against the paper before real use.

References
- WHO Disease Outbreak News, Measles – Bangladesh, 23 April 2026: https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598
- UNICEF Bangladesh, Frequently asked questions about measles: https://www.unicef.org/bangladesh/en/stories/frequently-asked-questions-about-measles-bangladesh
- Uzicanin A, Zimmerman L. Field effectiveness of live attenuated measles-containing vaccines: a review of published literature. *J Infect Dis* 2011;204(S1):S133–48.
- Effect of age at vaccination on measles vaccine effectiveness and immunogenicity: systematic review and meta-analysis: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7104533/ (doses before 9 months protect less and less certainly, so they get no routine credit here)
- CDC, Emerging Infectious Diseases, 2026 outbreak article: https://wwwnc.cdc.gov/eid/article/32/11/26-0996_article
- Reuters (via The Star), 17 October 2026, on data and outreach gaps: https://www.thestar.com.my/news/world/2026/10/17/bangladesh-is-battling-measles-it039s-a-039real-warning039-to-other-nations
- Daily Sabah report of WHO/UNICEF 2024 estimates (secondary source, not checked against the WUENIC tables): https://www.dailysabah.com/world/asia-pacific/bangladesh-struggles-to-contain-worlds-worst-measles-outbreak

## Limitations
- **Synthetic data, partly circular.** Dense informal areas were given lower simulated coverage. Their share under-protected is 29.2% versus 22.9% elsewhere, and all 7 dense-informal units rank in the top 10. This follows from the assumption, so it is not evidence about real wards.
- **No verified geography.** The map is a schematic grid. The optional street map is only a backdrop and does not make positions real.
- **Time frame.** The scenario date is 14 March 2026, but cases were rising from January, so this is a retrospective plausibility demonstration, not a validated prediction.
- **Simplifications.** Second-dose catch-up, wastage, refusals, transmission effects and health-system capacity are not modelled. The vaccine effectiveness values come from verified-history studies. Uncertainty covers only the sources listed above.
- **AI output** is a planning aid. It is checked for invented numbers but not for every factual claim. Read the Bangla text with a local reviewer before use.

## Future work
Real ward boundaries and local survey data; validation against later surveillance; second-dose catch-up; facility and cold-chain capacity inputs; a sensitivity view for coverage assumptions; per-user rate limiting backed by a shared store.