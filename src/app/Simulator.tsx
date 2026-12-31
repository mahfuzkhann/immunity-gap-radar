"use client";
import { FOCUS, n } from "@/lib/format";
import { CENTRAL_VE, SIM } from "@/lib/engine";
import { hypotheticalCasesAverted, type simulateCampaign } from "@/lib/simulator";

type Props = {
  doses: number; targeting: number; attack: number; sim: ReturnType<typeof simulateCampaign>; totalGap: number;
  onDoses: (v: number) => void; onTargeting: (v: number) => void; onAttack: (v: number) => void;
};

export default function Simulator({ doses, targeting, attack, sim, totalGap, onDoses, onTargeting, onAttack }: Props) {
  const t = sim.totals;
  const stats = [
    ["Doses available", n(doses), "what you set"],
    ["Doses allocated", n(t.allocated), t.allocated < doses ? "the rest cannot be used by any ward" : "all doses placed"],
    ["Children reached", n(t.reached), "unvaccinated, aged 9–59 months"],
    ["Newly protected", n(t.protectedN), "reached × vaccine effectiveness"],
    ["Still under-protected", n(t.remainingGap), `of ${n(totalGap)} now`],
  ];
  const slider = "w-full accent-blue-700 " + FOCUS;
  return (
    <section className="space-y-4 rounded-lg bg-white p-4" aria-labelledby="sim-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="sim-title" className="text-lg font-semibold">Catch-up dose planner</h2>
        <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium">What-if scenario, not a forecast</span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block text-sm"><span className="font-medium">Doses available: {n(doses)}</span>
          <input type="range" className={slider} min={SIM.min_doses} max={SIM.max_doses} step={1000} value={doses} onChange={(e) => onDoses(+e.target.value)} />
        </label>
        <label className="block text-sm"><span className="font-medium">Doses reaching an unvaccinated child: {Math.round(targeting * 100)}%</span>
          <input type="range" className={slider} min={SIM.min_targeting * 100} max={100} step={5} value={targeting * 100} onChange={(e) => onTargeting(+e.target.value / 100)} />
          <span className="text-slate-600">100% means perfect record checks. Mass campaigns reach many already-vaccinated children, so this is lower.</span>
        </label>
        <label className="block text-sm"><span className="font-medium">Assumed attack rate: {Math.round(attack * 100)}%</span>
          <input type="range" className={slider} min={0} max={SIM.max_attack_rate * 100} step={1} value={attack * 100} onChange={(e) => onAttack(+e.target.value / 100)} />
          <span className="text-slate-600">Share of unprotected children who would catch measles in an outbreak. Real value unknown: you choose it.</span>
        </label>
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {stats.map(([k, v, hint]) => (
          <div key={k} className="rounded border border-slate-200 p-2"><dt className="text-sm text-slate-600">{k}</dt><dd className="text-xl font-semibold">{v}</dd><dd className="text-xs text-slate-600">{hint}</dd></div>
        ))}
      </dl>
      <p className="rounded bg-slate-50 p-3" role="status">
        <strong>Hypothetical:</strong> if the attack rate were {Math.round(attack * 100)}%, about <strong>{n(hypotheticalCasesAverted(t.protectedN, attack))}</strong> cases might be averted among newly protected children. This only follows from the numbers you chose.
      </p>
      <details className="text-sm text-slate-700">
        <summary className={`cursor-pointer font-medium ${FOCUS}`}>How doses are allocated and what is assumed</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Each ward gets doses in proportion to its unvaccinated 9–59-month children × priority score, never more than it can use. Unused doses move to other wards.</li>
          <li>Only children with no routine dose gain protection: {n(CENTRAL_VE.d911 * 100)}% effective if aged 9–11 months, {(CENTRAL_VE.d12 * 100).toFixed(1)}% if older.</li>
          <li>Infants under 9 months get no credit: an early dose is supplementary and does not replace routine doses.</li>
          <li>Residual susceptibility among already-vaccinated children is not reduced. Second-dose catch-up, wastage, refusals and transmission effects are not modelled.</li>
        </ul>
      </details>
    </section>
  );
}