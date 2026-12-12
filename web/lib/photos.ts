// lib/photos.ts: the dish's picture, chosen once and kept with the recipe.
// 1. The recipe's own image from the import (JSON-LD image, else the page's og:image).
// 2. Otherwise /api/photo: the local AI picks from our library (web/public/dishes), then a keyword match.
// 3. Otherwise "none": the views show the plain color block.
"use client";
import { useEffect } from "react";
import type { DishPhoto } from "./saved";
import { setRecipePhoto } from "./saved";
import { useCook } from "./store";
import type { Recipe } from "./types";

const asking = new Set<string>(); // one request per recipe, even with several views mounted

/** Ask the server for a library photo and keep the answer (including "none", so it doesn't ask again). */
export async function choosePhoto(recipe: Recipe): Promise<DishPhoto> {
  let photo: DishPhoto = { src: "", source: "none" };
  try {
    const res = await fetch("/api/photo", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: recipe.title, ingredients: recipe.ingredients.map(i => i.name) }),
      signal: AbortSignal.timeout(70_000),
    });
    const pick = (await res.json()) as { file: string | null; reason?: string; via?: DishPhoto["source"]; alt?: string };
    if (res.ok && pick.file) {
      photo = { src: `/dishes/${encodeURIComponent(pick.file)}`, source: pick.via === "keyword" ? "keyword" : "library", reason: pick.reason, alt: pick.alt };
    }
  } catch {
    return photo; // offline or the app is restarting: don't keep "none", try again next time
  }
  keepPhoto(recipe.slug, photo);
  return photo;
}

export function keepPhoto(slug: string, photo: DishPhoto) {
  const meta = useCook.getState().meta;
  useCook.setState({ meta: { ...meta, [slug]: { ...meta[slug], photo } } });
  setRecipePhoto(slug, photo);
}

/** The photo for a dish ("" while it's being chosen or when none fits). Starts the choice if needed. */
export function useDishPhoto(recipe: Recipe | undefined): DishPhoto | undefined {
  const photo = useCook(s => (recipe ? s.meta[recipe.slug]?.photo : undefined));
  useEffect(() => {
    if (!recipe || photo || asking.has(recipe.slug)) return;
    asking.add(recipe.slug);
    void choosePhoto(recipe).finally(() => asking.delete(recipe.slug));
  }, [recipe, photo]);
  return photo;
}
