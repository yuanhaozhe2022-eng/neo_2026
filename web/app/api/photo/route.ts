// app/api/photo/route.ts: a photo from our library for a recipe without its own (see lib/server/dishPhotos.ts)
import { pickPhoto } from "@/lib/server/dishPhotos";

export async function POST(req: Request) {
  const { title, ingredients } = (await req.json().catch(() => ({}))) as { title?: unknown; ingredients?: unknown };
  if (typeof title !== "string" || !title.trim()) return Response.json({ error: "missing title" }, { status: 400 });
  const names = Array.isArray(ingredients) ? ingredients.filter((i): i is string => typeof i === "string").slice(0, 60) : [];
  const pick = await pickPhoto(title.slice(0, 200), names.map(n => n.slice(0, 100)));
  return Response.json(pick);
}
