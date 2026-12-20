import type { ReviewHost } from "@/lib/build/review-handshake";
import type { LibraryDocumentSource } from "./library-evidence";
import { initialOwner } from "./library-owner";

export type Evidence = Omit<NonNullable<ReturnType<LibraryDocumentSource>>, "takeReference">;

/** Pin one separately authorized document for capture or read-only placement. */
export function pinLibraryDocument<T extends Evidence>(host: ReviewHost, owner: Document, status: HTMLElement,
  source: (original: Document, lifetime: AbortSignal) => T | null) {
  const root = status.closest("main");
  const application = root?.closest<HTMLElement>("[data-app-shell]");
  if (!root || !application || !application.isConnected || application.inert || root.dataset.libraryView !== "sources") return;

  const lost = new AbortController();
  const stop = () => lost.abort();
  const lifetime = AbortSignal.any([host.signal, lost.signal]);
  const evidence = source(document, lifetime);
  if (!evidence || evidence.revoked.aborted) { stop(); return; }
  const signal = AbortSignal.any([lifetime, evidence.revoked]);
  const context = () => {
    if (signal.aborted || initialOwner() !== owner || !application.isConnected ||
        status.closest("main") !== root || root.closest("[data-app-shell]") !== application ||
        root.dataset.libraryView !== "sources") throw new Error("Library unavailable");
    return { root, routeTemplate: "/studio/library", view: root.dataset.libraryView };
  };
  const current = () => {
    try {
      context();
      if (evidence.isCurrent() === true && !signal.aborted) return true;
    } catch { /* Missing evidence is terminal. */ }
    stop();
    return false;
  };
  if (!current() || !host.current()) { stop(); return; }

  // Invalidate even a change and reversal between promise continuations.
  const observer = new MutationObserver(records => {
    if (records.some(record => record.target === root && record.type === "attributes")) stop();
    else current();
  });
  observer.observe(application, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-library-view"] });
  signal.addEventListener("abort", () => { observer.disconnect(); stop(); }, { once: true });

  // A slow reader must neither extend a pause nor close a newer attempt.
  const checkDocument = async (attempt: AbortSignal) => {
    const active = AbortSignal.any([signal, attempt]);
    if (active.aborted || !current() || !host.current()) return false;
    const timeout = AbortSignal.timeout(8_000);
    timeout.addEventListener("abort", stop, { signal: active });
    try {
      const match = await evidence.check(AbortSignal.any([active, timeout]));
      return !active.aborted && !timeout.aborted && match === true && current() && !!host.current();
    } finally {
      timeout.removeEventListener("abort", stop);
    }
  };

  const pinnedHost = { ...host, signal, current: () => current() ? host.current() : null };
  return { application, evidence, signal, pinnedHost, context, current, checkDocument, stop };
}
