"use client";
import { FOCUS, n, pct, RISK_STYLES } from "@/lib/format";
import type { Ward } from "@/lib/engine";

const BAND = (b: string) => `${b.split("-").map(Number).join("–")} months`;

export default function WardPanel({ ward, total }: { ward: Ward; total: number }) {
  const residual = Math.max(0, ward.gap - ward.unvaccinated);
  return (
    <aside className="space-y-4 rounded-lg bg-white p-4 text-sm" aria-labelledby="ward-title" aria-live="polite">
      <div>
        <p className="text-slate-600">{ward.city === "DNCC" ? "Dhaka North" : "Dhaka South"} · {ward.type[0].toUpperCase() + ward.type.slice(1)} area · simulated</p>
        <h2 id="ward-title" className="text-xl font-semibold">{ward.id}</h2>
        <p className="mt-1"><span className={`rounded px-2 py-0.5 font-medium ${RISK_STYLES[ward.risk].badge}`}>{ward.risk}</span> <span className="ml-1">Rank {ward.rank} of {total}</span></p>
      </div>

      <div>
        <p className="text-3xl font-semibold">{n(ward.score)}<span className="text-base font-normal text-slate-600"> / 100</span></p>
        <p className="text-slate-700">Relative priority for catch-up planning among these {total} units. It is not the chance of an outbreak.</p>
      </div>

      <div className="space-y-1">
        <h3 className="font-semibold">Estimated under-protected children</h3>
        <p><strong>{n(ward.gap)}</strong> of {n(ward.children)} aged 6–59 months ({pct(ward.igr)}).</p>
        <p>Likely range <strong>{n(ward.p10)}–{n(ward.p90)}</strong> (80% of simulation runs). If every unknown record were unprotected: {n(ward.high)}.</p>
        <p className="text-slate-600">The range comes from simulated uncertainty, not from real survey intervals. The middle simulated value ({n(ward.p50)}) can sit above the main estimate because unknown records are allowed to be worse than known ones.</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>{n(ward.reachable)} aged 9–59 months have no routine MR dose: a catch-up dose can reach them.</li>
          <li>{n(ward.infants)} infants aged 6–8 months are too young for routine MR1.</li>
          <li>About {n(residual)} are vaccinated but not fully protected (vaccines are not 100% effective); catch-up cannot remove this.</li>
        </ul>
      </div>

      <div>
        <h3 className="mb-1 font-semibold">By age group</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">Children and under-protected estimates by age group</caption>
            <thead><tr className="text-slate-600"><th scope="col" className="py-1 pr-2">Age</th><th scope="col" className="pr-2">Children</th><th scope="col" className="pr-2">Under-protected</th><th scope="col">No routine dose</th></tr></thead>
            <tbody>{ward.bands.map((b) => (
              <tr key={b.band} className="border-t"><td className="py-1 pr-2">{BAND(b.band)}</td><td className="pr-2">{n(b.children)}</td><td className="pr-2">{n(b.underProtected)}</td><td>{n(b.unvaccinated)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>

      <div>
        <h3 className="mb-1 font-semibold">Why this rank</h3>
        <ul className="space-y-2">
          {ward.factors.map((f) => (
            <li key={f.label}>
              <label className="block">{f.label}: {n(f.points)} of {n(f.max)} points
                <meter className={`block h-2 w-full ${FOCUS}`} min={0} max={f.max} value={f.points} aria-label={`${f.label}, ${n(f.points)} of ${n(f.max)} points`} />
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-slate-600">Informal-settlement share of children: {n(ward.slum * 100)}%. Simulated vaccine stockouts: {ward.stockoutEvents} events, {n(ward.stockout)} service-point days (a stockout in half of a ward&apos;s service points for one day counts as half a day).</p>
      </div>
      <p className="rounded bg-amber-50 p-2 text-amber-900">All figures here are synthetic estimates, not surveillance data.</p>
    </aside>
  );
}