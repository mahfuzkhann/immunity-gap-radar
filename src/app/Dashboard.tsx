"use client";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { SIM, type Ward } from "@/lib/engine";
import { n, pct } from "@/lib/format";
import { simulateCampaign } from "@/lib/simulator";
import Charts from "./Charts";
import Planner from "./Planner";
import RankingTable from "./RankingTable";
import Simulator from "./Simulator";
import WardPanel from "./WardPanel";

const WardMap = dynamic(() => import("./WardMap"), {
  ssr: false,
  loading: () => <div role="status" className="flex h-[30rem] items-center justify-center rounded-lg bg-white text-slate-600">Loading map…</div>,
});

export default function Dashboard({ wards }: { wards: Ward[] }) {
  const [id, setId] = useState(wards[0].id);
  const [doses, setDoses] = useState<number>(SIM.default_doses);
  const [targeting, setTargeting] = useState<number>(SIM.default_targeting);
  const [attack, setAttack] = useState<number>(SIM.default_attack_rate);
  const ward = wards.find((w) => w.id === id) ?? wards[0];
  const sim = useMemo(() => simulateCampaign(wards, doses, targeting), [wards, doses, targeting]);

  const totalGap = wards.reduce((s, w) => s + w.gap, 0);
  const totalChildren = wards.reduce((s, w) => s + w.children, 0);
  const typical = wards.reduce((s, w) => s + w.uncertainty, 0) / wards.length;
  const north = wards.filter((w) => w.city === "DNCC").length;
  const stats = [
    ["Wards analysed", String(wards.length), `${north} Dhaka North, ${wards.length - north} Dhaka South (simulated)`],
    ["Under-protected children", n(totalGap), `estimated, of ${n(totalChildren)} aged 6–59 months`],
    ["Share under-protected", pct((100 * totalGap) / totalChildren), "children without enough measles protection"],
    ["Top priority", wards[0].id, `score ${n(wards[0].score)} of 100, relative`],
    ["Typical uncertainty", `±${n(typical)}%`, "half-width of the 80% range ÷ estimate"],
  ];

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="space-y-3">
          <h1 className="text-3xl font-semibold">Immunity Gap Radar</h1>
          <p className="max-w-3xl text-lg text-slate-700">Where are young children missing measles protection, and where should catch-up vaccination go first? A planning prototype for Dhaka, using simulated data.</p>
          <p className="rounded border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950" role="note">
            <strong>Simulated data.</strong> Ward figures are synthetic, calibrated to published national figures, and dense informal areas were deliberately given lower coverage, so their high ranking is partly built in. This is a screening and planning demonstration: not surveillance, a diagnosis, or an outbreak forecast.
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {stats.map(([k, v, hint]) => (
            <div key={k} className="border-t-2 border-slate-900 pt-2"><dt className="text-sm text-slate-700">{k}</dt><dd className="text-2xl font-semibold">{v}</dd><dd className="text-xs text-slate-600">{hint}</dd></div>
          ))}
        </dl>

        <section aria-label="How to use this dashboard" className="space-y-2">
          <ol className="grid gap-3 text-sm md:grid-cols-4">
            {[
              ["1. Find the gaps", "The map and table rank 25 simulated wards by relative need for catch-up vaccination."],
              ["2. Check the uncertainty", "Every estimate comes with a range. A wider range means less certainty."],
              ["3. Plan doses", "Set how many doses exist. The planner shows where they go and what changes."],
              ["4. Brief the team", "Gemini AI, or a built-in template, turns the numbers into a planning brief in English and Bangla."],
            ].map(([title, text]) => (
              <li key={title} className="rounded-lg bg-white p-3"><strong>{title}</strong><br />{text}</li>
            ))}
          </ol>
          <p className="text-sm text-slate-700">This tool cannot tell you when or where measles will spread, what is true in any real ward, or what an intervention will actually achieve.</p>
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-5">
          <div className="min-w-0 lg:sticky lg:top-4 lg:col-span-3"><WardMap wards={wards} selected={ward.id} onSelect={setId} /></div>
          <div className="min-w-0 lg:col-span-2"><WardPanel ward={ward} total={wards.length} /></div>
        </div>

        <Simulator doses={doses} targeting={targeting} attack={attack} sim={sim} totalGap={totalGap} onDoses={setDoses} onTargeting={setTargeting} onAttack={setAttack} />
        <RankingTable wards={wards} plan={sim.plan} selected={ward.id} onSelect={setId} />
        <Charts wards={wards} rows={sim.rows} onSelect={setId} />
        <Planner wards={wards} ward={ward} doses={doses} targeting={targeting} />

        <footer className="space-y-1 pb-8 text-sm text-slate-700">
          <p>Priority score = 35% number of under-protected children + 30% share under-protected + 15% density + 10% informal-settlement share + 10% stockouts, each ranked across these wards. It is a relative planning aid, not outbreak probability.</p>
          <p>Methods, sources and limitations are in the project README.</p>
        </footer>
      </div>
    </main>
  );
}