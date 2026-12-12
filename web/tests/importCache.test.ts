// The demo safety cache: a link that imported fine once still imports when the site is down or slow.
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recipe } from "../lib/types";

// the page fetcher is swapped per test: a working site, a dead one, or one that never answers
const page = vi.hoisted(() => ({ fetch: (async () => "") as (url: string) => Promise<string> }));
vi.mock("@/lib/server/fetchPage", async orig => ({
  ...(await orig<typeof import("../lib/server/fetchPage")>()),
  fetchPage: (url: string) => page.fetch(url),
}));

const { POST: importLink } = await import("../app/api/import/route");
const { POST: annotate } = await import("../app/api/annotate/route");
const { FetchError } = await import("../lib/server/fetchPage");
const { normalizeUrl, readCachedImport } = await import("../lib/server/importCache");

const URL_ = "https://www.recipes.example/lemon-chicken/?utm_source=newsletter&utm_medium=email#recipe-card";
const HTML = `<html><head><meta property="og:image" content="/img/lemon-chicken.jpg">
<script type="application/ld+json">${JSON.stringify({
  "@type": "Recipe", name: "Lemon chicken", recipeYield: "4",
  recipeIngredient: ["4 chicken thighs", "1 lemon"],
  recipeInstructions: [{ "@type": "HowToStep", text: "Roast the chicken 35 minutes." }, { "@type": "HowToStep", text: "Squeeze the lemon over it." }],
})}</script></head><body>Lemon chicken</body></html>`;
const ANNOTATED = {
  ingredients: [{ name: "chicken thighs", amount: 4, unit: null, note: null }, { name: "lemon", amount: 1, unit: null, note: null }],
  steps: [
    { id: "lemon-chicken-1", text: "Roast the chicken", minutes: 35, active: false, after: [] },
    { id: "lemon-chicken-2", text: "Squeeze the lemon over it", minutes: 1, active: true, after: ["lemon-chicken-1"] },
  ],
};

let dir: string;
const info = vi.fn();
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "import-cache-"));
  vi.stubEnv("IMPORT_CACHE_DIR", dir);
  vi.stubEnv("LLM_PROVIDER", "ollama");
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => Response.json({
    choices: [{ message: { content: JSON.stringify(ANNOTATED) }, finish_reason: "stop" }],
    usage: { prompt_tokens: Math.ceil(String(init.body).length / 4) },
  }));
  info.mockReset();
  vi.spyOn(console, "info").mockImplementation(info);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });

const post = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://test/api", { method: "POST", body: JSON.stringify(body) }));

/** What the app does for a link: /api/import, then /api/annotate with the source URL. */
async function importOnce(url: string) {
  const res = await post(importLink, { url });
  const r = await res.json();
  expect(r.source).toBe("jsonld");
  const a = await post(annotate, { raw: r.recipe, sourceUrl: url });
  expect(a.status).toBe(200);
  return { raw: r.recipe, recipe: (await a.json()).recipe as Recipe };
}

describe("normalizeUrl", () => {
  it("drops anchors, tracking params, www and the trailing slash", () => {
    expect(normalizeUrl(URL_)).toBe("https://recipes.example/lemon-chicken");
    expect(normalizeUrl("http://Recipes.example:80/lemon-chicken?fbclid=x&b=2&a=1")).toBe("https://recipes.example/lemon-chicken?a=1&b=2");
    expect(normalizeUrl("https://recipes.example/lemon-chicken?page=2")).not.toBe(normalizeUrl("https://recipes.example/lemon-chicken"));
  });
});

describe("import cache", () => {
  it("serves the saved recipe when the site is dead", async () => {
    page.fetch = async () => HTML;
    const first = await importOnce(URL_);
    expect(first.raw.image).toBe("https://www.recipes.example/img/lemon-chicken.jpg"); // og:image, made absolute
    expect(await readdir(dir)).toHaveLength(1);

    page.fetch = async () => { throw new FetchError("the site is down", 502); };
    // the same page reached through a different tracking link still hits the cache
    const res = await post(importLink, { url: "https://recipes.example/lemon-chicken?utm_campaign=x" });
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.source).toBe("cached");
    expect(r.recipe).toEqual(first.recipe);
    expect(r.raw).toEqual(first.raw);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("served from cache"));
  });

  it("serves the saved recipe when the site takes too long", async () => {
    vi.stubEnv("IMPORT_TIMEOUT_MS", "50");
    page.fetch = async () => HTML;
    const first = await importOnce(URL_);
    page.fetch = () => new Promise(() => {}); // never answers
    const started = Date.now();
    const r = await (await post(importLink, { url: URL_ })).json();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.source).toBe("cached");
    expect(r.recipe.title).toBe(first.recipe.title);
  });

  it("uses the live page when it works, and fails normally with no cached copy", async () => {
    page.fetch = async () => HTML;
    await importOnce(URL_);
    expect((await (await post(importLink, { url: URL_ })).json()).source).toBe("jsonld"); // live first, always

    page.fetch = async () => { throw new FetchError("the site is down", 502); };
    const res = await post(importLink, { url: "https://other.example/soup" });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ fallback: "paste" });
    expect(info).not.toHaveBeenCalledWith(expect.stringContaining("served from cache"));
  });

  it("doesn't save pasted text that has no URL", async () => {
    const a = await post(annotate, { raw: { title: "Lemon chicken", servings: 4, ingredients: ["1 lemon"], steps: ["Roast 35 minutes."] } });
    expect(a.status).toBe(200);
    expect(await readdir(dir).catch(() => [])).toHaveLength(0);
    expect(await readCachedImport("https://recipes.example/lemon-chicken")).toBeNull();
  });
});
