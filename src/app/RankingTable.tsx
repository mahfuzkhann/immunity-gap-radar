"use client";
import { useState } from "react";
import { FOCUS, n, RISK_STYLES } from "@/lib/format";
import type { Risk, Ward } from "@/lib/engine";

type SortKey = "score" | "gap" | "uncertainty";
const SORTS: Record<SortKey, string> = { score: "Priority score", gap: "Under-protected children", uncertainty: "Uncertainty" };

export default function RankingTable({ wards, plan, selected, onSelect }: { wards: Ward[]; plan: Record<string, number>; selected: string; onSelect: (id: string) => void }) {
  const [risk, setRisk] = useState<Risk | "All">("All");
  const [sort, setSort] = useState<SortKey>("score");
  const rows = wards.filter((w) => risk === "All" || w.risk === risk).sort((a, b) => b[sort] - a[sort]);
  const pill = (r: Risk) => <span className={`rounded px-2 py-0.5 text-xs font-medium ${RISK_STYLES[r].badge}`}>{r}</span>;

  return (
    <section className="space-y-3 rounded-lg bg-white p-4" aria-labelledby="rank-title">
      <h2 id="rank-title" className="text-lg font-semibold">All {wards.length} wards ranked</h2>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <div role="group" aria-label="Filter by risk" className="flex flex-wrap gap-1">
          {(["All", "Critical", "High", "Moderate", "Low"] as const).map((r) => (
            <button key={r} type="button" aria-pressed={risk === r} onClick={() => setRisk(r)}
              className={`rounded border px-2 py-1 ${risk === r ? "border-slate-900 bg-slate-900 text-white" : "bg-white"} ${FOCUS}`}>{r}</button>
          ))}
        </div>
        <label>Sort by <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={`rounded border p-1 ${FOCUS}`}>
          {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      <details className="text-sm text-slate-700">
        <summary className={`cursor-pointer font-medium ${FOCUS}`}>What the columns mean</summary>
        <ul className="mt-1 list-disc pl-5">
          <li><strong>Priority score</strong>: relative rank of need for catch-up planning, 0–100.</li>
          <li><strong>Uncertainty</strong>: how far the estimate could plausibly be off, as ± a percentage of the median.</li>
          <li><strong>Planned doses</strong>: doses this ward receives in the planner above.</li>
        </ul>
      </details>

      {!rows.length && <p className="p-2 text-slate-700">No wards in this group. Choose another filter.</p>}

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Simulated wards ranked by catch-up priority</caption>
          <thead><tr className="text-slate-600">{["Rank", "Ward", "Priority", "Under-protected children", "Score", "Uncertainty", "Planned doses"].map((h) => <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
          <tbody>{rows.map((w) => (
            <tr key={w.id} className={`border-t ${w.id === selected ? "bg-blue-50" : ""}`}>
              <td className="p-2">{w.rank}</td>
              <td className="p-2"><button type="button" className={`underline ${FOCUS}`} aria-pressed={w.id === selected} onClick={() => onSelect(w.id)}>{w.id}</button></td>
              <td className="p-2">{pill(w.risk)}</td>
              <td className="p-2">{n(w.gap)} <span className="text-slate-600">({n(w.p10)}–{n(w.p90)})</span></td>
              <td className="p-2">{n(w.score)}</td><td className="p-2">±{n(w.uncertainty)}%</td><td className="p-2">{n(plan[w.id])}</td>
            </tr>))}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 md:hidden">
        {rows.map((w) => (
          <li key={w.id}>
            <button type="button" onClick={() => onSelect(w.id)} aria-pressed={w.id === selected}
              className={`w-full rounded border p-3 text-left ${w.id === selected ? "border-blue-700 bg-blue-50" : ""} ${FOCUS}`}>
              <span className="flex items-center justify-between"><span className="font-semibold">#{w.rank} {w.id}</span>{pill(w.risk)}</span>
              <span className="mt-1 grid grid-cols-2 gap-x-2 text-sm text-slate-800">
                <span>Under-protected: {n(w.gap)}</span><span>Score: {n(w.score)}</span>
                <span>Range: {n(w.p10)}–{n(w.p90)}</span><span>Uncertainty: ±{n(w.uncertainty)}%</span>
                <span>Planned doses: {n(plan[w.id])}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}