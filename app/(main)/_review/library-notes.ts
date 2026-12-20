import type { LibraryReviewTransport } from "@/components/dearbuild/library-review-transport";
import type {
  BindLibraryReviewSave, LibraryReview, receiveLibraryReviewWithNotes, receiveReservedLibraryReviewWithNotes, ReviewHost,
} from "@/lib/build/review-handshake";
import type { LibraryDocumentSource } from "./library-evidence";
import { initialOwner } from "./library-owner";

export type Picker = {
  Selection: typeof import("./library-picker").LibraryReviewSelection;
  application: HTMLElement;
  transport: LibraryReviewTransport;
};

type Receive = typeof receiveLibraryReviewWithNotes;
type Session = { review: LibraryReview; access: AbortSignal; bindSave: BindLibraryReviewSave };
type Evidence = Omit<NonNullable<ReturnType<LibraryDocumentSource>>, "takeReference">;
type ReceiverArgs = [host: ReviewHost, owner: Document, status: HTMLElement,
  ready: (review: LibraryReview, access: AbortSignal) => void, mount: (picker: Picker) => void];

export function receiveNotes(receive: Receive, source: LibraryDocumentSource, ...args: ReceiverArgs) {
  return receiveVerifiedNotes(source, (host, ready, pause, evidence) =>
    receive(host, ready, pause, evidence.takeReference()), ...args);
}

/** The original POST host must verify and pin the render independently. It
 * supplies no reference and cannot substitute the document or session path. */
export function receiveReservedNotes(
  receive: typeof receiveReservedLibraryReviewWithNotes, renderId: string,
  source: (original: Document, renderId: string, lifetime: AbortSignal) => Evidence | null, ...args: ReceiverArgs
) {
  return receiveVerifiedNotes((original, lifetime) => source(original, renderId, lifetime),
    (host, ready, pause) => receive(host, renderId, ready, pause), ...args);
}

/** Own one attempt across host renders. Neither the root nor the shell is
 * evidence of permission. They can only disqualify an authorized document. */
async function receiveVerifiedNotes<T extends Evidence>(
  source: (original: Document, lifetime: AbortSignal) => T | null,
  receive: (host: ReviewHost, ready: Parameters<Receive>[1], pause: (value: boolean) => void, evidence: T) => Promise<void>,
  ...[host, owner, status, ready, mount]: ReceiverArgs
) {
  const root = status.closest("main");
  const application = root?.closest<HTMLElement>("[data-app-shell]");
  if (!root || !application || !application.isConnected || application.inert || root.dataset.libraryView !== "sources") return;

  const lost = new AbortController();
  const stop = () => lost.abort();
  const lifetime = AbortSignal.any([host.signal, lost.signal]);
  const evidence = source(document, lifetime);
  if (!evidence || evidence.revoked.aborted) return stop();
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
  if (!current() || !host.current()) return stop();

  // Invalidate even a change and reversal between promise continuations.
  const observer = new MutationObserver(records => {
    if (records.some(record => record.target === root && record.type === "attributes")) stop();
    else current();
  });
  observer.observe(application, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-library-view"] });
  signal.addEventListener("abort", () => { observer.disconnect(); stop(); }, { once: true });

  let transport: LibraryReviewTransport | undefined;
  let session: Session | undefined;
  let attempt = new AbortController();
  function suspensionChanged(paused: boolean) {
    if (paused) {
      attempt.abort();
    } else {
      attempt = new AbortController();
    }
    if (transport) transport.suspensionChanged(paused);
    else if (!paused && session) void prepare(session);
  }

  // A slow reader must neither extend a pause nor close a newer attempt.
  const checkDocument = async () => {
    const active = AbortSignal.any([signal, attempt.signal]);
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

  const prepare = async ({ review, access, bindSave }: Session) => {
    const active = AbortSignal.any([access, signal, attempt.signal]);
    const live = () => !active.aborted && current() && !!host.current();
    // Check also samples both hosts. Never reuse a success from before
    // a pause, even if a new attempt has already started in the same tab.
    async function verify() {
      if (live() && await checkDocument() && live() && await review.check() && live()) return true;
      if (!active.aborted) stop();
      return false;
    }

    const timer = window.setTimeout(stop, 15_000);
    const clear = () => clearTimeout(timer);
    active.addEventListener("abort", clear, { once: true });
    try {
      if (!await verify() || !live()) return;
      const picker = await import("./library-picker");
      if (!live() || !await verify() || !live()) return;
      if (application.inert || document.querySelector('[role="dialog"], [role="alertdialog"]')) return stop();
      transport = picker.createLibraryReviewTransport({
        review, access, bindSave, readContext: context, isDocumentCurrent: current, checkDocument,
      });
      transport.access.addEventListener("abort", stop, { once: true });
      if (transport.readContext()) mount({ Selection: picker.LibraryReviewSelection, application, transport });
    } catch {
      if (!active.aborted) stop();
    } finally {
      clear();
      active.removeEventListener("abort", clear);
    }
  };

  const pinnedHost = { ...host, signal, current: () => current() ? host.current() : null };
  try {
    await receive(pinnedHost, (review, access, bindSave) => {
      access.addEventListener("abort", stop, { once: true });
      if (access.aborted || !pinnedHost.current()) return;
      session = { review, access, bindSave };
      ready(review, access);
      void prepare(session);
    }, suspensionChanged, evidence);
  } finally {
    if (!session) stop();
  }
}
