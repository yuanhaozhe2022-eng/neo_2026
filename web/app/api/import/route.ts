// app/api/import/route.ts: same contract as POST /import in main.py
import { findRecipeJsonLd, pageText, toRawRecipe } from "@/lib/jsonld";
import { FetchError, fetchPage } from "@/lib/server/fetchPage";

export async function POST(req: Request) {
  const { url } = (await req.json()) as { url?: string };
  if (!url) return Response.json({ error: "missing url" }, { status: 400 });
  let html: string;
  try { html = await fetchPage(url); } catch (e) {
    const status = e instanceof FetchError ? e.status : 422;
    return Response.json({ error: (e as Error).message, fallback: "paste" }, { status });
  }
  const node = findRecipeJsonLd(html);
  if (node) return Response.json({ source: "jsonld", recipe: toRawRecipe(node), sourceUrl: url });
  // no JSON-LD: the client sends this text to /api/extract (prompt 1)
  return Response.json({ source: "needs_llm", text: pageText(html), sourceUrl: url });
}
