"use client";
import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// One page re-render re-reads every panel's server data, so panels share it: a refresh
// that ran moments ago (from any panel on the page) satisfies the others.
let lastRefreshAt = 0;
const SHARED_GAP_MS = 2500;

/** Refresh active work with backoff. Resume promptly after the tab becomes visible or reconnects. */
export function useAdaptiveRefresh(active: boolean, read: () => void | Promise<void>, startMs = 3000, maxMs = 30_000) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; }, [read]);
  useEffect(() => {
    if (!active) return;
    let delay = startMs;
    let timer: number | undefined;
    let pending = false;
    let stopped = false;
    const schedule = () => {
      if (!stopped) timer = window.setTimeout(tick, delay);
    };
    async function tick() {
      if (pending || stopped) return;
      if (document.visibilityState !== "visible" || !navigator.onLine) { schedule(); return; }
      pending = true;
      try { await latest.current(); }
      finally {
        pending = false;
        delay = Math.min(Math.round(delay * 1.5), maxMs);
        schedule();
      }
    }
    const resume = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      delay = startMs;
      window.clearTimeout(timer);
      void tick();
    };
    schedule();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [active, startMs, maxMs]);
}

export function useBackoffRefresh(active: boolean, startMs = 3000, maxMs = 30_000) {
  const router = useRouter();
  const refresh = useCallback(() => {
    const now = Date.now();
    if (now - lastRefreshAt < SHARED_GAP_MS) return;
    lastRefreshAt = now;
    router.refresh();
  }, [router]);
  useAdaptiveRefresh(active, refresh, startMs, maxMs);
}

/** While a background run is working, re-read the page's server data. */
export function AutoRefresh({ active, everyMs = 5000 }: { active: boolean; everyMs?: number }) {
  useBackoffRefresh(active, everyMs);
  return null;
}
