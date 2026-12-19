"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReviewHost } from "./review-handshake";

type Hint = NonNullable<ReturnType<ReviewHost["current"]>>;
type Page = { hint: Hint | null } & (
  | { path: "/dearbuild" }
  | { path: "/studio/library"; renderedLocationId: string | null }
);
type Clerk = ReturnType<typeof useClerk>;
type Auth = Pick<ReturnType<typeof useAuth>, "isLoaded" | "isSignedIn" | "userId" | "sessionId" | "actor">;
type Resources = Parameters<Parameters<Clerk["addListener"]>[0]>[0];

const origin = "https://estio.co";
const endpoint = origin + "/api/studio/tenant-context";
const claimed = new WeakSet<Document>();
const readTimeout = 8_000;
const refreshAfter = 40_000;
const maxAge = 60_000;

// This read can disprove a match. It cannot prove the HttpOnly selection exists
// (the resolver can choose a default), membership or permission to review.
async function matchesTenant(locationId: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    method: "GET", credentials: "same-origin", mode: "same-origin", cache: "no-store",
    redirect: "error", referrerPolicy: "no-referrer", signal,
  });
  const cache = response.headers.get("cache-control")?.toLowerCase().split(/\s*,\s*/);
  if (response.status !== 200 || response.url !== endpoint || response.redirected ||
      !cache?.includes("private") || !cache.includes("no-store") || cache.includes("public") ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return false;
  // Match the small Response.json wire format exactly, including no duplicate keys.
  return await response.text() === JSON.stringify({ locationId, studioUnavailable: false });
}

function connect(page: Page, clerk: Clerk, publish: (host: ReviewHost | null) => void) {
  const doc = document;
  const path = page.path;
  const { account, session, location } = page.hint ?? { account: "", session: "", location: "" };
  const expected: Hint = Object.freeze({ account, session, location });
  const controller = new AbortController();
  const { signal } = controller;
  function stop() {
    claimed.add(doc);
    controller.abort();
  }
  let authLoaded = false, clerkReady = false, started = false;
  let reading = false, repeat = false;
  const changes = new EventTarget();
  let suspended = false;
  let freshUntil = 0, elapsedLimit = 0;
  let timer: number | undefined;

  function matches({ user, session }: Pick<Resources, "user" | "session">) {
    return user?.id === expected.account && session?.status === "active" && session.id === expected.session &&
      session.user?.id === expected.account && session.actor === null && session.expireAt.getTime() > Date.now();
  }

  function live(): boolean {
    if (signal.aborted) return false;
    try {
      if (window.top !== window || window.closed || window.document !== doc || doc.defaultView !== window ||
          window.location.href !== origin + path ||
          (freshUntil && (Date.now() >= freshUntil || performance.now() >= elapsedLimit))) {
        stop();
        return false;
      }
      if (clerk.status === "loading" && !clerkReady) return false;
      if (clerk.status !== "ready" || !clerk.loaded || !clerk.isSignedIn || !matches(clerk)) {
        stop();
        return false;
      }
      clerkReady = true;
      // Do not start a handoff while the initial pageshow is still pending.
      return authLoaded && started && doc.readyState === "complete";
    } catch { stop(); return false; }
  }

  const host: ReviewHost = Object.freeze({
    signal,
    current: () => live() && freshUntil && !suspended ? expected : null,
    revalidation: Object.freeze({ changes, pending: () => suspended && live() }),
  });

  // Serialize reads. An intervening event requires a new sample. An earlier
  // denial is still terminal even if a later read would match again.
  async function read() {
    if (!live()) return;
    if (reading) { repeat = true; return; }
    reading = true;
    clearTimeout(timer);
    const time = Date.now(), elapsed = performance.now();
    timer = window.setTimeout(stop, readTimeout);
    try {
      const match = await matchesTenant(location, signal);
      clearTimeout(timer);
      if (!match || Date.now() - time >= readTimeout || performance.now() - elapsed >= readTimeout || !live()) return stop();
      reading = false;
      if (repeat) { repeat = false; return void read(); }
      freshUntil = time + maxAge;
      elapsedLimit = elapsed + maxAge;
      // Refresh before expiry without interrupting an otherwise fresh handoff.
      timer = window.setTimeout(() => void read(), refreshAfter);
      const resumed = suspended;
      suspended = false;
      publish(host);
      if (resumed) changes.dispatchEvent(new Event("change"));
    } catch { stop(); }
  }

  function refresh() {
    if (!live()) return;
    // Keep the original sample's expiry as a hard limit. Signal both tabs
    // synchronously, including a recheck that finishes between polls.
    if (freshUntil && !suspended) {
      suspended = true;
      publish(null);
      changes.dispatchEvent(new Event("change"));
    }
    void read();
  }

  function startIfReady() {
    if (live() && !freshUntil && !reading) void read();
  }

  function observe(next: Page, client: Clerk, auth: Auth) {
    if (signal.aborted) return;
    if (client !== clerk || next.path !== path || !next.hint ||
        next.hint.account !== expected.account || next.hint.session !== expected.session ||
        next.hint.location !== expected.location || (next.path === "/studio/library" &&
          next.renderedLocationId !== expected.location)) return stop();
    if (!auth.isLoaded) {
      if (authLoaded) stop();
      return;
    }
    if (auth.isSignedIn !== true || auth.actor !== null || auth.userId !== expected.account ||
        auth.sessionId !== expected.session) return stop();
    authLoaded = true;
    startIfReady();
  }

  function statusChanged(status: Clerk["status"]) {
    if (status === "ready") startIfReady();
    else if (clerkReady || status !== "loading") stop();
  }

  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    publish(null);
  });
  try {
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (!navigation || entry?.type !== "navigate" || entry.name !== origin + path || entry.redirectCount !== 0 ||
        (path !== "/dearbuild" && path !== "/studio/library") ||
        !account?.trim() || !session?.trim() || typeof location !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(location)) stop();
    for (const event of ["pagehide", "popstate", "hashchange"]) window.addEventListener(event, stop, { signal });
    navigation?.addEventListener("navigate", stop, { signal });
    navigation?.addEventListener("currententrychange", stop, { signal });
    doc.addEventListener("freeze", stop, { signal });
    window.addEventListener("pageshow", event => event.persisted ? stop() : refresh(), { signal });
    // The launcher normally loses focus and may become hidden on window.open.
    window.addEventListener("focus", refresh, { signal });
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") refresh();
    }, { signal });
    // React can replay mount effects synchronously in development. Only claim
    // the surviving mount. Never reuse this document after a real teardown.
    queueMicrotask(() => {
      if (signal.aborted) return;
      if (claimed.has(doc)) return stop();
      claimed.add(doc);
      try {
        signal.addEventListener("abort", () => clerk.off("status", statusChanged));
        clerk.on("status", statusChanged);
        if (signal.aborted) return;
        const unsubscribe = clerk.addListener(resources => {
          try {
            if (!matches(resources)) return stop();
            startIfReady();
          } catch { stop(); }
        });
        if (signal.aborted) return unsubscribe();
        signal.addEventListener("abort", unsubscribe);
        started = true;
        startIfReady();
      } catch { stop(); }
    });
  } catch { stop(); }
  return { observe, dispose: () => controller.abort() };
}

/** Mount once inside a gated document. Pass Library's live Studio tenant on every render.
 * A non-null host is only a comparison source. Always check current() before handoff. */
export function useReviewHost(page: Page): ReviewHost | null {
  const clerk = useClerk();
  const auth = useAuth();
  const [host, setHost] = useState<ReviewHost | null>(null);
  const connection = useRef<ReturnType<typeof connect> | null>(null);
  useLayoutEffect(() => {
    connection.current ??= connect(page, clerk, setHost);
    connection.current.observe(page, clerk, auth);
  });
  useLayoutEffect(() => () => {
    connection.current?.dispose();
    connection.current = null;
  }, []);
  return host;
}
