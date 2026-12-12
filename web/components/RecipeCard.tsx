"use client";
import { useState } from "react";
import { allergensIn } from "@/lib/guardrails";
import { useCook } from "@/lib/store";
import type { Recipe } from "@/lib/types";
import { convert, showAmount } from "@/lib/units";

export function TrustBadge({ slug }: { slug: string }) {
  const m = useCook(s => s.meta[slug]);
  if (m?.modified) return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Modified, not tested yet</span>;
  if (m?.rating) return (
    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">
      Tested: {m.rating.toFixed(1)}★{m.ratingCount ? ` from ${m.ratingCount.toLocaleString()} ratings` : ""}{m.site ? `, ${m.site}` : ""}
    </span>
  );
  return m?.site ? <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">{m.site}</span> : null;
}

export function RecipeCard({ recipe }: { recipe: Recipe }) {
  const { removeRecipe, scale, allergies } = useCook();
  const [open, setOpen] = useState(false);
  const [units, setUnits] = useState<"recipe" | "metric" | "imperial">("recipe");
  const [note, setNote] = useState("");
  const warn = allergensIn(recipe, allergies);
  const active = recipe.steps.filter(s => s.active).reduce((a, s) => a + s.minutes, 0);

  return (
    <article className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <button onClick={() => setOpen(!open)} className="text-left">
          <h3 className="text-lg font-semibold">{recipe.title}</h3>
          <p className="text-sm text-stone-500">{recipe.steps.length} steps · {active} min hands-on</p>
        </button>
        <button onClick={() => removeRecipe(recipe.slug)} aria-label="Remove" className="px-2 text-stone-400">✕</button>
      </div>
      <div className="mt-1 flex flex-wrap gap-1"><TrustBadge slug={recipe.slug} /></div>
      {warn.length > 0 && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">⚠ Contains {warn.join(", ")} (on your allergy list)</p>}
      {note && <p className="mt-2 text-sm text-amber-700">{note}</p>}
      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {recipe.servings && (
              <label className="flex items-center gap-2">Serves
                <button className="rounded bg-stone-100 px-2" onClick={() => recipe.servings! > 1 && setNote(scale(recipe.slug, recipe.servings! - 1))}>−</button>
                {recipe.servings}
                <button className="rounded bg-stone-100 px-2" onClick={() => setNote(scale(recipe.slug, recipe.servings! + 1))}>+</button>
              </label>
            )}
            <select value={units} onChange={e => setUnits(e.target.value as typeof units)} className="rounded border px-1 py-0.5">
              <option value="recipe">Recipe units</option><option value="metric">Metric</option><option value="imperial">Imperial</option>
            </select>
          </div>
          <ul className="list-disc pl-5 text-sm">
            {recipe.ingredients.map((i, n) => (
              <li key={n}>{showAmount(units === "recipe" ? i : convert(i, units))}{i.note ? `, ${i.note}` : ""}</li>
            ))}
          </ul>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {recipe.steps.map(s => <li key={s.id}>{s.text} <span className="text-stone-400">({s.minutes} min{s.active ? "" : ", wait"})</span></li>)}
          </ol>
          {recipe.sourceUrl && <a href={recipe.sourceUrl} target="_blank" rel="noreferrer" className="text-sm text-orange-600 underline">Original recipe</a>}
        </div>
      )}
    </article>
  );
}
