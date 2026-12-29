import { z } from "zod";
import { allocate, CENTRAL_VE, type Ward } from "./engine";

export const requestSchema = z.object({ wardId: z.string().regex(/^D[NS]CC-SIM-\d{2}$/), doses: z.number().int().min(5000).max(100000) });
const sections = z.array(z.object({ title: z.string().min(1), points: z.array(z.string().min(1)).min(1) })).min(1);
export const aiSchema = z.object({ en: sections, bn: sections });
export type Brief = z.infer<typeof aiSchema>;

export function facts(w: Ward, wards: Ward[], doses: number) {
  const allocated = allocate(wards, doses)[w.id];
  return {
    ward: w.id, settlement: w.type, rank: w.rank, score: Math.round(w.score), children: w.children,
    underProtected: Math.round(w.gap), gapPercent: +w.igr.toFixed(1), p10: Math.round(w.p10), p90: Math.round(w.p90),
    stockoutDays: Math.round(w.stockout), allocatedDoses: allocated, newlyProtected: Math.round(allocated * CENTRAL_VE.d911),
  };
}
type Facts = ReturnType<typeof facts>;

/** Numbers and limits always come from the engine, never from the AI. */
export function evidence(f: Facts): Brief {
  return {
    en: [
      { title: "Situation (synthetic model estimates)", points: [`${f.ward} ranks ${f.rank} of 25, score ${f.score}/100.`, `${f.underProtected} of ${f.children} children under-protected (${f.gapPercent}%), P10–P90 ${f.p10}–${f.p90}.`, `Stockout: ${f.stockoutDays} service-point days. Plan: ${f.allocatedDoses} doses, about ${f.newlyProtected} newly protected.`] },
      { title: "Limitations", points: ["Ward data is simulated; verify with local records before any action.", "Not surveillance, medical advice or an outbreak forecast."] },
    ],
    bn: [
      { title: "পরিস্থিতি (কৃত্রিম ডেটার মডেল অনুমান)", points: [`${f.ward}: ২৫টির মধ্যে অবস্থান ${f.rank}, স্কোর ${f.score}/১০০।`, `${f.children} শিশুর মধ্যে ${f.underProtected} জন যথেষ্ট সুরক্ষিত নয় (${f.gapPercent}%), সীমা ${f.p10}–${f.p90}।`, `বরাদ্দ ${f.allocatedDoses} ডোজ, নতুন সুরক্ষা প্রায় ${f.newlyProtected} শিশুর।`] },
      { title: "সীমাবদ্ধতা", points: ["ওয়ার্ডের ডেটা কৃত্রিম; পদক্ষেপের আগে স্থানীয় রেকর্ড যাচাই করুন।", "এটি সার্ভেইল্যান্স, চিকিৎসা পরামর্শ বা প্রাদুর্ভাবের পূর্বাভাস নয়।"] },
    ],
  };
}

export function offlinePlan(f: Facts): Brief {
  return {
    en: [
      { title: "Vaccination and outreach", points: ["Check vaccination cards door to door and list zero-dose and missed-dose children.", "Site temporary sessions near dense housing, at times working caregivers can attend.", "Refer infants and unclear histories to EPI staff for eligibility."] },
      { title: "Cold chain and staff", points: ["Confirm carrier, ice-pack and backup capacity before fixing session targets (capacity unknown here).", "Pair community health workers with local volunteers; engage parents and community leaders."] },
      { title: f.stockoutDays > 0 ? "Supply risk and monitoring" : "Monitoring", points: ["Track daily doses, children reached against the line list, refusals, stock balance and adverse events."] },
    ],
    bn: [
      { title: "টিকাদান ও আউটরিচ", points: ["বাড়ি বাড়ি গিয়ে টিকা কার্ড দেখে বাদ পড়া শিশুদের তালিকা করুন।", "ঘনবসতির কাছে, অভিভাবকদের সুবিধাজনক সময়ে অস্থায়ী কেন্দ্র বসান।", "ছোট শিশু ও অস্পষ্ট ইতিহাসের ক্ষেত্রে ইপিআই কর্মীর সিদ্ধান্ত নিন।"] },
      { title: "কোল্ড চেইন ও কর্মী", points: ["লক্ষ্য ঠিক করার আগে ভ্যাকসিন ক্যারিয়ার ও আইস প্যাক যাচাই করুন।", "স্বাস্থ্যকর্মী ও স্থানীয় স্বেচ্ছাসেবক একসাথে কাজ করুন।"] },
      { title: "পর্যবেক্ষণ", points: ["প্রতিদিন ডোজ, পৌঁছানো শিশু, অস্বীকৃতি, মজুত ও বিরূপ ঘটনা লিখে রাখুন।"] },
    ],
  };
}

export const combine = (f: Facts, plan: Brief): Brief => {
  const e = evidence(f);
  const join = (l: "en" | "bn") => [e[l][0], ...plan[l], e[l][1]];
  return { en: join("en"), bn: join("bn") };
};

export const prompt = (f: Facts) => `You help plan measles-rubella catch-up vaccination in Dhaka. The data is synthetic: ${JSON.stringify(f)}
Suggest planning considerations: target group, mobile session placement, cold chain, community health workers, engagement, challenges, monitoring.
Do not state numbers, facility names, stock levels, capacities or citations. No clinical instructions. Say when information is unavailable.
Return JSON {"en":[{"title":"","points":[""]}],"bn":[...]} with up to 6 short sections; bn is natural Bangla.`;