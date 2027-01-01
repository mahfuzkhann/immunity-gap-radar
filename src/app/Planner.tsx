"use client";
import { useEffect, useRef, useState } from "react";
import { combine, facts, offlinePlan, type Brief, type Lang } from "@/lib/brief";
import type { Ward } from "@/lib/engine";
import { FOCUS } from "@/lib/format";

type Result = { key: string; source: "gemini" | "offline"; reason?: string; retryAfterSec?: number; httpStatus?: number; requestId?: string; brief: Brief };
// The server answers within 52 s (see src/lib/gemini.ts) and Vercel stops the function at 60 s, so the browser waits a little longer than the server.
const CLIENT_TIMEOUT_MS = 56_000;
const REASONS: Record<string, string> = {
  no_key: "No Gemini key is configured on the server.", rate_limited: "Too many requests; try again shortly.", gemini_rate_limited: "Gemini is rate-limited right now.",
  timeout: "The app stopped waiting for Gemini because it took too long.", gemini_timeout: "Gemini could not finish in time.", gemini_auth: "The AI service is not set up correctly on the server.",
  invalid_response: "Gemini's answer failed our checks.", unavailable: "Gemini is unavailable.", unreachable: "The server could not be reached.",
  server_timeout: "The server took too long to answer.", client_timeout: "The request took too long and was cancelled.",
};
const BN_FONT = '"Noto Sans Bengali","Nirmala UI","Kalpurush",system-ui,sans-serif';

export default function Planner({ wards, ward, doses, targeting }: { wards: Ward[]; ward: Ward; doses: number; targeting: number }) {
  const [result, setResult] = useState<Result>();
  const [lang, setLang] = useState<Lang>("en");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController | null>(null); // a ref, not state, so a fast double click cannot start two requests
  const key = `${ward.id}:${doses}:${targeting}`;
  const shown = result?.key === key ? result : undefined; // never show a brief for a different ward or scenario

  useEffect(() => () => inFlight.current?.abort(), []); // cancel the request if the component goes away

  async function generate() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    const timer = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), CLIENT_TIMEOUT_MS);
    const offlineResult = (reason: string): Result => {
      const f = facts(ward, wards, doses, targeting);
      return { key, source: "offline", reason, brief: combine(f, offlinePlan(f)) };
    };
    try {
      const res = await fetch("/api/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wardId: ward.id, doses, targeting }), signal: controller.signal });
      // A 504 here comes from Vercel or its proxy, not from Gemini: the route itself always answers with 200 and a reason.
      if (!res.ok) setResult(offlineResult(res.status === 504 ? "server_timeout" : "unreachable"));
      else setResult({ key, ...(await res.json()) });
    } catch (error) {
      setResult(offlineResult((error as Error)?.name === "TimeoutError" ? "client_timeout" : "unreachable"));
    } finally {
      clearTimeout(timer);
      inFlight.current = null;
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
              : `Built-in template (no AI). ${REASONS[shown.reason ?? ""] ?? ""}${shown.httpStatus ? ` (Gemini error ${shown.httpStatus}.)` : ""}${shown.retryAfterSec ? ` Retry in ${shown.retryAfterSec}s.` : ""}${shown.requestId && shown.reason !== "no_key" ? ` Ref: ${shown.requestId}.` : ""}`}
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