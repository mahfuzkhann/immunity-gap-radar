import { z } from "zod";
import { SIM, type Ward } from "./engine";
import { n } from "./format";
import { simulateCampaign } from "./simulator";

export type Lang = "en" | "bn";
export const SECTION_IDS = ["situation", "target_group", "priority_areas", "outreach", "session_placement", "logistics",
  "health_workers", "community_engagement", "communication", "challenges", "monitoring", "limitations"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
/** Sections the AI (or the offline template) writes. The first and last are always written by the engine. */
export const AI_IDS = SECTION_IDS.slice(1, -1) as Exclude<SectionId, "situation" | "limitations">[];
export type Section = { id: SectionId; title: string; source: "model" | "suggestion"; points: string[] };
export type Brief = Record<Lang, Section[]>;
type AiText = Record<Lang, Record<(typeof AI_IDS)[number], string[]>>;

export const TITLES: Record<SectionId, Record<Lang, string>> = {
  situation: { en: "Situation overview (synthetic model estimates)", bn: "পরিস্থিতির সারসংক্ষেপ (কৃত্রিম ডেটার মডেল অনুমান)" },
  target_group: { en: "Target group", bn: "লক্ষ্য শিশুদের চিহ্নিতকরণ" },
  priority_areas: { en: "Priority intervention areas", bn: "অগ্রাধিকারের এলাকা" },
  outreach: { en: "Outreach planning", bn: "আউটরিচ পরিকল্পনা" },
  session_placement: { en: "Mobile session placement", bn: "ভ্রাম্যমাণ টিকাদান সেশন বসানো" },
  logistics: { en: "Vaccine and cold-chain logistics", bn: "টিকা ও কোল্ড চেইন ব্যবস্থাপনা" },
  health_workers: { en: "Health-worker deployment", bn: "স্বাস্থ্যকর্মী মোতায়েন" },
  community_engagement: { en: "Community engagement", bn: "কমিউনিটির সম্পৃক্ততা" },
  communication: { en: "Communication and awareness", bn: "যোগাযোগ ও সচেতনতা" },
  challenges: { en: "Operational challenges", bn: "পরিচালনাগত চ্যালেঞ্জ" },
  monitoring: { en: "Monitoring indicators", bn: "পর্যবেক্ষণ সূচক" },
  limitations: { en: "Limitations and assumptions", bn: "সীমাবদ্ধতা ও ধারণা" },
};

export const requestSchema = z.object({
  wardId: z.string().regex(/^D[NS]CC-SIM-\d{2}$/),
  doses: z.number().int().min(SIM.min_doses).max(SIM.max_doses),
  targeting: z.number().min(SIM.min_targeting).max(1).default(SIM.default_targeting),
});

const points = z.array(z.string().trim().min(8).max(400)).min(1).max(4);
const lang = z.object(Object.fromEntries(AI_IDS.map((id) => [id, points])) as Record<(typeof AI_IDS)[number], typeof points>);
export const aiSchema = z.object({ en: lang, bn: lang });

/** Everything the AI is allowed to know. All numbers come from the deterministic engine. */
export function facts(w: Ward, wards: Ward[], doses: number, targeting: number) {
  const sim = simulateCampaign(wards, doses, targeting);
  const row = sim.rows.find((r) => r.id === w.id)!;
  const r0 = (x: number) => Math.round(x);
  return {
    ward: w.id, city: w.city, settlement: w.type, rank: w.rank, wardsTotal: wards.length, score: r0(w.score), risk: w.risk,
    childrenAged6to59Months: r0(w.children), underProtected: r0(w.gap), gapPercent: +w.igr.toFixed(1),
    rangeP10: r0(w.p10), rangeP90: r0(w.p90), noRoutineDose9to59Months: r0(w.reachable), infants6to8Months: r0(w.infants),
    informalSettlementChildSharePercent: r0(w.slum * 100), stockoutEvents: w.stockoutEvents, stockoutServicePointDays: r0(w.stockout),
    ageBands: w.bands.map((b) => ({ ageMonths: b.band.split("-").map(Number).join("–"), children: r0(b.children), underProtected: r0(b.underProtected), noRoutineDose: r0(b.unvaccinated) })),
    scenario: { dosesAvailableNationally: doses, dosesReachingUnvaccinatedPercent: r0(targeting * 100), dosesAllocatedHere: row.doses, childrenReachedHere: r0(row.reached), newlyProtectedHere: r0(row.protectedN) },
  };
}
export type Facts = ReturnType<typeof facts>;

const RISK_BN = { Critical: "অতি জরুরি", High: "উচ্চ", Moderate: "মাঝারি", Low: "নিম্ন" } as const;
const SETTLEMENT_BN: Record<string, string> = { "dense informal": "ঘনবসতিপূর্ণ অনানুষ্ঠানিক বসতি", "mixed dense": "মিশ্র ঘনবসতি এলাকা", "formal dense": "পরিকল্পিত ঘনবসতি এলাকা", "peri urban": "শহরতলির এলাকা" };
const topBand = (f: Facts) => f.ageBands.filter((b) => b.ageMonths !== "6–8").sort((a, b) => b.noRoutineDose - a.noRoutineDose)[0];

/** Situation and limitations: written by the engine so numbers and caveats can never be changed by the AI. */
function engineSection(id: "situation" | "limitations", f: Facts): Record<Lang, string[]> {
  const s = f.scenario;
  if (id === "limitations")
    return {
      en: ["All ward figures here are synthetic, calibrated to published national figures. They are not surveillance data, and map positions are illustrative.",
        "Estimates rely on assumed vaccine effectiveness and a simulated range, not confidence intervals from a real survey. Priority is a relative planning score, not outbreak probability.",
        "Suggestions are planning ideas, not medical advice. Check with local EPI and health authorities before any action."],
      bn: ["এখানকার সব ওয়ার্ডের তথ্য কৃত্রিম, প্রকাশিত জাতীয় পরিসংখ্যানের সঙ্গে মিলিয়ে তৈরি। এগুলো সার্ভেইল্যান্স তথ্য নয়, আর মানচিত্রের অবস্থান কেবল উদাহরণস্বরূপ।",
        "অনুমানগুলো ধরে নেওয়া টিকার কার্যকারিতা ও সিমুলেশনভিত্তিক সীমার ওপর নির্ভর করে; বাস্তব জরিপের আস্থা-ব্যবধান নয়। অগ্রাধিকার একটি আপেক্ষিক পরিকল্পনা-স্কোর, প্রাদুর্ভাবের সম্ভাবনা নয়।",
        "এই পরামর্শগুলো পরিকল্পনার ধারণা, চিকিৎসা-পরামর্শ নয়। কাজ শুরুর আগে স্থানীয় ইপিআই ও স্বাস্থ্য কর্তৃপক্ষের সঙ্গে যাচাই করুন।"],
    };
  return {
    en: [`${f.ward} (${f.settlement} settlement) ranks ${f.rank} of ${f.wardsTotal} for catch-up priority, score ${f.score}/100 (${f.risk}).`,
      `Model estimate: ${n(f.underProtected)} of ${n(f.childrenAged6to59Months)} children aged 6–59 months are under-protected (${f.gapPercent}%). In 80% of simulation runs the figure lies between ${n(f.rangeP10)} and ${n(f.rangeP90)}.`,
      `${n(f.noRoutineDose9to59Months)} of them are aged 9–59 months with no routine MR dose, so a catch-up dose could reach them. ${n(f.infants6to8Months)} infants aged 6–8 months are too young for routine MR1.`,
      `Scenario: with ${n(s.dosesAvailableNationally)} doses nationally and ${s.dosesReachingUnvaccinatedPercent}% of doses reaching unvaccinated children, ${n(s.dosesAllocatedHere)} doses go here, reaching about ${n(s.childrenReachedHere)} children and newly protecting about ${n(s.newlyProtectedHere)}.`,
      `Simulated MR stockouts: ${f.stockoutEvents} events, ${n(f.stockoutServicePointDays)} service-point days.`],
    bn: [`${f.ward} (${SETTLEMENT_BN[f.settlement] ?? f.settlement}) ক্যাচ-আপ টিকাদানের অগ্রাধিকারে ${f.wardsTotal}টির মধ্যে ${f.rank} নম্বরে; স্কোর ${f.score}/100 (${RISK_BN[f.risk]})।`,
      `মডেলের অনুমান: 6–59 মাস বয়সী ${n(f.childrenAged6to59Months)} শিশুর মধ্যে প্রায় ${n(f.underProtected)} জন (${f.gapPercent}%) যথেষ্ট সুরক্ষিত নয়। সিমুলেশনের 80% ক্ষেত্রে সংখ্যাটি ${n(f.rangeP10)} থেকে ${n(f.rangeP90)}-এর মধ্যে থাকে।`,
      `এদের মধ্যে ${n(f.noRoutineDose9to59Months)} জন 9–59 মাস বয়সী, যাদের নিয়মিত কোনো এমআর ডোজ নেই; ক্যাচ-আপ ডোজ তাদের কাছে পৌঁছাতে পারে। 6–8 মাস বয়সী ${n(f.infants6to8Months)} শিশু নিয়মিত এমআর-১ এর বয়সে এখনো পৌঁছায়নি।`,
      `পরিস্থিতি: দেশে মোট ${n(s.dosesAvailableNationally)}টি ডোজ থাকলে এবং ডোজের ${s.dosesReachingUnvaccinatedPercent}% টিকা-না-পাওয়া শিশুর কাছে পৌঁছালে এই ওয়ার্ডে ${n(s.dosesAllocatedHere)}টি ডোজ বরাদ্দ হয়; প্রায় ${n(s.childrenReachedHere)} শিশুর কাছে পৌঁছায় এবং প্রায় ${n(s.newlyProtectedHere)} শিশু নতুন করে সুরক্ষিত হয়।`,
      `কৃত্রিম টিকা সংকট: ${f.stockoutEvents}টি ঘটনা, ${n(f.stockoutServicePointDays)} সার্ভিস-পয়েন্ট-দিন।`],
  };
}

/** Deterministic planning template. Used whenever Gemini is unavailable, and it adapts to the ward's data. */
export function offlinePlan(f: Facts): AiText {
  const top = topBand(f), s = f.scenario;
  const band = top.ageMonths;
  const stock = f.stockoutEvents > 0;
  return {
    en: {
      target_group: [`Focus first on the ${n(f.noRoutineDose9to59Months)} children aged 9–59 months estimated to have no routine MR dose. The largest group is aged ${band} months (about ${n(top.noRoutineDose)}).`,
        `Infants aged 6–8 months (${n(f.infants6to8Months)}) are not yet due for routine MR1. Refer them to EPI staff, because an early dose is supplementary and does not replace the routine schedule.`],
      priority_areas: [`About ${f.informalSettlementChildSharePercent}% of children here live in simulated informal settlements. Once local mapping confirms the real clusters, start with the most crowded and hardest-to-reach ones.`,
        stock ? `Simulated stockouts here (${f.stockoutEvents} events) suggest checking which children missed doses in those periods.` : "No simulated stockouts here, so look first at routine access barriers."],
      outreach: ["Use household lists and vaccination cards to find zero-dose and missed-dose children before each session.",
        "Hold sessions at times working caregivers can attend, and plan follow-up visits for children not found at home."],
      session_placement: ["Place temporary sessions where families already gather, such as schools, community centres or markets. This model has no real facility data, so confirm sites with local health staff.",
        "Choose spots reachable through narrow lanes and crowds, with shade and waiting space."],
      logistics: ["Check vaccine carrier, ice-pack and backup capacity before fixing daily targets. Cold-chain capacity is unknown in this model.",
        `Match stock to the ${n(s.dosesAllocatedHere)} doses allocated here and plan resupply so sessions are not interrupted.`],
      health_workers: ["Pair community health workers with local volunteers for mobilisation and tracking children.",
        "Brief teams on checking vaccination history and referring unclear cases to EPI staff."],
      community_engagement: ["Work with local leaders, religious figures and women's groups to build trust and answer questions.",
        "Listen for barriers such as travel, timing and misinformation, and adapt sessions to them."],
      communication: ["Use simple Bangla messages on why two MR doses matter and when and where sessions run.",
        "Announce sessions through loudspeakers, places of worship, schools and community groups, and follow up door to door."],
      challenges: ["Population movement and informal tenancy can make children hard to track.",
        "Missing or incomplete vaccination records make it hard to know who is truly unvaccinated; this model carries uncertainty for unknown records."],
      monitoring: ["Track daily: doses given, children reached against the line list, refusals, stock balance and adverse events.",
        `Compare weekly progress with the modelled reach (about ${n(s.childrenReachedHere)} children) and flag areas falling behind.`],
    },
    bn: {
      target_group: [`প্রথমে 9–59 মাস বয়সী প্রায় ${n(f.noRoutineDose9to59Months)} শিশুকে অগ্রাধিকার দিন, যাদের নিয়মিত এমআর ডোজ নেই বলে অনুমান। সবচেয়ে বড় দলটি ${band} মাস বয়সী (প্রায় ${n(top.noRoutineDose)} জন)।`,
        `6–8 মাস বয়সী ${n(f.infants6to8Months)} শিশু এখনো নিয়মিত প্রথম ডোজের বয়সে পৌঁছায়নি। তাদের ইপিআই কর্মীর কাছে পাঠান, কারণ এই বয়সের ডোজ অতিরিক্ত ডোজ, নিয়মিত সূচির বিকল্প নয়।`],
      priority_areas: [`এই ওয়ার্ডে প্রায় ${f.informalSettlementChildSharePercent}% শিশু কৃত্রিম অনানুষ্ঠানিক বসতিতে থাকে। স্থানীয় ম্যাপিংয়ে প্রকৃত গুচ্ছগুলো নিশ্চিত হলে সবচেয়ে ঘনবসতি ও দুর্গম পাড়াগুলো দিয়ে শুরু করুন।`,
        stock ? `এখানে কৃত্রিম টিকা সংকটের ${f.stockoutEvents}টি ঘটনা আছে; ওই সময়ে কোন শিশুরা ডোজ মিস করেছে তা যাচাই করুন।` : "এই ওয়ার্ডে কৃত্রিম টিকা সংকটের ঘটনা নেই, তাই আগে নিয়মিত সেবায় পৌঁছানোর বাধাগুলো দেখুন।"],
      outreach: ["প্রতিটি সেশনের আগে পরিবারের তালিকা ও টিকা কার্ড দেখে শূন্য-ডোজ ও ডোজ-বাদ-পড়া শিশুদের খুঁজে বের করুন।",
        "কর্মজীবী অভিভাবকদের সুবিধামতো সময়ে সেশন রাখুন এবং বাড়িতে না-পাওয়া শিশুদের জন্য ফলো-আপ ভিজিটের পরিকল্পনা করুন।"],
      session_placement: ["যেখানে পরিবারগুলো এমনিতেই জড়ো হয়, যেমন স্কুল, কমিউনিটি সেন্টার বা বাজারের কাছে, সেখানে অস্থায়ী সেশন বসান। এই মডেলে বাস্তব স্বাস্থ্যকেন্দ্রের তথ্য নেই, তাই স্থান চূড়ান্ত করুন স্থানীয় স্বাস্থ্যকর্মীদের সঙ্গে।",
        "সরু গলি ও ভিড়ের কথা মাথায় রেখে সহজে পৌঁছানো যায় এমন জায়গা বেছে নিন; ছায়া ও অপেক্ষার জায়গা রাখুন।"],
      logistics: ["দৈনিক লক্ষ্য ঠিক করার আগে ভ্যাকসিন ক্যারিয়ার, আইস প্যাক ও বিকল্প ব্যবস্থার সক্ষমতা যাচাই করুন। এই মডেলে কোল্ড চেইনের সক্ষমতা জানা নেই।",
        `এই ওয়ার্ডের জন্য বরাদ্দ ${n(s.dosesAllocatedHere)}টি ডোজের সঙ্গে মজুত মিলিয়ে নিন এবং সেশন যেন থেমে না যায় সে জন্য পুনঃসরবরাহের পরিকল্পনা রাখুন।`],
      health_workers: ["অভিভাবকদের জড়ো করা ও শিশুদের খোঁজ রাখার জন্য কমিউনিটি স্বাস্থ্যকর্মীদের সঙ্গে স্থানীয় স্বেচ্ছাসেবকদের জুড়ে দিন।",
        "টিকার ইতিহাস যাচাই এবং অস্পষ্ট ক্ষেত্রে ইপিআই কর্মীর কাছে পাঠানোর বিষয়ে দলগুলোকে সংক্ষিপ্ত প্রশিক্ষণ দিন।"],
      community_engagement: ["আস্থা তৈরি ও প্রশ্নের উত্তর দিতে স্থানীয় নেতা, ধর্মীয় ব্যক্তিত্ব ও নারী দলগুলোর সঙ্গে কাজ করুন।",
        "যাতায়াত, সময় ও ভুল তথ্যের মতো বাধাগুলো শুনুন এবং সেই অনুযায়ী সেশনের পরিকল্পনা বদলান।"],
      communication: ["সহজ বাংলায় বলুন কেন এমআর-এর দুটি ডোজ গুরুত্বপূর্ণ এবং সেশন কখন ও কোথায় হবে।",
        "মাইকিং, উপাসনালয়, স্কুল ও কমিউনিটি গ্রুপের মাধ্যমে জানান এবং বাড়ি বাড়ি গিয়ে ফলো-আপ করুন।"],
      challenges: ["মানুষের স্থানান্তর ও অনানুষ্ঠানিক ভাড়াটিয়া জীবনের কারণে শিশুদের খুঁজে পাওয়া কঠিন হতে পারে।",
        "টিকার রেকর্ড অনুপস্থিত বা অসম্পূর্ণ থাকলে কে আসলে টিকা পায়নি তা বোঝা কঠিন; এই মডেলে অজানা অবস্থার অনিশ্চয়তা আছে।"],
      monitoring: ["প্রতিদিন লিখে রাখুন: দেওয়া ডোজ, তালিকার বিপরীতে পৌঁছানো শিশু, অস্বীকৃতি, মজুত ও বিরূপ প্রতিক্রিয়া।",
        `সাপ্তাহিকভাবে মডেলের অনুমানের (প্রায় ${n(s.childrenReachedHere)} শিশু) সঙ্গে অগ্রগতি মিলিয়ে দেখুন এবং পিছিয়ে থাকা এলাকা চিহ্নিত করুন।`],
    },
  };
}

/** Builds the full 12-section brief. suggestionLabel only affects how the UI describes the middle sections. */
export function combine(f: Facts, ai: AiText): Brief {
  const build = (l: Lang): Section[] => SECTION_IDS.map((id) => {
    const engine = id === "situation" || id === "limitations";
    return { id, title: TITLES[id][l], source: engine ? "model" : "suggestion",
      points: engine ? engineSection(id, f)[l] : ai[l][id as (typeof AI_IDS)[number]] };
  });
  return { en: build("en"), bn: build("bn") };
}

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const BANGLA = /[\u0980-\u09FF]/;

function collectNumbers(v: unknown, out: Set<number>) {
  if (typeof v === "number") { out.add(v); out.add(Math.round(v)); }
  else if (typeof v === "string") for (const m of v.match(/\d+(?:\.\d+)?/g) ?? []) out.add(Number(m));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => collectNumbers(x, out));
}

/**
 * Grounding check: rejects AI text that contains a number which is not in the facts,
 * is not an age range ("9–11 months"), mixes the wrong script, or includes links.
 */
export function validateAiText(ai: AiText, f: Facts): boolean {
  const allowed = new Set<number>();
  collectNumbers(f, allowed);
  const numbersOk = (text: string) => {
    const ascii = text.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
    const stripped = ascii.replace(/\d+(\s?[–-]\s?\d+)?\s*(months?|মাস)/gi, "");
    return (stripped.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).every((t) => allowed.has(Number(t.replace(/,/g, ""))));
  };
  return (["en", "bn"] as const).every((l) => AI_IDS.every((id) => ai[l][id].every((p) =>
    numbersOk(p) && !/https?:|www\./i.test(p) && (l === "bn" ? BANGLA.test(p) : !BANGLA.test(p)))));
}

export function buildPrompt(f: Facts): string {
  return `You help health planners prepare measles-rubella (MR) catch-up vaccination plans in Dhaka, Bangladesh.
The data below is SYNTHETIC model output, not surveillance. Use only these FACTS:
${JSON.stringify(f)}

Write planning suggestions for these sections, in English ("en") and natural Bangla ("bn", not word-for-word translation):
${AI_IDS.map((id) => `- ${id}: ${TITLES[id].en}`).join("\n")}

Rules:
- 1 to 3 short sentences per point, 2 to 3 points per section. Plain language for district health managers.
- You may quote a number only if it appears in FACTS, written with thousands separators such as 4,033. Age ranges such as "9–11 months" are allowed. Otherwise use words like "daily" or "weekly", never new numerals.
- Use the age-band data to say which age groups to prioritise. Mention uncertainty honestly.
- Do not invent facilities, vaccine stock, cold-chain capacity, population counts, surveillance figures, links or citations. If something is unknown, say it is unknown.
- Infants aged 6 to 8 months are not due for routine MR1 and an early dose does not replace routine doses.
- Give planning considerations, not medical instructions.
Return ONLY JSON: {"en":{"${AI_IDS.join('":[...],"')}":[...]},"bn":{...same keys...}} where each value is an array of strings.`;
}

/** Accepts plain JSON or JSON inside a code fence. Throws on anything else. */
export function parseAiJson(raw: string): unknown {
  return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}