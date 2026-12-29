# Immunity Gap Radar

Decision-support prototype showing where under-protected children (6–59 months) may be concentrated in Dhaka.

> **All ward data and map positions are synthetic.** Not surveillance, medical advice or an outbreak forecast.

## Setup
Node 22+.
```
npm ci
copy .env.example .env.local   # optional: add GEMINI_API_KEY
npm run dev
```
Checks: `npm test`, `npm run lint`, `npm run build`. Regenerate data: `node scripts/generate-dataset.mjs`.

## Architecture
- `data/`, `scripts/`: seeded synthetic dataset and model config
- `src/lib/engine.ts`: scoring, Monte Carlo, allocation
- `src/lib/brief.ts`, `src/app/api/brief`: server-side Gemini with offline fallback
- `src/app/`: Next.js dashboard, MapLibre map (OpenFreeMap tiles), Recharts

## Method
- Unprotected share per age band: `u = (zero + MCV0 + 0.16·dose9–11 + 0.075·dose12+ + 0.059·two) / known`. MCV0 is not a routine dose. Unknown records take `u` centrally; scenarios treat them as 5.9% or 100% unprotected.
- Gap `S = Σ N·u`; gap rate `IGR = 100·S/N`.
- Priority `= 100·(0.35R(S) + 0.30R(IGR) + 0.15R(density) + 0.10R(slum share) + 0.10R(stockout))`, R = percentile rank among the 25 units. Bands: Critical ≥75, High ≥55, Moderate ≥35, else Low.
- Uncertainty: 5,000 seeded draws per ward (triangular population and effectiveness, Dirichlet status counts). `U = 100·min(1, (P90−P10)/(2·P50))`.
- Allocation: doses weighted by gap × score, capped at each gap. Cases averted = doses × 0.84 × user-chosen attack rate.

## Assumptions and limitations
- Coverage is calibrated to 2023 survey values (MR1 86%, MR2 80.7%). WHO/UNICEF estimates for 2024 are higher.
- Dense informal areas are assigned lower coverage, so their ranking is partly built in.
- Scenario date is 14 March 2026, before the April emergency campaign. Cases were already rising from January.
- Allocation assumes perfect screening and no wastage or transmission effects, so reach is optimistic.
- Weights and thresholds are judgement calls, not validated.

## Evidence
- WHO Disease Outbreak News, Bangladesh, 23 April 2026: https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598
- UNICEF Bangladesh, measles FAQ, 7 April 2026: https://www.unicef.org/bangladesh/en/stories/frequently-asked-questions-about-measles-bangladesh
- Faruk & Islam, 2026 outbreak perspective: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC13874727/
- Reuters on data and outreach gaps, 17 October 2026: https://www.thestar.com.my/news/world/2026/10/17/bangladesh-is-battling-measles-it039s-a-039real-warning039-to-other-nations
- Emerging Infectious Diseases, 2026 outbreak surveillance: https://wwwnc.cdc.gov/eid/article/32/11/26-0996_article

Vaccine effectiveness values follow the WHO 2017 measles position paper summary; verify against the original before real use.