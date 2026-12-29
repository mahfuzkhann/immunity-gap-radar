import { GoogleGenAI } from "@google/genai";
import { aiSchema, combine, facts, offlinePlan, prompt, requestSchema } from "../../../lib/brief";
import { scoreWards, type Ward } from "../../../lib/engine";

export const maxDuration = 60;
let cache: Ward[] | undefined;
let calls: number[] = []; // per-server-instance limit to protect the API quota

export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid ward or dose count." }, { status: 400 });
  const wards = (cache ??= scoreWards());
  const ward = wards.find((w) => w.id === input.data.wardId);
  if (!ward) return Response.json({ error: "Unknown ward." }, { status: 404 });

  const f = facts(ward, wards, input.data.doses);
  const offline = (reason: string) => Response.json({ source: "offline", reason, brief: combine(f, offlinePlan(f)) });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return offline("No API key configured.");
  calls = calls.filter((t) => Date.now() - t < 60000);
  if (calls.length >= 10) return offline("Request limit reached. Try again in a minute.");
  calls.push(Date.now());

  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 45000 } });
    const res = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
      contents: prompt(f),
      config: { responseMimeType: "application/json" },
    });
    const plan = aiSchema.parse(JSON.parse(res.text ?? ""));
    return Response.json({ source: "gemini", brief: combine(f, plan) });
  } catch (error) {
    console.error("Gemini failed:", error instanceof Error ? error.name : "unknown");
    const limited = (error as { status?: number }).status === 429;
    return offline(limited ? "Gemini rate limit reached." : "Gemini is unavailable or returned an invalid reply.");
  }
}