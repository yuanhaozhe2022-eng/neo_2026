#!/usr/bin/env node
// Build web/public/dishes/index.json, the photo library the local AI picks from.
//
//   npm run dishes-index
//
// Every .jpg/.jpeg/.png/.webp in web/public/dishes gets an entry with 5-10 tags. Entries already in the
// index keep their tags and alt text (edit them by hand any time); photos that are gone are dropped.
// New photos get tags from the local model (Ollama, JSON mode) based on the FILE NAME, because the text
// model can't see the picture: name files after what they show, e.g. steamed-broccoli-bowl.jpg.
// Without Ollama the tags are just the words of the file name.
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(WEB, "public", "dishes");
const INDEX = path.join(DIR, "index.json");

// the same settings the app uses, from web/.env.local
const env = { ...process.env };
try {
  for (const line of (await readFile(path.join(WEB, ".env.local"), "utf8")).split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch { /* no .env.local: defaults */ }
const OLLAMA = (env.OLLAMA_URL || "http://localhost:11434").replace(/\/$/, "");
const MODEL = env.OLLAMA_MODEL || "qwen2.5:7b";

const nameWords = file => file.replace(/\.\w+$/, "").toLowerCase().split(/[^a-z]+/).filter(w => w.length > 1);
const altFromName = file => { const w = nameWords(file).join(" "); return w.charAt(0).toUpperCase() + w.slice(1); };

async function tagsFor(file) {
  const fallback = [...new Set(nameWords(file))];
  try {
    const res = await fetch(`${OLLAMA}/v1/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model: MODEL, temperature: 0.2, response_format: { type: "json_object" },
        messages: [{ role: "user", content: `A food photo file is named "${file}". Give 5 to 10 short lowercase tags for it: the dish, its main ingredients, the kind of dish (soup, salad, side, main, dessert), and the cuisine if clear. Use only what the name says or clearly implies. Return JSON only: {"tags": ["..."]}` }],
      }),
    });
    const content = (await res.json()).choices?.[0]?.message?.content;
    const tags = JSON.parse(content).tags;
    if (Array.isArray(tags)) {
      const clean = [...new Set([...fallback, ...tags.filter(t => typeof t === "string").map(t => t.trim().toLowerCase()).filter(Boolean)])].slice(0, 10);
      if (clean.length >= 5) return clean;
    }
  } catch { /* Ollama not running or a bad answer */ }
  console.warn(`  ${file}: using the file name's words as tags (${fallback.join(", ")}); add more by hand for better matches`);
  return fallback;
}

let old = [];
try { old = JSON.parse(await readFile(INDEX, "utf8")); } catch { /* first run */ }
let files = [];
try { files = (await readdir(DIR)).filter(f => /^[\w.-]+\.(jpe?g|png|webp)$/i.test(f)).sort(); }
catch { console.error(`No folder ${DIR}. Create it and put the dish photos in it.`); process.exit(1); }

const index = [];
for (const file of files) {
  const kept = old.find(p => p.file === file);
  if (kept?.tags?.length) { index.push(kept); continue; }
  console.log(`Tagging ${file}…`);
  index.push({ file, tags: await tagsFor(file), alt: altFromName(file) });
}
await writeFile(INDEX, JSON.stringify(index, null, 2) + "\n");
const dropped = old.filter(p => !files.includes(p.file)).length;
console.log(`Wrote ${path.relative(WEB, INDEX)}: ${index.length} photo${index.length === 1 ? "" : "s"}${dropped ? `, dropped ${dropped} missing` : ""}.`);
if (!index.length) console.log("The folder has no photos yet, so recipes without their own image show the color block.");
