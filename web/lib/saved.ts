// lib/saved.ts
import type { Recipe } from "./types";

export type RecipeMeta = {
  rating?: number | null;      // from the source site's JSON-LD
  ratingCount?: number | null;
  site?: string;               // "allrecipes.com"
  modified?: boolean;          // changed by a rewrite or the tuner: "Modified, not tested yet"
  photo?: DishPhoto;           // chosen once, then kept with the recipe (lib/photos.ts)
};

/**
 * The dish's picture. "recipe": the recipe's own image from the import. "library"/"keyword": picked from
 * web/public/dishes by the local AI or by keyword match. "none": nothing fits, show the color block.
 */
export type DishPhoto = { src: string; source: "recipe" | "library" | "keyword" | "none"; reason?: string; alt?: string };

export type SavedRecipe = Recipe & RecipeMeta & { savedAt: string; lastCooked?: string; favorite?: boolean; notes?: string[] };
export type SavedDinner = { id: string; name: string; recipeSlugs: string[] };

const KEY_R = "cook.recipes.v1";
const KEY_D = "cook.dinners.v1";

function load<T>(key: string): T[] {
  try { return JSON.parse(localStorage.getItem(key) ?? "[]") as T[]; } catch { return []; }
}
function store<T>(key: string, items: T[]) {
  try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* storage full or blocked: keep going without saving */ }
}

export const listRecipes = () => load<SavedRecipe>(KEY_R);
export const getRecipe = (slug: string) => listRecipes().find(r => r.slug === slug);

export function saveRecipe(r: Recipe, extra: Partial<SavedRecipe> = {}) {
  const all = listRecipes().filter(x => x.slug !== r.slug);
  const prev = getRecipe(r.slug);
  store(KEY_R, [{ ...prev, ...r, ...extra, savedAt: new Date().toISOString() } as SavedRecipe, ...all]);
}

/** Store the chosen photo on a saved recipe without moving it in the list. */
export function setRecipePhoto(slug: string, photo: DishPhoto) {
  const all = listRecipes();
  if (!all.some(r => r.slug === slug)) return;
  store(KEY_R, all.map(r => (r.slug === slug ? { ...r, photo } : r)));
}

export function addNote(slug: string, note: string) {
  const r = getRecipe(slug);
  if (r) saveRecipe(r, { notes: [...(r.notes ?? []), note] });
}

export function deleteRecipe(slug: string) {
  store(KEY_R, listRecipes().filter(x => x.slug !== slug));
}

export const listDinners = () => load<SavedDinner>(KEY_D);
export function saveDinner(d: SavedDinner) {
  store(KEY_D, [d, ...listDinners().filter(x => x.id !== d.id)]);
}

/** Closest saved recipe or dinner by words in the name ("the stir fry from last week"). */
export function findSaved(query: string): { recipe?: SavedRecipe; dinner?: SavedDinner } {
  const words = query.toLowerCase().split(/\W+/).filter(w => w.length > 2);
  const score = (name: string) => words.filter(w => name.toLowerCase().includes(w)).length;
  const best = <T,>(items: T[], name: (x: T) => string) =>
    items.map(x => [x, score(name(x))] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1])[0];
  const r = best(listRecipes(), x => `${x.title} ${x.slug}`);
  const d = best(listDinners(), x => x.name);
  if (d && (!r || d[1] >= r[1])) return { dinner: d[0] };
  return r ? { recipe: r[0] } : {};
}

// allergies live in lib/allergies.ts
