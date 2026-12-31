// Copies MapLibre's worker files into /public so the browser can load them from our own origin.
// Runs automatically before `dev` and `build` (and after `npm install`).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

const from = "node_modules/maplibre-gl/dist";
const to = "public/maplibre";
const files = ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"];

if (!existsSync(from)) {
  console.warn("maplibre-gl is not installed yet; skipping worker copy.");
  process.exit(0);
}
mkdirSync(to, { recursive: true });
for (const f of files) copyFileSync(`${from}/${f}`, `${to}/${f}`);
console.log(`Copied MapLibre worker files to ${to}`);