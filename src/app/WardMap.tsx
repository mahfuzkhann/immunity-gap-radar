"use client";
import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import data from "../../data/dataset.json";
import type { Ward } from "@/lib/engine";

const FILL = { Critical: "#dc2626", High: "#f97316", Moderate: "#fde047", Low: "#16a34a" };

export default function WardMap({ wards, selected, onSelect }: { wards: Ward[]; selected: string; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const map = new maplibregl.Map({ container: box.current!, style: "https://tiles.openfreemap.org/styles/positron", bounds: [[90.35, 23.70], [90.45, 23.875]], fitBoundsOptions: { padding: 24 }, cooperativeGestures: true });
    map.addControl(new maplibregl.NavigationControl());
    const made = buttons.current;
    for (const w of wards) {
      const d = data.demographics.find((x) => x.ward_id === w.id)!;
      const el = document.createElement("button");
      const size = 18 + w.score / 5;
      el.textContent = String(w.rank);
      el.title = `${w.id}: ${w.risk}, score ${Math.round(w.score)}, ${Math.round(w.gap)} under-protected`;
      el.setAttribute("aria-label", el.title);
      el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${FILL[w.risk]};color:${w.risk === "Critical" || w.risk === "Low" ? "#fff" : "#000"};font-size:11px;cursor:pointer;z-index:${26 - w.rank}`;
      el.onclick = () => onSelect(w.id);
      made.set(w.id, el);
      new maplibregl.Marker({ element: el }).setLngLat([d.longitude, d.latitude]).addTo(map);
    }
    return () => { made.clear(); map.remove(); };
  }, [wards, onSelect]);

  useEffect(() => {
    buttons.current.forEach((el, id) => { el.style.outline = id === selected ? "4px solid #1d4ed8" : "1px solid #fff"; });
  }, [selected]);

  return (
    <section className="rounded-lg bg-white p-4 space-y-2">
      <h2 className="font-semibold">Ward map (illustrative)</h2>
      <p className="text-sm text-slate-600">Marker positions are synthetic. They are not real ward locations or boundaries. Number is priority rank.</p>
      <div ref={box} className="h-96 w-full rounded" />
      <p className="flex flex-wrap gap-3 text-sm">{Object.entries(FILL).map(([k, c]) => <span key={k}><span className="mr-1 inline-block h-3 w-3 rounded-full" style={{ background: c }} />{k}</span>)}</p>
    </section>
  );
}