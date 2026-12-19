import { StrictMode, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { StudioTenantProvider, useStudioTenantHeaders } from "../../app/(main)/studio/_components/studio-tenant-context";
import { useReviewHost } from "../../lib/build/review-host-signals";
import { launchLibraryReview, receiveLibraryReview, type LibraryReview, type ReviewHost } from "../../lib/build/review-handshake";

const hint = { account: "private-user", session: "private-session", location: "private-location" };
const auth = { isLoaded: true, isSignedIn: true, userId: hint.account, sessionId: hint.session, actor: null as object | null };
const user = { id: hint.account };
const session = { id: hint.session, user, status: "active", actor: null as object | null, expireAt: new Date(Date.now() + 3600000) };
type Listener = (resources: { user: typeof user; session: typeof session | null }) => void;
const listeners = new Set<Listener>(), statusListeners = new Set<(status: string) => void>();
const clerk = {
  status: "ready", loaded: true, isSignedIn: true, user, session,
  on(_: string, fn: (status: string) => void) { statusListeners.add(fn); },
  off(_: string, fn: (status: string) => void) { statusListeners.delete(fn); },
  addListener(fn: Listener) {
    listeners.add(fn);
    if (clerk.loaded) fn(clerk);
    return () => listeners.delete(fn);
  },
};

const root = createRoot(document.querySelector("main")!);
const state = {
  hint: { ...hint } as typeof hint | null, auth, clerk, rendered: hint.location,
  subscribed: () => listeners.size + statusListeners.size,
  emit: (next: typeof session | null) => listeners.forEach(fn => fn({ user, session: next })),
  status: (next: string) => statusListeners.forEach(fn => fn(next)),
  host: null as ReviewHost | null, previous: null as ReviewHost | null,
  reads: 0, private: true, ready: 0, attempted: false, finished: false, stopped: false, sent: false,
  review: null as LibraryReview | null,
  suspensions: [] as boolean[],
  render: () => flushSync(() => root.render(<StrictMode><StudioTenantProvider locationId={state.rendered}>
    {location.pathname === "/studio/library" ? <Library /> : <Launcher />}
  </StudioTenantProvider></StrictMode>)),
  unmount: () => flushSync(() => root.render(null)),
};
declare global { interface Window { signals: typeof state; initial?: string } }
window.signals = state;

const send = window.fetch;
window.fetch = (input, init) => {
  if (input === "https://estio.co/api/studio/tenant-context") {
    state.reads++;
    state.private &&= init?.method === "GET" && init.credentials === "same-origin" && init.mode === "same-origin" &&
      init.cache === "no-store" && init.redirect === "error" && init.referrerPolicy === "no-referrer" &&
      !init.headers && !init.body && init.signal instanceof AbortSignal;
  }
  return send(input, init);
};

function useCapture(host: ReviewHost | null) {
  useLayoutEffect(() => {
    state.host = host;
    if (host) state.previous = host;
  }, [host]);
}

function Launcher() {
  const host = useReviewHost({ hint: state.hint, path: "/dearbuild" });
  useCapture(host);
  return <button disabled={!host} onClick={event => {
    if (host) void launchLibraryReview(event.nativeEvent, host).then(sent => { state.sent = sent; });
  }}>Review</button>;
}

function Library() {
  const renderedLocationId = useStudioTenantHeaders()["X-Studio-Tenant"];
  const host = useReviewHost({ hint: state.hint, path: "/studio/library", renderedLocationId });
  useCapture(host);
  useLayoutEffect(() => {
    if (!host?.current() || state.attempted) return;
    state.attempted = true;
    void receiveLibraryReview(host, (review, signal) => {
      state.review = review;
      state.ready++;
      signal.addEventListener("abort", () => { state.stopped = true; });
    }, suspended => state.suspensions.push(suspended)).finally(() => { state.finished = true; });
  }, [host]);
  return null;
}

if (window.initial === "missing") state.hint = null;
if (window.initial === "loading") auth.isLoaded = false;
if (window.initial === "hydrating") { clerk.status = "loading"; clerk.loaded = false; }
if (window.initial === "signed-out") auth.isSignedIn = false;
if (window.initial === "wrong-tenant") state.rendered = "different";
if (window.initial === "actor") auth.actor = {};
state.render();
