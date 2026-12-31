import type { Ward } from "./engine";

type Allocatable = Pick<Ward, "id" | "reachable" | "score">;

/**
 * Splits doses between wards in proportion to (reachable children x priority score).
 * Each ward is capped at the doses it can use: reachable children / targeting accuracy.
 * Doses a capped ward cannot use are redistributed. Never allocates more than `doses`.
 */
export function allocate(wards: Allocatable[], doses: number, targeting = 1): Record<string, number> {
  const t = Math.min(1, Math.max(0.01, targeting));
  const cap = (w: Allocatable) => Math.floor(w.reachable / t);
  const weight = (w: Allocatable) => w.reachable * w.score;
  const out: Record<string, number> = Object.fromEntries(wards.map((w) => [w.id, 0]));
  let left = Number.isFinite(doses) ? Math.max(0, Math.floor(doses)) : 0;
  let open = wards.filter((w) => cap(w) >= 1 && w.score > 0);
  while (left > 0 && open.length) {
    const total = open.reduce((s, w) => s + weight(w), 0), pool = left;
    let given = 0;
    for (const w of open) {
      const give = Math.min(Math.floor((pool * weight(w)) / total), cap(w) - out[w.id]);
      out[w.id] += give;
      given += give;
    }
    if (!given) break;
    left -= given;
    open = open.filter((w) => out[w.id] < cap(w));
  }
  // Rounding leftovers (fewer than one dose per ward) go to the highest-weight wards with room.
  for (const w of [...open].sort((a, b) => weight(b) - weight(a))) {
    if (left <= 0) break;
    if (out[w.id] < cap(w)) { out[w.id]++; left--; }
  }
  return out;
}

export type CampaignRow = { id: string; doses: number; reached: number; protectedN: number; remaining: number };

/**
 * What-if campaign. targeting = share of doses that reach a child with no routine dose.
 * Only unvaccinated children aged 9-59 months gain protection; infants under 9 months get no credit,
 * and residual susceptibility among already-vaccinated children is not reduced.
 */
export function simulateCampaign(wards: Ward[], doses: number, targeting: number) {
  const plan = allocate(wards, doses, targeting);
  const rows: CampaignRow[] = wards.map((w) => {
    const reached = Math.min(w.reachable, plan[w.id] * targeting);
    const protectedN = reached * w.gainPerChild;
    return { id: w.id, doses: plan[w.id], reached, protectedN, remaining: w.gap - protectedN };
  });
  const sum = (f: (r: CampaignRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  return {
    plan, rows,
    totals: {
      allocated: sum((r) => r.doses), reached: sum((r) => r.reached), protectedN: sum((r) => r.protectedN),
      remainingGap: sum((r) => r.remaining),
      unreachedUnvaccinated: wards.reduce((s, w) => s + w.reachable, 0) - sum((r) => r.reached),
    },
  };
}

/** Hypothetical cases averted = newly protected children x assumed attack rate. Not a forecast. */
export const hypotheticalCasesAverted = (protectedN: number, attackRate: number) => protectedN * Math.max(0, attackRate);