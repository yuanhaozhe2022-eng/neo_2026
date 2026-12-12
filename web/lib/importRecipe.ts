// lib/importRecipe.ts: the last part of every import (link, pasted text, the bookmark):
// time the steps with the AI, save the recipe, and add it to tonight's dinner.
import * as api from "./api";
import type { RawRecipe } from "./jsonld";
import { saveRecipe, type RecipeMeta } from "./saved";
import { useCook } from "./store";
import type { Recipe } from "./types";

/** `ready`: an already-timed recipe (from the demo safety cache), so the AI step is skipped. */
export async function addImported(raw: RawRecipe, sourceUrl?: string, ready?: Recipe): Promise<Recipe> {
  const recipe = ready ?? await api.annotate(raw, sourceUrl);
  let site: string | undefined;
  try { site = sourceUrl ? new URL(sourceUrl).hostname.replace(/^www\./, "") : undefined; } catch { /* not a URL */ }
  // the recipe's own image comes first; without one, the views ask for a library photo (lib/photos.ts)
  const photo = raw.image ? { src: raw.image, source: "recipe" as const } : undefined;
  const meta: RecipeMeta = { rating: raw.rating ?? null, ratingCount: raw.ratingCount ?? null, site, ...(photo ? { photo } : {}) };
  saveRecipe(recipe, meta); // saved annotated, so opening it again costs no AI call
  useCook.getState().addRecipe(recipe, meta);
  return recipe;
}
