// Dish photos: the recipe's own image first, then the local AI's pick from public/dishes, then a keyword match.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageUrl, pageImage, toRawRecipe } from "../lib/jsonld";
import { keywordMatch, pickPhoto } from "../lib/server/dishPhotos";

describe("the recipe's own image", () => {
  it("reads JSON-LD image in its usual shapes, http(s) only", () => {
    expect(imageUrl("https://a.example/x.jpg")).toBe("https://a.example/x.jpg");
    expect(imageUrl({ "@type": "ImageObject", url: "https://a.example/y.jpg" })).toBe("https://a.example/y.jpg");
    expect(imageUrl([{ contentUrl: "https://a.example/z.jpg" }, "https://a.example/w.jpg"])).toBe("https://a.example/z.jpg");
    expect(imageUrl("data:image/png;base64,xx")).toBeNull();
    expect(toRawRecipe({ name: "Soup", recipeInstructions: "Boil.", image: ["https://a.example/s.jpg"] }).image).toBe("https://a.example/s.jpg");
  });

  it("falls back to og:image, made absolute", () => {
    expect(pageImage(`<meta property="og:image" content="/i/soup.jpg">`, "https://a.example/r/soup")).toBe("https://a.example/i/soup.jpg");
    expect(pageImage(`<meta content="https://cdn.example/t.jpg" name="twitter:image">`, "https://a.example/")).toBe("https://cdn.example/t.jpg");
    expect(pageImage(`<p>no image</p>`, "https://a.example/")).toBeNull();
  });
});

const LIBRARY = [
  { file: "roast-chicken-lemon.jpg", tags: ["roast chicken", "lemon", "thyme", "main", "oven"], alt: "Roast chicken with lemon halves" },
  { file: "green-salad.jpg", tags: ["salad", "lettuce", "cucumber", "side", "vinaigrette"] },
  { file: "tomato-soup.jpg", tags: ["soup", "tomato", "basil", "bowl", "starter"] },
];

describe("keyword match", () => {
  it("prefers words from the title and needs more than one weak hit", () => {
    expect(keywordMatch("Lemon roast chicken", ["4 chicken thighs"], LIBRARY)?.file).toBe("roast-chicken-lemon.jpg");
    expect(keywordMatch("Creamy tomato soup", ["4 tomatoes"], LIBRARY)?.file).toBe("tomato-soup.jpg");
    expect(keywordMatch("Chocolate cake", ["200 g butter", "1 lemon"], LIBRARY)).toBeNull(); // one ingredient in common is not a match
  });
});

describe("pickPhoto", () => {
  let dir: string;
  let reply: unknown;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "dishes-"));
    // roast-chicken and tomato-soup are on disk; green-salad.jpg is only in the index
    await writeFile(path.join(dir, "index.json"), JSON.stringify(LIBRARY));
    await writeFile(path.join(dir, "roast-chicken-lemon.jpg"), "");
    await writeFile(path.join(dir, "tomato-soup.jpg"), "");
    vi.stubEnv("DISHES_DIR", dir);
    vi.stubEnv("LLM_PROVIDER", "ollama");
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => reply === undefined
      ? Response.json({ error: { message: "down" } }, { status: 500 })
      : Response.json({ choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: "stop" }], usage: { prompt_tokens: Math.ceil(String(init.body).length / 4) } }));
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });

  it("takes the AI's pick when the file exists", async () => {
    reply = { file: "tomato-soup.jpg", reason: "tomato soup in a bowl" };
    expect(await pickPhoto("Roasted tomato and basil soup", ["6 tomatoes", "basil"]))
      .toEqual({ file: "tomato-soup.jpg", reason: "tomato soup in a bowl", via: "library", alt: undefined });
  });

  it("ignores a made-up or missing file and falls back to the keyword match", async () => {
    reply = { file: "lemon-chicken-tray.jpg", reason: "made up" };
    expect(await pickPhoto("Lemon roast chicken", ["chicken"])).toMatchObject({ file: "roast-chicken-lemon.jpg", via: "keyword", alt: "Roast chicken with lemon halves" });
    reply = { file: "green-salad.jpg", reason: "in the index, not on disk" };
    expect(await pickPhoto("Green salad", ["lettuce", "cucumber"])).toMatchObject({ file: null, via: "none" });
  });

  it("still matches by keyword when the AI is down, and gives up cleanly", async () => {
    reply = undefined;
    expect(await pickPhoto("Lemon roast chicken", ["chicken"])).toMatchObject({ file: "roast-chicken-lemon.jpg", via: "keyword" });
    expect(await pickPhoto("Chocolate cake", ["butter"])).toMatchObject({ file: null, via: "none" });
  });

  it("does nothing with an empty library", async () => {
    await writeFile(path.join(dir, "index.json"), "[]");
    reply = { file: "tomato-soup.jpg", reason: "x" };
    expect(await pickPhoto("Tomato soup", [])).toMatchObject({ file: null, via: "none" });
  });
});
