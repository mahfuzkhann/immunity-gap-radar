"use client";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { FOCUS, n, RISK_STYLES } from "@/lib/format";
import type { Ward } from "@/lib/engine";

// Self-hosted worker (copied to /public/maplibre by scripts/copy-maplibre-worker.mjs).
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const STREET_STYLE = "https://tiles.openfreemap.org/styles/positron";
const SCHEMATIC: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#f8fafc" } }] };

// Schematic grid: 5 columns, DNCC units on top, DSCC units below. Coordinates are an arbitrary layout, not geography.
const COLS = 5, DX = 0.018, DY = 0.016, LNG0 = 90.36, TOP = 23.87, DSCC_TOP = TOP - 3 * DY - 0.012;
const zoneTop = (city: string) => (city === "DNCC" ? TOP : DSCC_TOP);
function position(id: string): [number, number] {
  const [city, , num] = id.split("-");
  const i = Number(num) - 1;
  return [LNG0 + (i % COLS) * DX, zoneTop(city) - Math.floor(i / COLS) * DY];
}
const zone = (city: string) => {
  const t = zoneTop(city) + 0.55 * DY, b = zoneTop(city) - 2.55 * DY, w = LNG0 - 0.6 * DX, e = LNG0 + 4.6 * DX;
  return { type: "Feature" as const, properties: { city }, geometry: { type: "Polygon" as const, coordinates: [[[w, t], [e, t], [e, b], [w, b], [w, t]]] } };
};

export default function WardMap({ wards, selected, onSelect }: { wards: Ward[]; selected: string; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const modeRef = useRef<"schematic" | "street">("schematic");
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const pick = useRef(onSelect);
  const [street, setStreet] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => { pick.current = onSelect; }, [onSelect]);

  useEffect(() => {
    const map = new maplibregl.Map({
      container: box.current!, style: SCHEMATIC, cooperativeGestures: true, attributionControl: { compact: true },
      bounds: [[LNG0 - 0.75 * DX, DSCC_TOP - 2.7 * DY], [LNG0 + 4.75 * DX, TOP + 1.2 * DY]], fitBoundsOptions: { padding: 36 },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }));

    map.on("style.load", () => {
      if (modeRef.current !== "schematic") return;
      map.addSource("zones", { type: "geojson", data: { type: "FeatureCollection", features: [zone("DNCC"), zone("DSCC")] } });
      map.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": ["match", ["get", "city"], "DNCC", "#e2e8f0", "#dbeafe"], "fill-opacity": 0.7 } });
      map.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#94a3b8", "line-width": 1, "line-dasharray": [3, 2] } });
    });
    map.on("error", (e) => {
      const err = e as unknown as { error?: { message?: string }; sourceId?: string };
      const message = String(err.error?.message ?? "");
      if (/worker/i.test(message)) setNote("The map engine could not start. Use the ranking table below to pick a ward.");
      // A failed style request (no source id) means the street basemap is unavailable: go back to the schematic.
      else if (modeRef.current === "street" && !err.sourceId) {
        modeRef.current = "schematic";
        setStreet(false);
        setNote("The street map could not load, so the schematic layout is shown instead.");
        map.setStyle(SCHEMATIC, { diff: false });
      }
    });

    const made = buttons.current;
    for (const city of ["DNCC", "DSCC"]) {
      const label = document.createElement("div");
      label.textContent = `${city === "DNCC" ? "Dhaka North" : "Dhaka South"} units (illustrative)`;
      label.style.cssText = "font:600 11px system-ui;color:#334155;white-space:nowrap;pointer-events:none";
      new maplibregl.Marker({ element: label, anchor: "bottom-left" }).setLngLat([LNG0 - 0.55 * DX, zoneTop(city) + 0.5 * DY]).addTo(map);
    }
    for (const w of wards) {
      const style = RISK_STYLES[w.risk];
      const size = 26 + w.score * 0.16;
      const el = document.createElement("button");
      el.type = "button";
      el.textContent = String(w.rank);
      const text = `${w.id}: priority rank ${w.rank}, ${w.risk}, ${n(w.gap)} under-protected children (synthetic)`;
      el.setAttribute("aria-label", text);
      el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${style.hex};color:${style.text};font:700 12px system-ui;cursor:pointer;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.35)`;
      el.className = FOCUS;
      el.onclick = () => pick.current(w.id);
      const popup = new maplibregl.Popup({ closeButton: false, offset: size / 2 + 4 }).setText(`${w.id} · ${w.risk} · ${n(w.gap)} under-protected (synthetic)`);
      el.onmouseenter = () => popup.setLngLat(position(w.id)).addTo(map);
      el.onmouseleave = () => popup.remove();
      made.set(w.id, el);
      new maplibregl.Marker({ element: el }).setLngLat(position(w.id)).addTo(map);
    }
    return () => { made.clear(); map.remove(); mapRef.current = null; };
  }, [wards]);

  useEffect(() => {
    buttons.current.forEach((el, id) => {
      el.style.outline = id === selected ? "4px solid #1d4ed8" : "none";
      el.style.zIndex = id === selected ? "5" : "1";
    });
  }, [selected]);

  function toggleStreet() {
    const next = !street;
    setNote("");
    setStreet(next);
    modeRef.current = next ? "street" : "schematic";
    mapRef.current?.setStyle(next ? STREET_STYLE : SCHEMATIC, { diff: false });
  }

  return (
    <section className="rounded-lg bg-white p-4 space-y-3" aria-labelledby="map-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="map-title" className="text-lg font-semibold">Ward map</h2>
          <p className="text-sm text-slate-700">Each circle is one simulated ward unit; the number is its priority rank (1 = highest). Larger circles have higher scores.</p>
        </div>
        <button type="button" onClick={toggleStreet} aria-pressed={street} className={`rounded border px-3 py-1 text-sm ${FOCUS}`}>
          {street ? "Hide street map" : "Show street map behind"}
        </button>
      </div>
      <p className="rounded bg-amber-50 p-2 text-sm text-amber-900" role="note">
        Illustrative layout. Positions are arranged on a grid and do not show real ward locations or boundaries{street ? ", even with the street map behind them" : ""}.
      </p>
      <div ref={box} className="h-[30rem] w-full rounded md:h-[34rem]" role="region" aria-label="Map of simulated ward units" />
      {note && <p className="text-sm text-red-800" role="status">{note}</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {(Object.keys(RISK_STYLES) as (keyof typeof RISK_STYLES)[]).map((k) => (
          <span key={k}><span className="mr-1 inline-block h-3 w-3 rounded-full align-middle" style={{ background: RISK_STYLES[k].hex }} />{k}</span>
        ))}
      </p>
    </section>
  );
}