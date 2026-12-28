# Immunity Gap Radar

Shows where inadequately protected children (6–59 months) may be accumulating in Dhaka, so catch-up vaccination can be planned.

> **Simulated data.** Ward records are synthetic, calibrated to published national figures, for screening and planning demonstration only. Not official surveillance, a diagnosis or an outbreak forecast.

## Run
```
npm install
node scripts/generate-dataset.mjs
npm run dev
```
Copy `.env.example` to `.env.local` and add your Gemini API key.

## Stack
Next.js, TypeScript, Tailwind CSS, MapLibre GL, Recharts, Gemini API, Vercel.

## Limitations
- 25 synthetic units, not real ward boundaries.
- National MR1 (86%) and MR2 (80.7%) coverage from 2023 is assumed to hold at the cutoff; access multipliers are assumptions.
- Cases were already rising from January 2026, so the 14 March cutoff precedes only the 15 March surveillance series. This is a retrospective plausibility demo, not a validated prediction.

## Citations
1. WHO. Measles, Bangladesh. Disease Outbreak News, 23 April 2026. https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON598
2. Nationwide surveillance and control measures during large measles outbreak, Bangladesh, 2026. Emerging Infectious Diseases. https://wwwnc.cdc.gov/eid/article/32/11/26-0996_article
3. TODO: UNICEF Bangladesh measles FAQ (2023 coverage, schedule). Add verified link.
4. TODO: WHO measles vaccine position paper (effectiveness, MCV0). Add verified link.
5. TODO: Bangladesh MR trial at 6 and 9 months. Add verified link.