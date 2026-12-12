// lib/bookmarklet.ts: the "Send to Quick Cut" bookmark, and the decoder for what it sends.
//
// The bookmark runs on the recipe page the cook is looking at. It looks for the schema.org Recipe
// JSON-LD; if the page has none, it takes the page's visible text instead. It opens <app>/import#<data>,
// where <data> is base64url JSON. The hash never reaches a server, so recipe pages and their text
// don't end up in request logs or the tunnel.

export type SentRecipe = {
  v: 1;
  url?: string;          // the recipe page
  title?: string;        // the page title, for messages
  recipe?: unknown;      // the schema.org Recipe node (trimmed to the fields we read)
  image?: string;        // the page's og:image, for when the recipe data has no image
  text?: string;         // visible page text, only when there's no JSON-LD
};

export const MAX_TEXT = 20000;

/** Plain ES5 on purpose: it runs inside whatever page the cook is on. `__APP__` is replaced with the app's origin. */
const SOURCE = `(function(){
var APP="__APP__";
function isRecipe(n){var t=n["@type"];return t==="Recipe"||(Object.prototype.toString.call(t)==="[object Array]"&&t.indexOf("Recipe")>=0);}
function find(n,d){
  if(!n||typeof n!=="object"||d>8)return null;
  if(Object.prototype.toString.call(n)==="[object Array]"){for(var i=0;i<n.length;i++){var r=find(n[i],d+1);if(r)return r;}return null;}
  if(isRecipe(n))return n;
  return find(n["@graph"],d+1)||find(n.mainEntity,d+1)||find(n.mainEntityOfPage,d+1);
}
var recipe=null,s=document.querySelectorAll('script[type="application/ld+json"]');
for(var i=0;i<s.length&&!recipe;i++){try{recipe=find(JSON.parse(s[i].textContent),0);}catch(e){}}
var og=document.querySelector('meta[property="og:image"],meta[name="og:image"],meta[name="twitter:image"]');
var p={v:1,url:location.href,title:document.title,image:og?og.content:undefined};
if(recipe&&(recipe.recipeInstructions||recipe.recipeIngredient)){
  var r=recipe.aggregateRating||{};
  p.recipe={"@type":"Recipe",name:recipe.name,recipeYield:recipe.recipeYield,recipeIngredient:recipe.recipeIngredient,
    recipeInstructions:recipe.recipeInstructions,image:recipe.image,aggregateRating:{ratingValue:r.ratingValue,ratingCount:r.ratingCount,reviewCount:r.reviewCount}};
}else{
  p.text=String((document.body&&document.body.innerText)||"").replace(/\\s+/g," ").trim().slice(0,${MAX_TEXT});
}
var b=new TextEncoder().encode(JSON.stringify(p)),bin="";
for(var j=0;j<b.length;j+=8192)bin+=String.fromCharCode.apply(null,b.subarray(j,j+8192));
var u=APP+"/import#"+btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
var w=window.open("","_blank");
if(w){w.opener=null;w.location.href=u;}else{location.href=u;}
})();`;

/** The bookmark's JavaScript for an app running at `origin` (e.g. https://xyz.trycloudflare.com). */
export const bookmarkletCode = (origin: string) => SOURCE.replace("__APP__", origin.replace(/\/$/, "").replace(/["\\]/g, ""));

/** The javascript: URL to put in the bookmark. Percent-encoded, because browsers decode it before running it. */
export const bookmarkletHref = (origin: string) => `javascript:${encodeURIComponent(bookmarkletCode(origin))}`;

/** Decode and check what the bookmark sent. Throws with a message the cook can read. */
export function decodeSent(hash: string): SentRecipe {
  const data = hash.replace(/^#/, "");
  if (!data) throw new Error("Nothing was sent. Use the Send to Quick Cut bookmark on a recipe page.");
  if (data.length > 3_000_000) throw new Error("That page sent too much data to read.");
  let p: SentRecipe;
  try {
    const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    p = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch {
    throw new Error("The recipe data in this link is damaged. Try the bookmark again.");
  }
  if (!p || typeof p !== "object" || p.v !== 1) throw new Error("This link wasn't made by the Send to Quick Cut bookmark.");
  const url = typeof p.url === "string" && /^https?:\/\//i.test(p.url) ? p.url : undefined;
  const title = typeof p.title === "string" ? p.title.slice(0, 200) : undefined;
  const recipe = p.recipe && typeof p.recipe === "object" && !Array.isArray(p.recipe) ? p.recipe : undefined;
  const text = typeof p.text === "string" && p.text.trim() ? p.text.slice(0, MAX_TEXT) : undefined;
  let image: string | undefined;
  try { image = typeof p.image === "string" && url ? new URL(p.image, url).href : undefined; } catch { /* not a URL */ }
  if (image && !/^https?:\/\//i.test(image)) image = undefined;
  if (!recipe && !text) throw new Error("The page didn't have a recipe or any text to read.");
  return { v: 1, url, title, recipe, text, image };
}
