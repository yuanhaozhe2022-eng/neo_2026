// Server only. Demo safety net for link imports: every recipe that imports successfully is saved to
// web/data/import-cache/<sha256 of the normalized URL>.json. If the live import of that URL later fails or
// takes longer than 8 s, the saved copy is served instead and the app treats it as a normal import.
// The folder is gitignored. IMPORT_CACHE_DIR overrides the folder (the tests use a temporary one).
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RawRecipe } from "../jsonld";
import type { Recipe } from "../types";

export type CachedImport = {
  url: string;          // the URL as it was first imported
  key: string;          // normalized URL the hash is made from
  raw: RawRecipe;       // what the import step read (title, ingredients, steps, image)
  recipe: Recipe;       // the timed recipe after the AI step, ready to cook
  savedAt: string;
};

const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_ga|_gl|ref|ref_src|cmpid|s_kwcid)$/i;

/** The same recipe page gives the same key: no #anchor, no tracking params, sorted params, no trailing slash. */
export function normalizeUrl(input: string): string {
  const u = new URL(input.trim());
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = params.length ? `?${new URLSearchParams(params)}` : "";
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
  return `${u.protocol === "http:" ? "https:" : u.protocol}//${u.host}${u.pathname}${u.search}`;
}

export const cacheDir = () => process.env.IMPORT_CACHE_DIR || path.join(process.cwd(), "data", "import-cache");
const fileFor = (key: string) => path.join(cacheDir(), `${createHash("sha256").update(key).digest("hex")}.json`);

export async function readCachedImport(url: string): Promise<CachedImport | null> {
  let key: string;
  try { key = normalizeUrl(url); } catch { return null; }
  try {
    const c = JSON.parse(await readFile(fileFor(key), "utf8")) as CachedImport;
    return c?.recipe?.steps?.length ? c : null;
  } catch { return null; }
}

export async function saveCachedImport(url: string, raw: RawRecipe, recipe: Recipe): Promise<void> {
  let key: string;
  try { key = normalizeUrl(url); } catch { return; } // not a URL (pasted text): nothing to key it on
  const entry: CachedImport = { url, key, raw, recipe, savedAt: new Date().toISOString() };
  try {
    await mkdir(cacheDir(), { recursive: true });
    const file = fileFor(key);
    await writeFile(`${file}.tmp`, JSON.stringify(entry, null, 2));
    await rename(`${file}.tmp`, file); // a half-written file is never served
  } catch (e) {
    console.error(`[import-cache] couldn't save ${key}: ${(e as Error).message}`);
  }
}
