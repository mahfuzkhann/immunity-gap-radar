"use client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CENTRAL_VE, type Ward } from "@/lib/engine";

const VIEWS = { gap: "Gap before and after doses", score: "Priority score", range: "P10–P90 uncertainty", stockout: "Stockout days" };

export default function Charts({ wards, plan, onSelect }: { wards: Ward[]; plan: Record<string, number>; onSelect: (id: string) => void }) {
  const [view, setView] = useState<keyof typeof VIEWS>("gap");
  const rows = wards.map((w) => {
    const protectedN = Math.round(plan[w.id] * CENTRAL_VE.d911);
    return { id: w.id, protectedN, remaining: Math.round(w.gap) - protectedN, score: Math.round(w.score), range: [Math.round(w.p10), Math.round(w.p90)], stockout: Math.round(w.stockout) };
  }).sort((a, b) => view === "stockout" ? b.stockout - a.stockout : view === "range" ? b.range[1] - a.range[1] : 0);

  return (
    <section className="rounded-lg bg-white p-4 space-y-2">
      <label className="text-sm font-semibold">Chart <select value={view} onChange={(e) => setView(e.target.value as keyof typeof VIEWS)} className="border rounded font-normal">
        {Object.entries(VIEWS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <div className="h-[560px]">
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" onClick={(s) => s?.activeLabel && onSelect(String(s.activeLabel))}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis type="number" />
            <YAxis type="category" dataKey="id" width={100} interval={0} tick={{ fontSize: 11 }} />
            <Tooltip />
            {view === "gap" && <Legend />}
            {view === "gap" && <Bar stackId="g" dataKey="remaining" name="Still under-protected" fill="#dc2626" />}
            {view === "gap" && <Bar stackId="g" dataKey="protectedN" name="Newly protected" fill="#16a34a" />}
            {view !== "gap" && <Bar dataKey={view} name={VIEWS[view]} fill="#1d4ed8" />}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}