"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import Charts from "./Charts";
import Planner from "./Planner";
import { allocate, CENTRAL_VE, type Ward } from "@/lib/engine";

const WardMap = dynamic(() => import("./WardMap"), { ssr: false, loading: () => <p className="p-4">Loading map…</p> });
const COLORS = { Critical: "bg-red-600 text-white", High: "bg-orange-500 text-black", Moderate: "bg-yellow-300 text-black", Low: "bg-green-600 text-white" };
const n = (x: number) => Math.round(x).toLocaleString("en-US");

export default function Dashboard({ wards }: { wards: Ward[] }) {
  const [id, setId] = useState(wards[0].id);
  const [doses, setDoses] = useState(20000);
  const [attack, setAttack] = useState(10);
  const [risk, setRisk] = useState("All");
  const [sort, setSort] = useState<"score" | "gap" | "uncertainty">("score");
  const ward = wards.find((w) => w.id === id)!;
  const plan = allocate(wards, doses);
  const gap = wards.reduce((s, w) => s + w.gap, 0);
  const given = Object.values(plan).reduce((s, x) => s + x, 0);
  const protectedN = given * CENTRAL_VE.d911;
  const rows = wards.filter((w) => risk === "All" || w.risk === risk).sort((a, b) => b[sort] - a[sort]);
  const stats = [["Wards analysed", n(wards.length)], ["Under-protected children", n(gap)],
    ["Average gap", `${(wards.reduce((s, w) => s + w.igr, 0) / wards.length).toFixed(1)}%`],
    ["Top priority", wards[0].id],
    ["Mean uncertainty", `${n(wards.reduce((s, w) => s + w.uncertainty, 0) / wards.length)}/100`]];

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 p-4 md:p-8 space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Immunity Gap Radar</h1>
        <p className="mt-2 rounded border border-amber-400 bg-amber-50 p-2 text-sm">
          Simulated ward data, calibrated to published figures, for screening and planning only. Not surveillance, a diagnosis or an outbreak forecast.
        </p>
      </header>
      <dl className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {stats.map(([k, v]) => <div key={k} className="border-t-2 border-slate-900 pt-2"><dt className="text-sm text-slate-600">{k}</dt><dd className="text-2xl font-semibold">{v}</dd></div>)}
      </dl>

      <WardMap wards={wards} selected={id} onSelect={setId} />

      <section className="rounded-lg bg-white p-4 space-y-3">
        <h2 className="font-semibold">Catch-up dose simulator</h2>
        <label className="block text-sm">Doses available: {n(doses)}
          <input type="range" className="w-full" min={5000} max={100000} step={1000} value={doses} onChange={(e) => setDoses(+e.target.value)} />
        </label>
        <label className="block text-sm">Hypothetical attack rate among unprotected children: {attack}%
          <input type="range" className="w-full" min={0} max={50} value={attack} onChange={(e) => setAttack(+e.target.value)} />
        </label>
        <p>Allocated {n(given)} doses. About {n(protectedN)} children newly protected, {n(gap - protectedN)} still under-protected.
          Cases averted in this hypothetical scenario: {n((protectedN * attack) / 100)}.</p>
        <p className="text-sm text-slate-600">Assumes records are screened so doses go only to under-protected children, one dose each at {CENTRAL_VE.d911 * 100}% effectiveness. Doses are weighted by gap × priority score and capped at each ward’s gap. Wastage and spread between children are not modelled.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="min-w-0 lg:col-span-2 overflow-x-auto rounded-lg bg-white p-4">
          <div className="flex gap-3 text-sm mb-3">
            <label>Risk <select value={risk} onChange={(e) => setRisk(e.target.value)} className="border rounded">{["All", ...Object.keys(COLORS)].map((r) => <option key={r}>{r}</option>)}</select></label>
            <label>Sort by <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="border rounded"><option value="score">Priority</option><option value="gap">Under-protected</option><option value="uncertainty">Uncertainty</option></select></label>
          </div>
          <table className="w-full text-sm text-left">
            <thead><tr>{["Rank", "Ward", "Risk", "Under-protected", "Score", "Uncertainty", "Doses"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>{rows.map((w) => (
              <tr key={w.id} className={`border-t ${w.id === id ? "bg-blue-50" : ""}`}>
                <td className="p-2">{w.rank}</td>
                <td className="p-2"><button className="underline" aria-pressed={w.id === id} onClick={() => setId(w.id)}>{w.id}</button></td>
                <td className="p-2"><span className={`rounded px-2 ${COLORS[w.risk]}`}>{w.risk}</span></td>
                <td className="p-2">{n(w.gap)}</td><td className="p-2">{n(w.score)}</td><td className="p-2">{n(w.uncertainty)}</td><td className="p-2">{n(plan[w.id])}</td>
              </tr>))}
              {!rows.length && <tr><td colSpan={7} className="p-2">No wards in this band. Choose another.</td></tr>}
            </tbody>
          </table>
        </section>
        <aside className="rounded-lg bg-white p-4 space-y-2 self-start text-sm">
          <h2 className="text-lg font-semibold">{ward.id}, rank {ward.rank}</h2>
          <p>{ward.type}. Priority score {n(ward.score)} of 100 (relative, not outbreak probability).</p>
          <p>Under-protected: {n(ward.gap)} of {n(ward.children)} children ({ward.igr.toFixed(1)}%).</p>
          <p>Unknown records, optimistic to conservative: {n(ward.low)} to {n(ward.high)}.</p>
          <p>Simulated P10–P90: {n(ward.p10)} to {n(ward.p90)} (median {n(ward.p50)}).</p>
          <p>Slum child share {n(ward.slum * 100)}%; stockout {n(ward.stockout)} service-point days.</p>
          {ward.factors.map((f) => <label key={f.label} className="block">{f.label}: {n(f.points)} of {n(f.max)}
            <progress className="w-full" value={f.points} max={f.max} /></label>)}
        </aside>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Charts wards={wards} plan={plan} onSelect={setId} />
        <Planner wards={wards} ward={ward} doses={doses} />
      </div>
    </main>
  );
}