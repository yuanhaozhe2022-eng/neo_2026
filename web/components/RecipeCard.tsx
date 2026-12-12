"use client";
import { dishColor } from "@/lib/dishColor";
import { WarningSign } from "./Icons";
import { useState } from "react";
import { DishImage } from "./DishImage";
import { allergensIn } from "@/lib/guardrails";
import { isEstimated, minutesLabel } from "@/lib/stepTimes";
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

/** `index` counts from 0, so cards 1, 3, 5… (index 0, 2, 4) have the photo on the left. */
export function RecipeCard({ recipe, index = 0 }: { recipe: Recipe; index?: number }) {
  const { removeRecipe, scale, allergies } = useCook();
  const [open, setOpen] = useState(false);
  const [units, setUnits] = useState<"recipe" | "metric" | "imperial">("recipe");
  const [note, setNote] = useState("");
  const warn = allergensIn(recipe, allergies);
  const active = recipe.steps.filter(s => s.active).reduce((a, s) => a + s.minutes, 0);
  const roughly = recipe.steps.some(s => s.active && isEstimated(s)) ? "about " : "";

  return (
    // overflow-hidden clips the photo to the card's rounded corners, so only the outer corners are round
    // the top edge is the dish's colour, the same as its ring and timeline bars
    <article className="overflow-hidden rounded-2xl border-t-[6px] bg-card shadow-sm" style={{ borderTopColor: dishColor(index) }}>
      <div className={`flex min-h-[140px] ${index % 2 ? "flex-row-reverse" : ""}`}>
        <DishImage recipe={recipe} className="w-2/5 shrink-0 self-stretch" />
        <div className="min-w-0 flex-1 p-3">
          <div className="flex items-start justify-between gap-2">
            <button onClick={() => setOpen(!open)} className="text-left">
              <h3 className="text-lg font-semibold">{recipe.title}</h3>
              <p className="text-sm text-stone-500">{recipe.steps.length} steps · {roughly}{active} min hands-on</p>
            </button>
            <button onClick={() => removeRecipe(recipe.slug)} aria-label="Remove" className="px-2 text-stone-400">✕</button>
          </div>
          <div className="mt-1 flex flex-wrap gap-1"><TrustBadge slug={recipe.slug} /></div>
          {warn.length > 0 && <p className="mt-2 flex items-start gap-2 rounded-lg bg-red-50 p-2 text-sm text-red-700"><WarningSign className="h-5 w-5" /><span>Contains {warn.join(", ")} (on your allergy list)</span></p>}
          {note && <p className="mt-2 text-sm text-amber-700">{note}</p>}
        </div>
      </div>
      {open && (
        <div className="space-y-3 p-4 pt-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {recipe.servings && (
              <label className="flex items-center gap-2">Serves
                <button className="btn-quiet rounded px-2" onClick={() => recipe.servings! > 1 && setNote(scale(recipe.slug, recipe.servings! - 1))}>−</button>
                {recipe.servings}
                <button className="btn-quiet rounded px-2" onClick={() => setNote(scale(recipe.slug, recipe.servings! + 1))}>+</button>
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
            {recipe.steps.map(s => <li key={s.id}>{s.text} <span className="text-stone-400">({minutesLabel(s)}{s.active ? "" : ", wait"})</span></li>)}
          </ol>
          {recipe.sourceUrl && <a href={recipe.sourceUrl} target="_blank" rel="noreferrer" className="text-sm text-stone-900 underline">Original recipe</a>}
        </div>
      )}
    </article>
  );
}
