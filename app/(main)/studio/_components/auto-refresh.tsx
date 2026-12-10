"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

// One page re-render re-reads every panel's server data, so panels share it: a refresh
// that ran moments ago (from any panel on the page) satisfies the others.
let lastRefreshAt = 0;
const SHARED_GAP_MS = 2500;

/**
 * While `active`, re-read the page's server data, starting at `startMs` and slowing down
 * (x1.5 each time, up to `maxMs`) so a long or stuck background run stops loading the
 * server. Hidden tabs do not refresh; returning to the tab refreshes once and starts fast again.
 */
export function useBackoffRefresh(active: boolean, startMs = 3000, maxMs = 30_000) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    let delay = startMs;
    let timer: number | undefined;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRefreshAt < SHARED_GAP_MS) return;
      lastRefreshAt = now;
      router.refresh();
    };
    const schedule = () => {
      timer = window.setTimeout(() => {
        refresh();
        delay = Math.min(Math.round(delay * 1.5), maxMs);
        schedule();
      }, delay);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refresh();
      delay = startMs;
      window.clearTimeout(timer);
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [active, startMs, maxMs, router]);
}

/** While a background run is working, re-read the page's server data. */
export function AutoRefresh({ active, everyMs = 5000 }: { active: boolean; everyMs?: number }) {
  useBackoffRefresh(active, everyMs);
  return null;
}
