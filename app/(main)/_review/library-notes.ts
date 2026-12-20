import type { LibraryReviewTransport } from "@/components/dearbuild/library-review-transport";
import type {
  BindLibraryReviewSave, LibraryReview, receiveLibraryReviewWithNotes, receiveReservedLibraryReviewWithNotes, ReviewHost,
} from "@/lib/build/review-handshake";
import type { LibraryDocumentSource } from "./library-evidence";
import { pinLibraryDocument, type Evidence } from "./library-document";

export type Picker = {
  Selection: typeof import("./library-picker").LibraryReviewSelection;
  application: HTMLElement;
  transport: LibraryReviewTransport;
};

type Receive = typeof receiveLibraryReviewWithNotes;
type Session = { review: LibraryReview; access: AbortSignal; bindSave: BindLibraryReviewSave };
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
  const pinned = pinLibraryDocument(host, owner, status, source);
  if (!pinned) return;
  const { application, evidence, signal, pinnedHost, context, current, stop } = pinned;
  const checkDocument = () => pinned.checkDocument(attempt.signal);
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
