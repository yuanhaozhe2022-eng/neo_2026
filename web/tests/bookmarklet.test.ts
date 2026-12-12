import { describe, expect, it } from "vitest";
import { bookmarkletCode, bookmarkletHref, decodeSent, MAX_TEXT } from "../lib/bookmarklet";
import { toRawRecipe } from "../lib/jsonld";

/** Run the real bookmark code against a fake page and return the URL it opened. */
function runOn(page: { jsonld?: string[]; text?: string; popupBlocked?: boolean; ogImage?: string }) {
  const opened: { href: string; opener: unknown } = { href: "", opener: "set" };
  const location = { href: "https://recipes.example/soup?x=1" };
  const document = {
    title: "Grandma's soup",
    body: { innerText: page.text ?? "" },
    querySelectorAll: () => (page.jsonld ?? []).map(textContent => ({ textContent })),
    querySelector: (sel: string) => (page.ogImage && sel.includes("og:image") ? { content: page.ogImage } : null),
  };
  const window = { open: () => (page.popupBlocked ? null : { set opener(v: unknown) { opened.opener = v; }, location: opened }) };
  // the bookmark is percent-encoded in the href; decode it the way a browser does before running it
  const code = decodeURIComponent(bookmarkletHref("https://quick.example/").slice("javascript:".length));
  expect(code).toBe(bookmarkletCode("https://quick.example"));
  new Function("document", "window", "location", code)(document, window, location);
  return { url: page.popupBlocked ? location.href : opened.href, opener: opened.opener };
}

const soup = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebPage", name: "Soup page" },
    { "@type": ["Recipe", "NewsArticle"], name: "Crème brûlée soup ✓", recipeYield: ["4 servings"], recipeIngredient: ["1 onion"],
      recipeInstructions: [{ "@type": "HowToStep", text: "Chop." }], aggregateRating: { ratingValue: "4.8", ratingCount: "2,300" },
      review: [{ reviewBody: "x".repeat(5000) }] },
  ],
};

describe("Send to Quick Cut bookmark", () => {
  it("sends the JSON-LD recipe in the hash, trimmed, with unicode intact", () => {
    const { url, opener } = runOn({ jsonld: ["{not json", JSON.stringify(soup)], text: "ignored" });
    expect(url.startsWith("https://quick.example/import#")).toBe(true);
    expect(url).not.toContain("?");
    expect(opener).toBeNull(); // the recipe site can't control our tab
    const sent = decodeSent(new URL(url).hash);
    expect(sent).toMatchObject({ url: "https://recipes.example/soup?x=1", title: "Grandma's soup" });
    expect(sent.text).toBeUndefined();
    expect(JSON.stringify(sent.recipe)).not.toContain("reviewBody"); // reviews are left behind
    expect(toRawRecipe(sent.recipe)).toEqual({ title: "Crème brûlée soup ✓", servings: 4, ingredients: ["1 onion"], steps: ["Chop."], rating: 4.8, ratingCount: 2300, image: null });
  });

  it("finds a Recipe under mainEntity", () => {
    const page = { "@type": "WebPage", mainEntity: { "@type": "Recipe", name: "Rice", recipeIngredient: ["rice"], recipeInstructions: "Boil." } };
    expect(decodeSent(new URL(runOn({ jsonld: [JSON.stringify(page)] }).url).hash).recipe).toMatchObject({ name: "Rice" });
  });

  it("falls back to the visible page text when there's no JSON-LD", () => {
    const sent = decodeSent(new URL(runOn({ text: "  Pasta\n\n 1. Boil water  " + "y".repeat(MAX_TEXT) }).url).hash);
    expect(sent.recipe).toBeUndefined();
    expect(sent.text!.startsWith("Pasta 1. Boil water y")).toBe(true);
    expect(sent.text!.length).toBe(MAX_TEXT);
  });

  it("uses the same tab when popups are blocked", () => {
    expect(runOn({ jsonld: [JSON.stringify(soup)], popupBlocked: true }).url).toMatch(/^https:\/\/quick\.example\/import#/);
  });

  it("sends the page's og:image as an absolute link", () => {
    const { url } = runOn({ jsonld: [JSON.stringify(soup)], ogImage: "/img/soup.jpg" });
    expect(decodeSent(new URL(url).hash).image).toBe("https://recipes.example/img/soup.jpg");
    const none = runOn({ jsonld: [JSON.stringify(soup)] });
    expect(decodeSent(new URL(none.url).hash).image).toBeUndefined();
  });

  it("rejects links it didn't make", () => {
    expect(() => decodeSent("")).toThrow(/Nothing was sent/);
    expect(() => decodeSent("#%%%")).toThrow(/damaged/);
    expect(() => decodeSent("#" + btoa(JSON.stringify({ v: 2, text: "x" })))).toThrow(/wasn't made/);
    expect(() => decodeSent("#" + btoa(JSON.stringify({ v: 1, text: "   " })))).toThrow(/didn't have a recipe/);
    expect(decodeSent("#" + btoa(JSON.stringify({ v: 1, text: "x", url: "javascript:alert(1)" }))).url).toBeUndefined();
  });
});
