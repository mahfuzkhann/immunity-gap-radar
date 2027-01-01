"use client";
import { useState } from "react";
import { combine, facts, offlinePlan, type Brief, type Lang } from "@/lib/brief";
import type { Ward } from "@/lib/engine";
import { FOCUS } from "@/lib/format";

type Result = { key: string; source: "gemini" | "offline"; reason?: string; retryAfterSec?: number; httpStatus?: number; brief: Brief };
const REASONS: Record<string, string> = {
  no_key: "No Gemini key is configured on the server.", rate_limited: "Too many requests; try again shortly.", gemini_rate_limited: "Gemini is rate-limited right now.",
  timeout: "Gemini took too long to answer.", invalid_response: "Gemini's answer failed our checks.", unavailable: "Gemini is unavailable.", unreachable: "The server could not be reached.",
};
const BN_FONT = '"Noto Sans Bengali","Nirmala UI","Kalpurush",system-ui,sans-serif';

export default function Planner({ wards, ward, doses, targeting }: { wards: Ward[]; ward: Ward; doses: number; targeting: number }) {
  const [result, setResult] = useState<Result>();
  const [lang, setLang] = useState<Lang>("en");
  const [busy, setBusy] = useState(false);
  const key = `${ward.id}:${doses}:${targeting}`;
  const shown = result?.key === key ? result : undefined; // never show a brief for a different ward or scenario

  async function generate() {
    setBusy(true);
    try {
      const res = await fetch("/api/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wardId: ward.id, doses, targeting }), signal: AbortSignal.timeout(50000) });
      if (!res.ok) throw new Error(String(res.status));
      setResult({ key, ...(await res.json()) });
    } catch {
      const f = facts(ward, wards, doses, targeting);
      setResult({ key, source: "offline", reason: "unreachable", brief: combine(f, offlinePlan(f)) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg bg-white p-4 text-sm" aria-labelledby="brief-title">
      <h2 id="brief-title" className="text-lg font-semibold">Intervention brief for {ward.id}</h2>
      <p className="text-slate-700">Creates a planning brief for the selected ward and the dose scenario above. Numbers come from the model; the planning suggestions are written by Gemini AI, or by a built-in template when AI is unavailable.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={generate} disabled={busy} className={`rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50 ${FOCUS}`}>{busy ? "Generating…" : "Generate brief"}</button>
        <div role="group" aria-label="Language" className="flex">
          {(["en", "bn"] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}
              className={`border px-3 py-2 first:rounded-l last:rounded-r ${lang === l ? "bg-slate-900 text-white" : ""} ${FOCUS}`}>{l === "en" ? "English" : "বাংলা"}</button>
          ))}
        </div>
      </div>
      {!shown && !busy && <p className="text-slate-600">No brief yet for this ward and scenario.</p>}
      {shown && (
        <div lang={lang} style={lang === "bn" ? { fontFamily: BN_FONT } : undefined} aria-live="polite" className="space-y-4">
          <p className="rounded bg-slate-50 p-2 text-slate-700">
            {shown.source === "gemini" ? "Planning suggestions written by Gemini AI and checked against the model's numbers. Verify before use."
              : `Built-in template (no AI). ${REASONS[shown.reason ?? ""] ?? ""}${shown.httpStatus ? ` (Gemini error ${shown.httpStatus}.)` : ""}${shown.retryAfterSec ? ` Retry in ${shown.retryAfterSec}s.` : ""}`}
          </p>
          {shown.brief[lang].map((s) => (
            <div key={s.id}>
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">{s.title}
                <span className={`rounded px-1.5 py-0.5 text-xs font-normal ${s.source === "model" ? "bg-blue-100 text-blue-900" : "bg-purple-100 text-purple-900"}`}>
                  {s.source === "model" ? (lang === "en" ? "Model estimate" : "মডেল অনুমান") : lang === "en" ? "Planning suggestion" : "পরিকল্পনার পরামর্শ"}</span></h3>
              <ul className="list-disc space-y-1 pl-5">{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}