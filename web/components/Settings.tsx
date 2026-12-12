"use client";
// Allergies: add with the box or a quick-add chip, see every entry (newest first), remove with Undo.
// The list is used by the recipe warnings, the AI rewrite guardrail and the voice agent.
import { useEffect, useRef, useState } from "react";
import { allergyKey, COMMON_ALLERGIES } from "@/lib/allergies";
import { useCook } from "@/lib/store";
import { Trash } from "./Icons";

type Removed = { name: string; index: number };

export function Settings() {
  const { allergies, addAllergy, removeAllergy, undoRemoveAllergy } = useCook();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [removed, setRemoved] = useState<Removed | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const has = (name: string) => allergies.some(a => allergyKey(a) === allergyKey(name));

  function add(name: string) {
    setNote(addAllergy(name));
    setText("");
  }

  function remove(name: string) {
    const index = removeAllergy(name);
    if (index < 0) return;
    setNote("");
    setRemoved({ name, index });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setRemoved(null), 5000);
  }

  function undo() {
    if (!removed) return;
    undoRemoveAllergy(removed.name, removed.index);
    setRemoved(null);
  }

  return (
    <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm" aria-labelledby="allergies-h">
      <div>
        <h2 id="allergies-h" className="font-semibold">Allergies and foods to avoid</h2>
        <p className="text-sm text-stone-600">Recipes with any of these get a red warning, the AI won&apos;t put them into a recipe it changes, and the voice assistant knows about them.</p>
      </div>

      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); add(text); }}>
        <label htmlFor="allergy" className="sr-only">Add an allergy</label>
        <input id="allergy" value={text} onChange={e => setText(e.target.value)} placeholder="e.g. cilantro" autoComplete="off"
          className="min-w-0 flex-1 rounded-xl border px-3 py-3" />
        <button disabled={!text.trim()} className="btn-primary rounded-xl px-5 text-lg disabled:opacity-50">Add</button>
      </form>

      <div>
        <p className="mb-2 text-sm text-stone-600">Common ones</p>
        <div className="flex flex-wrap gap-2">
          {COMMON_ALLERGIES.map(a => {
            const on = has(a);
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => (on ? remove(a) : add(a))}
                className={`rounded-full px-3 py-1.5 text-sm ${on ? "btn-secondary" : "btn-quiet"}`}>
                {on ? "✓ " : "+ "}{a}
              </button>
            );
          })}
        </div>
      </div>

      {note && <p className="text-sm text-stone-700" role="status">{note}</p>}

      <div>
        <h3 className="mb-1 text-sm font-semibold">Your list</h3>
        {allergies.length === 0 ? (
          <p className="text-sm text-stone-500">No allergies added</p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200">
            {allergies.map(a => (
              <li key={allergyKey(a)} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3">
                <span>{a}</span>
                <button type="button" onClick={() => remove(a)} aria-label={`Remove ${a}`}
                  className="rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash /></button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {removed && (
        <div role="status" className="fixed inset-x-4 bottom-24 z-30 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl bg-knife px-4 py-3 text-sm text-white shadow-lg">
          <span>Removed {removed.name}.</span>
          <button type="button" onClick={undo} className="font-semibold text-cream underline underline-offset-2">Undo</button>
        </div>
      )}
    </section>
  );
}
