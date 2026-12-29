"use client";
import { useState } from "react";
import { facts, combine, offlinePlan, type Brief } from "@/lib/brief";
import type { Ward } from "@/lib/engine";

type Result = { key: string; source: string; reason?: string; brief: Brief };

export default function Planner({ wards, ward, doses }: { wards: Ward[]; ward: Ward; doses: number }) {
  const [result, setResult] = useState<Result>();
  const [lang, setLang] = useState<"en" | "bn">("en");
  const [busy, setBusy] = useState(false);
  const key = `${ward.id}:${doses}`;
  const shown = result?.key === key ? result : undefined; // hide briefs for an old selection

  async function generate() {
    setBusy(true);
    try {
      const res = await fetch("/api/brief", { method: "POST", body: JSON.stringify({ wardId: ward.id, doses }), signal: AbortSignal.timeout(55000) });
      if (!res.ok) throw new Error();
      setResult({ key, ...(await res.json()) });
    } catch {
      const f = facts(ward, wards, doses);
      setResult({ key, source: "offline", reason: "Server unreachable.", brief: combine(f, offlinePlan(f)) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg bg-white p-4 space-y-3 text-sm">
      <h2 className="text-base font-semibold">Intervention brief for {ward.id}</h2>
      <div className="flex gap-2">
        <button onClick={generate} disabled={busy} className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-50">{busy ? "Generating…" : "Generate brief"}</button>
        <button onClick={() => setLang(lang === "en" ? "bn" : "en")} className="rounded border px-3">{lang === "en" ? "বাংলা" : "English"}</button>
      </div>
      {!shown && <p className="text-slate-600">No brief yet for this ward and dose count.</p>}
      {shown && <div lang={lang} aria-live="polite" className="space-y-3">
        <p className="text-slate-600">{shown.source === "gemini" ? "AI-generated suggestions (Gemini). Verify before use." : `Offline template. ${shown.reason}`}</p>
        {shown.brief[lang].map((s, i) => <div key={i}><h3 className="font-semibold">{s.title}</h3><ul className="list-disc pl-5">{s.points.map((p, j) => <li key={j}>{p}</li>)}</ul></div>)}
      </div>}
    </section>
  );
}