"use client";
import { useState } from "react";
import { deleteRecipe, listDinners, listRecipes, saveRecipe, type SavedRecipe } from "@/lib/saved";
import { useCook } from "@/lib/store";

const metaOf = (r: SavedRecipe) => ({ rating: r.rating, ratingCount: r.ratingCount, site: r.site, modified: r.modified });

export function Library({ onCook }: { onCook: () => void }) {
  const { addRecipe, saveDinner, recipes: tonight, findSaved } = useCook();
  const [, refresh] = useState(0);
  const [name, setName] = useState("");
  const recipes = listRecipes();
  const dinners = listDinners();
  const heart = (r: SavedRecipe) => { saveRecipe(r, { favorite: !r.favorite }); refresh(n => n + 1); };
  const sorted = [...recipes].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite));

  return (
    <div className="space-y-4">
      {tonight.length > 0 && (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); saveDinner(name); setName(""); refresh(n => n + 1); }}>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Name tonight's dinner (Friday dinner)" className="min-w-0 flex-1 rounded-xl border px-3 py-2" />
          <button className="rounded-xl bg-stone-900 px-4 text-white">Save dinner</button>
        </form>
      )}
      {dinners.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Saved dinners</h2>
          <div className="space-y-2">
            {dinners.map(d => (
              <div key={d.id} className="flex items-center justify-between rounded-2xl bg-white p-3 shadow-sm">
                <span>{d.name} <span className="text-sm text-stone-500">({d.recipeSlugs.length} dishes)</span></span>
                <button onClick={async () => { await findSaved(d.name); onCook(); }} className="rounded-lg bg-orange-500 px-3 py-1 text-sm font-semibold text-white">Cook again</button>
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="mb-2 font-semibold">Saved recipes</h2>
        {!recipes.length && <p className="text-stone-500">Recipes you import are saved here, on this phone.</p>}
        <div className="space-y-2">
          {sorted.map(r => (
            <div key={r.slug} className="rounded-2xl bg-white p-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => heart(r)} className="text-xl" aria-label="Favorite">{r.favorite ? "♥" : "♡"}</button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.title}</p>
                  <p className="text-xs text-stone-500">{r.lastCooked ? `Last cooked ${new Date(r.lastCooked).toLocaleDateString()}` : "Not cooked yet"}{r.modified ? " · modified" : ""}</p>
                </div>
                <button onClick={() => { addRecipe(r, metaOf(r)); onCook(); }} className="rounded-lg bg-orange-500 px-3 py-1 text-sm font-semibold text-white">Add</button>
                <button onClick={() => { deleteRecipe(r.slug); refresh(n => n + 1); }} className="px-1 text-stone-400" aria-label="Delete">✕</button>
              </div>
              {r.notes?.length ? <p className="mt-1 text-xs text-stone-600">Notes: {r.notes.join(" · ")}</p> : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
