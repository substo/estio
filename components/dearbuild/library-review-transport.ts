import type { BindLibraryReviewSave, LibraryReview } from "@/lib/build/review-handshake";
import type { LibraryPinContext } from "@/lib/build/library-pin-resolution";

/** Create once in the verified receiver, outside React render. The page owns
 * document evidence and the handshake owns the credentials and session. */
export function createLibraryReviewTransport({
  review, access, bindSave, readContext, isDocumentCurrent, checkDocument,
}: {
  review: LibraryReview;
  access: AbortSignal;
  bindSave: BindLibraryReviewSave;
  readContext: () => LibraryPinContext;
  isDocumentCurrent: () => boolean;
  checkDocument: () => Promise<boolean>;
}) {
  const original = document;
  const lost = new AbortController();
  const signal = AbortSignal.any([access, lost.signal]);
  const changes = new EventTarget();
  let paused = false;
  let generation = 0;

  function context(requireDocument: boolean): LibraryPinContext | null {
    if (signal.aborted) return null;
    try {
      const current = readContext();
      if (document === original && original.defaultView === window &&
          location.href === "https://estio.co/studio/library" &&
          current.routeTemplate === "/studio/library" && current.view === "sources" &&
          (!requireDocument || isDocumentCurrent() === true) && !signal.aborted) return current;
    } catch { /* Missing evidence ends local access. */ }
    lost.abort();
    return null;
  }

  async function resume(attempt: number) {
    const current = () => !signal.aborted && generation === attempt;
    try {
      const checked = await review.check();
      if (!current()) return;
      if (!checked || await checkDocument() !== true) {
        if (current()) lost.abort();
        return;
      }
      if (!current() || !context(true) || !current()) return;
      paused = false;
      changes.dispatchEvent(new Event("change"));
    } catch {
      if (current()) lost.abort();
    }
  }

  return Object.freeze({
    access: signal, bindSave, readContext: () => context(!paused),
    suspended: () => paused,
    subscribe(notify: () => void) {
      changes.addEventListener("change", notify);
      return () => changes.removeEventListener("change", notify);
    },
    suspensionChanged(value: boolean) {
      if (signal.aborted) return;
      if (value) {
        generation++;
        paused = true;
        changes.dispatchEvent(new Event("change"));
      } else if (paused) {
        void resume(++generation);
      }
    },
  });
}

export type LibraryReviewTransport = ReturnType<typeof createLibraryReviewTransport>;
