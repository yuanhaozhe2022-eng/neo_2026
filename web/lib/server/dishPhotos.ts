// Server only. Picks a photo from our own library (web/public/dishes/) for a recipe that came without one.
// 1. The local LLM picks from the tag list (JSON mode); the answer must be a file that's in the index and on disk.
// 2. Otherwise a keyword match between the recipe and the tags.
// 3. Otherwise nothing, and the app shows the plain color block.
// The index is web/public/dishes/index.json, built by `npm run dishes-index`.
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { askJson } from "./llm";
import { PhotoSchema, photoPrompt } from "./prompts";

export type LibraryPhoto = { file: string; tags: string[]; alt?: string };
export type PhotoPick = { file: string | null; reason: string; via: "library" | "keyword" | "none"; alt?: string };

export const dishesDir = () => process.env.DISHES_DIR || path.join(process.cwd(), "public", "dishes");

export async function loadIndex(): Promise<LibraryPhoto[]> {
  try {
    const list = JSON.parse(await readFile(path.join(dishesDir(), "index.json"), "utf8")) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter((p): p is LibraryPhoto =>
      !!p && typeof p.file === "string" && /^[\w.-]+\.(jpe?g|png|webp)$/i.test(p.file) && Array.isArray(p.tags));
  } catch { return []; }
}

/** The file is in the index and actually on disk (the model may make one up). */
async function usable(file: string | null | undefined, index: LibraryPhoto[]): Promise<string | null> {
  const name = file?.trim().replace(/^.*[\\/]/, ""); // tolerate "dishes/x.jpg"
  if (!name || !index.some(p => p.file === name)) return null;
  try { await access(path.join(dishesDir(), name)); return name; } catch { return null; }
}

const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2).map(w => w.replace(/(es|s)$/, ""));

/** Best photo by shared words. Words from the title count double; it needs at least a title hit or 2 ingredient hits. */
export function keywordMatch(title: string, ingredients: string[], index: LibraryPhoto[]): LibraryPhoto | null {
  const t = new Set(words(title));
  const ing = new Set(ingredients.flatMap(words));
  let best: LibraryPhoto | null = null;
  let bestScore = 0;
  for (const p of index) {
    const tags = new Set([...p.tags.flatMap(words), ...words(p.file.replace(/\.\w+$/, ""))]);
    let score = 0;
    for (const w of tags) { if (t.has(w)) score += 2; else if (ing.has(w)) score += 1; }
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return bestScore >= 2 ? best : null;
}

export async function pickPhoto(title: string, ingredients: string[]): Promise<PhotoPick> {
  const index = await loadIndex();
  if (!index.length) return { file: null, reason: "the photo library is empty", via: "none" };
  try {
    const out = await askJson(photoPrompt({
      title,
      ingredients: ingredients.slice(0, 30).join(", "),
      photos: index.map(p => `${p.file}: ${p.tags.join(", ")}`).join("\n"),
    }), PhotoSchema);
    const file = await usable(out.file, index);
    if (file) return { file, reason: out.reason, via: "library", alt: index.find(p => p.file === file)?.alt };
  } catch { /* the AI is down or answered badly: the keyword match still works */ }
  const kw = keywordMatch(title, ingredients, index);
  const file = kw && await usable(kw.file, index);
  if (file) return { file, reason: "matched words in the title and ingredients", via: "keyword", alt: kw.alt };
  return { file: null, reason: "no photo in the library fits", via: "none" };
}
