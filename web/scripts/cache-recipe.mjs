#!/usr/bin/env node
// Pre-load the demo safety cache (web/data/import-cache/) with a recipe, through the running app's own import.
//
//   npm run cache-recipe -- <url>                     import the page now and save it
//   npm run cache-recipe -- <url> --text recipe.txt   use pasted recipe text from a file, saved under that URL
//
// The app has to be running (./start.sh or npm run dev). APP_URL sets where, default http://localhost:3000.
import { readFile } from "node:fs/promises";

const APP = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const args = process.argv.slice(2);
const textAt = args.indexOf("--text");
const textFile = textAt >= 0 ? args[textAt + 1] : null;
const url = args.find((a, i) => !a.startsWith("--") && (textAt < 0 || i !== textAt + 1));

function usage(msg) {
  if (msg) console.error(`Error: ${msg}\n`);
  console.error("Usage: npm run cache-recipe -- <url> [--text recipe.txt]");
  process.exit(1);
}
if (!url) usage("give the recipe's URL (it's the key the import looks up later)");
if (textAt >= 0 && !textFile) usage("--text needs a file name");
try { new URL(url); } catch { usage(`"${url}" isn't a URL`); }

async function post(path, body, seconds = 150) {
  let res;
  try {
    res = await fetch(`${APP}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    console.error(`Error: couldn't reach the app at ${APP} (${e.message}). Start it with ./start.sh or npm run dev first.`);
    process.exit(1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { console.error(`Error from ${path}: ${data.error ?? data.say ?? res.status}`); process.exit(1); }
  return data;
}

let raw;
if (textFile) {
  console.log(`Reading the recipe out of ${textFile}…`);
  const { recipe } = await post("/api/extract", { text: await readFile(textFile, "utf8") });
  raw = recipe;
} else {
  console.log(`Importing ${url}…`);
  const r = await post("/api/import", { url }, 30);
  if (r.source === "cached") {
    console.log(`The site didn't answer, but this URL is already cached (${r.recipe.title}). Nothing changed.`);
    process.exit(0);
  }
  if (r.source === "jsonld") raw = r.recipe;
  else {
    console.log("The page has no recipe data, so the AI is reading the page text…");
    raw = { ...(await post("/api/extract", { text: r.text })).recipe, image: r.image ?? null };
  }
}
console.log(`Timing the steps for ${raw.title}…`);
const { recipe } = await post("/api/annotate", { raw, sourceUrl: url }); // a successful annotate saves the cache entry
console.log(`Saved "${recipe.title}" (${recipe.steps.length} steps) to web/data/import-cache/ for ${url}`);
