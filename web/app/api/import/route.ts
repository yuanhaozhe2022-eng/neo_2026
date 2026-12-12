// app/api/import/route.ts: link -> recipe. Same contract as POST /import in main.py, plus the demo cache:
// the live import gets 8 seconds; if it fails or runs out of time and this URL imported fine before,
// the saved copy comes back as { source: "cached" } and the app adds it like any other import.
import { findRecipeJsonLd, pageImage, pageText, toRawRecipe } from "@/lib/jsonld";
import { FetchError, fetchPage } from "@/lib/server/fetchPage";
import { normalizeUrl, readCachedImport } from "@/lib/server/importCache";

const liveTimeoutMs = () => Number(process.env.IMPORT_TIMEOUT_MS) || 8000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FetchError(`the site took longer than ${ms / 1000} seconds`, 504)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export async function POST(req: Request) {
  const { url } = (await req.json()) as { url?: string };
  if (!url) return Response.json({ error: "missing url" }, { status: 400 });

  let html: string;
  try {
    html = await withTimeout(fetchPage(url), liveTimeoutMs());
  } catch (e) {
    const cached = await readCachedImport(url);
    if (cached) {
      console.info(`[import] served from cache: ${normalizeUrl(url)} (live import failed: ${(e as Error).message})`);
      return Response.json({ source: "cached", recipe: cached.recipe, raw: cached.raw, sourceUrl: cached.url });
    }
    const status = e instanceof FetchError ? e.status : 422;
    return Response.json({ error: (e as Error).message, fallback: "paste" }, { status });
  }

  const image = pageImage(html, url);
  const node = findRecipeJsonLd(html);
  if (node) {
    const raw = toRawRecipe(node);
    return Response.json({ source: "jsonld", recipe: { ...raw, image: raw.image ?? image }, sourceUrl: url });
  }
  // no JSON-LD: the client sends this text to /api/extract (prompt 1)
  return Response.json({ source: "needs_llm", text: pageText(html), image, sourceUrl: url });
}
