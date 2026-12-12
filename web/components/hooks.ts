"use client";
import { useEffect, useState, useSyncExternalStore } from "react";

/** Re-render every `ms` so countdowns and "in 5 minutes" stay fresh. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** True after the first client render (the store lives in localStorage, so skip server rendering of it). */
const noop = () => () => {};
export const useMounted = () => useSyncExternalStore(noop, () => true, () => false);
