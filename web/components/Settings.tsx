"use client";
import { useState } from "react";
import { useCook } from "@/lib/store";

export function Settings() {
  const { allergies, setAllergies } = useCook();
  const [text, setText] = useState(allergies.join(", "));
  const [saved, setSaved] = useState(false);
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Allergies and foods to avoid</h2>
      <p className="text-sm text-stone-600">Every AI change (rewrites, later the tuner and upgrades) is checked against this list in code before you see it. Recipes that already contain one get a warning.</p>
      <input value={text} onChange={e => { setText(e.target.value); setSaved(false); }} placeholder="peanut, shellfish, sesame"
        className="w-full rounded-xl border px-3 py-3" />
      <button onClick={() => { setAllergies(text.split(",")); setSaved(true); }} className="w-full rounded-xl bg-stone-900 py-3 font-semibold text-white">Save</button>
      {saved && <p className="text-sm text-green-700">Saved: {allergies.join(", ") || "none"}</p>}
    </section>
  );
}
