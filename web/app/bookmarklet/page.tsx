"use client";
// /bookmarklet: how to install the Send to Quick Cut bookmark.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMounted } from "@/components/hooks";
import { bookmarkletHref } from "@/lib/bookmarklet";

export default function BookmarkletHelp() {
  const mounted = useMounted();
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  const [clicked, setClicked] = useState(false);
  const origin = mounted ? window.location.origin : "";
  const href = origin ? bookmarkletHref(origin) : "";

  // React refuses javascript: links in JSX, so the bookmark's address is set on the element directly
  useEffect(() => { if (href) link.current?.setAttribute("href", href); }, [href]);

  async function copy() {
    await navigator.clipboard.writeText(href);
    setCopied(true);
  }

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- plain transparent PNG */}
        <img src="/logo.png" alt="" className="h-10 w-10 object-contain" />
        <h1 className="text-xl font-bold">Quick Cut</h1>
      </div>

      <h2 className="text-lg font-semibold">The Send to Quick Cut bookmark</h2>
      <p>
        Some recipe sites block the link import. This bookmark gets around that by reading the recipe in your own
        browser, on the page you already have open, and sending it here. If the page has no recipe data, it sends the
        page text and the AI picks the recipe out of it.
      </p>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h3 className="font-semibold">On a computer</h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Show your bookmarks bar if it&apos;s hidden (in the browser&apos;s View or Bookmarks menu).</li>
          <li>Drag this button onto the bookmarks bar:</li>
        </ol>
        <div className="my-3">
          <a ref={link} onClick={e => { e.preventDefault(); setClicked(true); }}
            className="btn-primary inline-block cursor-grab rounded-xl px-5 py-2.5 text-lg">
            Send to Quick Cut
          </a>
          {clicked && <p className="mt-2 text-sm text-stone-600">Drag the button to the bookmarks bar instead of clicking it here. It only does something on a recipe page.</p>}
        </div>
        <ol start={3} className="list-decimal space-y-1 pl-5">
          <li>Open a recipe on any site and click <b>Send to Quick Cut</b> in the bookmarks bar.</li>
          <li>A Quick Cut tab opens, times the steps and adds the dish to tonight&apos;s dinner.</li>
        </ol>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h3 className="font-semibold">On a phone</h3>
        <p className="mt-2">
          Phones can&apos;t drag to a bookmarks bar, so the bookmark has to be made by hand. Bookmark any page, then edit that
          bookmark, name it Send to Quick Cut and replace its address with this code:
        </p>
        <button onClick={copy} disabled={!href} className="btn-secondary mt-3 rounded-xl px-4 py-2 disabled:opacity-50">
          {copied ? "Copied" : "Copy the bookmark code"}
        </button>
        <p className="mt-2 text-sm text-stone-500">
          To use it, open the recipe first. On an iPhone, open your bookmarks and tap Send to Quick Cut. In Chrome on
          Android, tapping it in the bookmarks list does nothing: type &quot;Send to Quick Cut&quot; in the address bar
          and pick the bookmark from the suggestions.
        </p>
      </section>

      <p className="text-sm text-stone-500">
        The bookmark sends recipes to {origin || "this address"}. If Quick Cut moves to a new address (the tunnel link
        changes every time start.sh runs), add the bookmark again from here.
      </p>
      <Link href="/" className="inline-block text-sm underline">Back to the Dinner tab</Link>
    </main>
  );
}
