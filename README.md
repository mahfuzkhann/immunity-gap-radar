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

## Key features
- Ranked list and map of 25 simulated Dhaka ward units, with a plain-language ward panel (age groups, why it ranks where it does).
- Under-protected child estimates with an 80% simulation range for every ward.
- Catch-up dose planner with adjustable doses, targeting accuracy and a hypothetical attack rate.
- English and Bangla intervention briefs: Gemini AI suggestions checked against the model's numbers, or a built-in template when AI is unavailable.
- Every screen labels synthetic data; the priority score is always called relative, never outbreak probability.

## Demo walkthrough (about 3 minutes)
1. Read the yellow banner: the data is simulated and the ranking is partly built in by assumption.
2. Click a marker on the map (or a row in the table) and read the ward panel: estimate, range, and why it ranks there.
3. Move the **Doses available** slider. Watch allocation, newly protected children and the charts change. Explain that cases averted is hypothetical.
4. Open the **Estimated range** chart to show uncertainty.
5. Click **Generate brief**, then switch to **বাংলা**. Note the "Model estimate" and "Planning suggestion" labels.
6. Remove the API key (or disconnect) to show the offline template still works.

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

**Uncertainty.** 5,000 seeded Monte Carlo runs per ward draw: population (triangular between low, central, high); vaccination-status shares (Dirichlet with a 0.5 prior, sample counts divided by the survey design effect of 1.5 so clustered samples count for less); unknown-record status (uniform between the known rate and fully unprotected); vaccine effectiveness (two-piece normal matched to each published median and quartiles). P10, P50 and P90 follow, and `U = 100·min(1, (P90−P10) / (2·P50))` is shown as "±U%". The range is model-generated, not a confidence interval from a real survey. The P50 can sit above the central estimate because unknown records are allowed to be worse than known ones.

**Catch-up simulator.** Doses are allocated in proportion to (unvaccinated children aged 9–59 months × priority score), capped at what each ward can use, with leftovers redistributed. A "doses reaching an unvaccinated child" slider (default 60%, an assumption) models imperfect targeting. Only reached unvaccinated children gain protection: 84% effectiveness if aged 9–11 months, 92.5% if older. Infants under 9 months get no credit. Residual susceptibility among already-vaccinated children is not reduced. **Cases averted** is `newly protected × an attack rate you choose`; no real attack rate is assumed, so it is a hypothetical, not a forecast.

## Gemini integration
`POST /api/brief` runs only on the server and reads `GEMINI_API_KEY` from the environment; the key is never sent to the browser. The server recomputes all numbers from the engine, sends Gemini a compact set of facts (ward totals, five age bands, range, stockouts, dose scenario, limits) and asks for 10 planning sections in English and Bangla as JSON. The reply is accepted only if it matches the schema, contains no number that is absent from the facts, no links, and uses the right script. The situation and limitations sections are always written by the engine. Otherwise a deterministic offline brief is returned and the page says why. Sections are labelled "Model estimate" or "Planning suggestion". Default model `gemini-3.8-flash`; override with `GEMINI_MODEL`. If the model name returns HTTP 404 the route switches once to `gemini-flash-latest`.

Reliability (`src/lib/gemini.ts`, used by the route):

- **Deadlines.** Each attempt is limited to 28 s and the whole request to 52 s, below the route's `maxDuration` of 60 s and the browser's 56 s. The deadline is enforced with an `AbortSignal`, which also cancels the upstream request. The SDK option `httpOptions.timeout` is deliberately not used: it makes the SDK send an `X-Server-Timeout` header, which makes Gemini enforce that deadline itself and answer HTTP 504 `DEADLINE_EXCEEDED`.
- **Retries.** At most one retry, with exponential backoff and jitter (0.5 to 1 s), only for an app timeout, HTTP 504, 408, 500, 502, 503 or a network error, and only if enough of the time budget is left. HTTP 429, 400, 401 and 403 are never retried. No request makes more than 3 upstream calls, counting the one-time 404 model switch and a one-time repeat without the thinking level after an HTTP 400.
- **Cost of a request.** `thinkingLevel` is `LOW` (Gemini 3.8 Flash defaults to `MEDIUM` and does not support `MINIMAL`; override with `GEMINI_THINKING_LEVEL=LOW|MEDIUM|HIGH`) and `maxOutputTokens` is 12,288 as a guard against runaway output. The prompt and the twelve sections are unchanged.
- **Duplicates.** The Generate button ignores clicks while a request is running, and identical requests that arrive together on one server instance share one Gemini call.
- **Diagnostics.** One JSON log line per attempt (`gemini_attempt`: model, attempt, duration, outcome, HTTP status, error type, timeout) and one per request (`brief_result`: source, reason, total time, finish reason, token counts), tied together by a `requestId` that is also shown on the page (`Ref: ...`) and sent as the `X-Request-Id` header. Vercel's own `x-vercel-id` is logged too. The key, headers, prompt and reply are never logged. Reasons: `timeout` is the app giving up, `gemini_timeout` is Gemini itself answering 504 or 408, `server_timeout` is Vercel or its proxy answering 504 before the route could reply.
- **Optional tuning** after reading real durations in the logs: `GEMINI_ATTEMPT_TIMEOUT_MS` and `GEMINI_TOTAL_BUDGET_MS` (capped at 55 s).

### Live Gemini check
The automated tests never contact Google. To test the real service (needs a real key in `.env.local`):

```bash
npm run dev
curl -s -X POST http://localhost:3000/api/brief -H "Content-Type: application/json" \
  -d '{"wardId":"DNCC-SIM-01","doses":20000,"targeting":0.6}' | head -c 400
```

On Windows PowerShell use:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/brief -ContentType "application/json" `
  -Body '{"wardId":"DNCC-SIM-01","doses":20000,"targeting":0.6}' | Select-Object source, reason, httpStatus, requestId
```

`"source":"gemini"` means the live call worked. In the terminal, look for the `brief_result` line: `totalMs`, `outputTokens`, `thoughtTokens` and `finishReason` (should be `STOP`, not `MAX_TOKENS`). Repeat against the deployed URL and read the same lines in the Vercel logs.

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

Vaccine effectiveness: the model uses one dose at 9–11 months 84% (IQR 72–95); at 12+ months 92.5% (84.8–97); two doses 94.1% (88.3–98.3), the figures in the WHO position-paper evidence summary drawn from Uzicanin & Zimmerman (*J Infect Dis* 2011). These are from analyses restricted to studies with verified vaccination history. A later review ([Carazo et al. 2020](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7104533/)) quotes the same authors' all-studies medians as 77% (9–11 months) and 92% (12+ months), so the 9–11-month value here is optimistic; the uncertainty range does allow for it. I confirmed the 77% and 92% and the reference from the Carazo review; I did not re-read the IQR values in the original papers. The WHO measles position paper ([WER 92(17), 2017](https://www.who.int/publications/i/item/who-wer9217)) is the standard policy reference; check the values against the paper before real use.

References
- WHO Disease Outbreak News, Measles – Bangladesh, 23 April 2026: https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598
- UNICEF Bangladesh, Frequently asked questions about measles: https://www.unicef.org/bangladesh/en/stories/frequently-asked-questions-about-measles-bangladesh
- Uzicanin A, Zimmerman L. Field effectiveness of live attenuated measles-containing vaccines: a review of published literature. *J Infect Dis* 2011;204(S1):S133–48.
- Effect of age at vaccination on measles vaccine effectiveness and immunogenicity: systematic review and meta-analysis: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7104533/ (doses before 9 months protect less and less certainly, so they get no routine credit here)
- Rabbi et al. Nationwide Surveillance and Control Measures during Large Measles Outbreak, Bangladesh, 2026. *Emerg Infect Dis* 2026;32(11): https://wwwnc.cdc.gov/eid/article/32/11/26-0996_article (title and venue confirmed from search results; the CDC site blocked automated reading, so its figures are not used here)
- Reuters (via The Star), 17 October 2026, "Bangladesh is battling measles. It's a 'real warning' to other nations". Reports WHO/UNICEF coverage estimates of 96% (MR1) and 93% (MR2) for 2024 and 90% and 86% for 2025, and questions about the quality of official data: https://www.thestar.com.my/news/world/2026/10/17/bangladesh-is-battling-measles-it039s-a-039real-warning039-to-other-nations

## Verification status
| Item | Status |
|---|---|
| 52 automated tests, lint, TypeScript, production build | Run and passing |
| Model maths recomputed independently in Python (gap, share, priority score, ranking, stockout days) | Matches the engine exactly for all 25 wards |
| Desktop (1280 px) and mobile (390 px) browser checks, 25 markers, simulator, charts, briefs, offline fallback | Run and passing |
| Gemini responses, timeouts, retries, errors and rate limits | Tested with a mocked SDK, and with the real SDK over HTTP against a local fake Gemini server (real aborts and 504s). Not a test of Google's service |
| A successful live Gemini request with the current route | Not yet verified. Run the live check below locally, then again on the deployed URL |
| Street-map tiles | Not verified: only the failure fallback has been tested |
| Vercel deployment, real phones, other browsers | Not yet tested |

## Limitations
- **Synthetic data, partly circular.** Dense informal areas were given lower simulated coverage. Their share under-protected is 29.2% versus 22.9% elsewhere, and all 7 dense-informal units rank in the top 10. This follows from the assumption, so it is not evidence about real wards.
- **No verified geography.** The map is a schematic grid. The optional street map is only a backdrop and does not make positions real.
- **Time frame.** The scenario date is 14 March 2026, but cases were rising from January, so this is a retrospective plausibility demonstration, not a validated prediction.
- **Simplifications.** Second-dose catch-up, wastage, refusals, transmission effects and health-system capacity are not modelled. The vaccine effectiveness values come from verified-history studies. Uncertainty covers only the sources listed above.
- **AI output** is a planning aid. It is checked for invented numbers but not for every factual claim. Read the Bangla text with a local reviewer before use.

## Future work
Real ward boundaries and local survey data; validation against later surveillance; second-dose catch-up; facility and cold-chain capacity inputs; a sensitivity view for coverage assumptions; per-user rate limiting backed by a shared store.