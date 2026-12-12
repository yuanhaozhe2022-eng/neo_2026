"use client";
// /import#<base64 JSON>: where the Send to Quick Cut bookmark lands. The data is in the hash, so it
// never reaches the server. JSON-LD goes straight to the annotate step; page text goes through the
// AI extract step first.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import * as api from "@/lib/api";
import { decodeSent } from "@/lib/bookmarklet";
import { addImported } from "@/lib/importRecipe";
import { toRawRecipe, type RawRecipe } from "@/lib/jsonld";
import { hydrateAllergies } from "@/lib/store";

export default function ImportFromBookmark() {
  const router = useRouter();
  const [status, setStatus] = useState("Reading the recipe…");
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React runs effects twice in development
    started.current = true;
    const hash = window.location.hash;
    // drop the data from the address bar, so a reload or the back button doesn't import it again
    history.replaceState(null, "", window.location.pathname);
    (async () => {
      try {
        const sent = decodeSent(hash);
        hydrateAllergies();
        let raw: RawRecipe | null = sent.recipe ? toRawRecipe(sent.recipe) : null;
        if (raw && !raw.image && sent.image) raw = { ...raw, image: sent.image };
        if (!raw?.steps.length) {
          if (!sent.text) throw new Error("The recipe on that page has no steps, and there was no page text to read instead.");
          setStatus("This page has no recipe data, so the AI is reading the page text…");
          raw = { ...(await api.extractText(sent.text)), image: sent.image ?? null };
        }
        setStatus(`Timing the steps for ${raw.title}…`);
        await addImported(raw, sent.url);
        router.replace("/");
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [router]);

  return (
    <main className="mx-auto max-w-xl p-6">
      <div className="mb-6 flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- plain transparent PNG */}
        <img src="/logo.png" alt="" className="h-10 w-10 object-contain" />
        <h1 className="text-xl font-bold">Quick Cut</h1>
      </div>
      {error ? (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-red-700">{error}</p>
          <p className="mt-3 text-sm text-stone-600">
            You can still copy the recipe from the page and use <b>Paste recipe text</b> on the Dinner tab.
          </p>
          <Link href="/" className="btn-primary mt-4 inline-block rounded-xl px-5 py-2.5 text-lg">Go to the Dinner tab</Link>
        </div>
      ) : (
        <p className="motion-safe:animate-pulse text-stone-600">{status}</p>
      )}
    </main>
  );
}
