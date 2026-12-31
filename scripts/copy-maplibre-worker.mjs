// Copies MapLibre's web-worker file into /public/maplibre so the browser loads it from our own origin.
// src/app/WardMap.tsx calls maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs").
// Runs automatically via the predev, prebuild and postinstall npm scripts. Works on Windows, macOS and Linux.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WORKER = "maplibre-gl-worker.mjs"; // must match the URL in WardMap.tsx
// Paths are relative to the project, not to the folder the command was run from.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const destDir = join(projectRoot, "public", "maplibre");

function fail(message) {
  console.error(`\n[copy-maplibre-worker] ERROR: ${message}\n`);
  process.exit(1);
}

// Find the installed package, including when npm hoists it elsewhere.
let packageDir = join(projectRoot, "node_modules", "maplibre-gl");
try {
  packageDir = dirname(createRequire(join(projectRoot, "package.json")).resolve("maplibre-gl/package.json"));
} catch {
  /* fall back to the default location above */
}
if (!existsSync(join(packageDir, "package.json"))) {
  fail(`maplibre-gl is not installed (looked in ${packageDir}).\nRun "npm ci" (or "npm install") in ${projectRoot} and try again.`);
}

const distDir = join(packageDir, "dist");
const workerSource = join(distDir, WORKER);
if (!existsSync(workerSource)) {
  fail(`${WORKER} was not found in ${distDir}.\nThe installed maplibre-gl version may have moved or renamed its worker file.\nCheck the files in that folder and update WORKER in scripts/copy-maplibre-worker.mjs and the URL in src/app/WardMap.tsx.`);
}

// Copy the worker, plus any sibling files it imports (none in the current version, but future versions may split it).
const toCopy = new Set([WORKER]);
const code = readFileSync(workerSource, "utf8");
for (const match of code.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)["']\.\/([\w.-]+\.m?js)["']/g)) {
  if (existsSync(join(distDir, match[1]))) toCopy.add(match[1]);
}

try {
  mkdirSync(destDir, { recursive: true });
  for (const file of toCopy) copyFileSync(join(distDir, file), join(destDir, file));
} catch (error) {
  fail(`Could not write to ${destDir}: ${error.message}`);
}

const { version } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
console.log(`[copy-maplibre-worker] maplibre-gl ${version}: copied ${[...toCopy].join(", ")} to public/maplibre`);