"use client";
import Link from "next/link";
import { useState } from "react";
import * as api from "@/lib/api";
import type { RawRecipe } from "@/lib/jsonld";
import { addImported } from "@/lib/importRecipe";
import { useCook } from "@/lib/store";
import type { Recipe } from "@/lib/types";
import rice from "@/lib/demo/rice.json";
import chicken from "@/lib/demo/chicken.json";
import broccoli from "@/lib/demo/broccoli.json";

const DEMO = [rice, chicken, broccoli] as Recipe[];

export function ImportPanel() {
  const addRecipe = useCook(s => s.addRecipe);
  const [mode, setMode] = useState<"link" | "paste">("link");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function finish(raw: RawRecipe, sourceUrl?: string, ready?: Recipe) {
    setStatus("Timing the steps…");
    await addImported(raw, sourceUrl, ready);
  }

  async function run(fn: () => Promise<void>) {
    setError(null);
    try { await fn(); setUrl(""); setText(""); }
    catch (e) {
      const err = e as api.ApiError;
      setError(err.message);
      if (err.fallback === "paste") setMode("paste");
    } finally { setStatus(null); }
  }

  const importLink = () => run(async () => {
    setStatus("Reading the recipe…");
    const { raw, sourceUrl, ready } = await api.importLink(url.trim());
    await finish(raw, sourceUrl, ready);
  });

  const importText = () => run(async () => {
    setStatus("Pulling the recipe out of the text…");
    await finish(await api.extractText(text));
  });

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3 flex gap-2 text-sm">
        {(["link", "paste"] as const).map(m => (
          <button key={m} onClick={() => setMode(m)}
            className={`rounded-full px-3 py-1 ${mode === m ? "btn-secondary" : "btn-quiet"}`}>
            {m === "link" ? "Paste a link" : "Paste recipe text"}
          </button>
        ))}
      </div>
      {mode === "link" ? (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (url.trim()) importLink(); }}>
          <input value={url} onChange={e => setUrl(e.target.value)} type="url" inputMode="url" placeholder="https://www.allrecipes.com/recipe/…"
            className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-3" />
          <button disabled={!!status || !url.trim()} className="btn-primary rounded-xl px-5 text-lg disabled:opacity-50">Add</button>
        </form>
      ) : (
        <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (text.trim()) importText(); }}>
          <textarea value={text} onChange={e => setText(e.target.value)} rows={5} placeholder="Paste the ingredients and steps (or a family recipe)…"
            className="rounded-xl border border-stone-300 px-3 py-2" />
          <button disabled={!!status || !text.trim()} className="btn-primary rounded-xl py-3.5 text-lg disabled:opacity-50">Add recipe</button>
        </form>
      )}
      {status && <p className="mt-2 motion-safe:animate-pulse text-sm text-stone-600">{status}</p>}
      {error && <p className="mt-2 text-sm text-red-600">{error}{mode === "paste" ? " Paste the recipe text instead." : ""}</p>}
      <p className="mt-3 text-sm text-stone-500">
        Site won&apos;t import? <Link href="/bookmarklet" className="underline">Add the Send to Quick Cut bookmark</Link> and send recipes from the page itself.
      </p>
      <button onClick={() => DEMO.forEach(r => addRecipe(r))} className="link-quiet mt-2 block text-sm">
        Load the demo dinner (rice + stir fry + broccoli, works offline)
      </button>
    </section>
  );
}
