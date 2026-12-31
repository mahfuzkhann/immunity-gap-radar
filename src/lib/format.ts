import type { Risk } from "./engine";

/** Whole number with thousands separators, e.g. 4,033. */
export const n = (x: number): string => Math.round(x).toLocaleString("en-US");
export const pct = (x: number, digits = 1): string => `${x.toFixed(digits)}%`;

/** Risk colours chosen so text on each fill keeps good contrast. */
export const RISK_STYLES: Record<Risk, { hex: string; text: string; badge: string }> = {
  Critical: { hex: "#dc2626", text: "#ffffff", badge: "bg-red-600 text-white" },
  High: { hex: "#f97316", text: "#000000", badge: "bg-orange-500 text-black" },
  Moderate: { hex: "#fde047", text: "#000000", badge: "bg-yellow-300 text-black" },
  Low: { hex: "#15803d", text: "#ffffff", badge: "bg-green-700 text-white" },
};

export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700";