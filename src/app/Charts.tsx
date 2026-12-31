"use client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FOCUS, n, RISK_STYLES } from "@/lib/format";
import type { Ward } from "@/lib/engine";
import type { CampaignRow } from "@/lib/simulator";

const VIEWS = {
  gap: ["Before and after catch-up", "Children still under-protected and newly protected under the dose plan above."],
  score: ["Priority score", "Relative priority, 0–100. Colour shows the priority band."],
  range: ["Estimated range", "Bars span the 80% simulation range (P10 to P90) of under-protected children."],
  stockout: ["Stockouts", "Simulated vaccine stockout days, counted as service-point days."],
} as const;
type View = keyof typeof VIEWS;

export default function Charts({ wards, rows, onSelect }: { wards: Ward[]; rows: CampaignRow[]; onSelect: (id: string) => void }) {
  const [view, setView] = useState<View>("gap");
  const by = new Map(rows.map((r) => [r.id, r]));
  const data = wards.map((w) => ({
    id: w.id, risk: w.risk, score: Math.round(w.score), stockout: Math.round(w.stockout),
    remaining: Math.round(w.gap - (by.get(w.id)?.protectedN ?? 0)), protectedN: Math.round(by.get(w.id)?.protectedN ?? 0),
    base: Math.round(w.p10), spread: Math.round(w.p90 - w.p10), p10: Math.round(w.p10), p90: Math.round(w.p90),
  })).sort((a, b) => (view === "stockout" ? b.stockout - a.stockout : view === "range" ? b.p90 - a.p90 : 0));
  const h = Math.max(360, data.length * 24 + 80);

  return (
    <section className="space-y-3 rounded-lg bg-white p-4" aria-labelledby="chart-title">
      <h2 id="chart-title" className="text-lg font-semibold">Charts</h2>
      <div role="group" aria-label="Choose chart" className="flex flex-wrap gap-1 text-sm">
        {(Object.keys(VIEWS) as View[]).map((k) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
            className={`rounded border px-3 py-1 ${view === k ? "border-slate-900 bg-slate-900 text-white" : ""} ${FOCUS}`}>{VIEWS[k][0]}</button>
        ))}
      </div>
      <p className="text-sm text-slate-700">{VIEWS[view][1]} Select a bar to open that ward.</p>
      <div style={{ height: h }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ left: 0, right: 16 }} onClick={(s) => s?.activeLabel && onSelect(String(s.activeLabel))}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis type="number" tickFormatter={(v) => n(v)} />
            <YAxis type="category" dataKey="id" width={96} interval={0} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v, name) => [n(Number(v)), name === "base" ? "P10" : String(name)]} />
            {view === "gap" && <Legend />}
            {view === "gap" && <Bar stackId="g" dataKey="remaining" name="Still under-protected" fill="#b91c1c" />}
            {view === "gap" && <Bar stackId="g" dataKey="protectedN" name="Newly protected" fill="#15803d" />}
            {view === "score" && <Bar dataKey="score" name="Priority score">{data.map((d) => <Cell key={d.id} fill={RISK_STYLES[d.risk].hex} />)}</Bar>}
            {view === "range" && <Bar stackId="r" dataKey="base" name="P10 (start of range)" fill="transparent" />}
            {view === "range" && <Bar stackId="r" dataKey="spread" name="P10 to P90 range" fill="#1d4ed8" />}
            {view === "stockout" && <Bar dataKey="stockout" name="Service-point days" fill="#475569" />}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}