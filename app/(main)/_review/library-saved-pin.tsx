import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { receiveReservedLibraryPlacement, type ReviewHost } from "@/lib/build/review-handshake";
import { pinLibraryDocument, type Evidence } from "./library-document";

/** Only on the original authorized reserved POST. Render under Form, with a
 * connected, focusable status element. Disposal must abort the host. */
export async function receiveSavedPin(host: ReviewHost, owner: Document, renderId: string, status: HTMLElement,
  source: (original: Document, renderId: string, lifetime: AbortSignal) => Evidence | null,
  render: (view: ReactNode) => void) {
  const pinned = pinLibraryDocument(host, owner, status, (doc, signal) => source(doc, renderId, signal));
  if (!pinned) { render(null); return; }
  // An owner read may still be pending when the source is closed.
  pinned.signal.addEventListener("abort", () => render(null), { once: true });
  const { application, pinnedHost, checkDocument, stop } = pinned;
  const returnFocus = { current: status };
  let resume: (() => void) | undefined;
  let suspend: (() => void) | undefined;
  let attempt = new AbortController();
  try {
    await receiveReservedLibraryPlacement(pinnedHost, renderId, () => checkDocument(attempt.signal), stop,
      (review, access, selection, checks) => {
        access.addEventListener("abort", () => attempt.abort(), { once: true });
        const readContext = () => checks.current() ? pinned.context() : null;
        const exit = () => { void review.end(); };
        resume = async () => {
          const signal = AbortSignal.any([access, attempt.signal]);
          const live = () => !signal.aborted && checks.current() && !signal.aborted;
          const timer = window.setTimeout(stop, 15_000);
          const clear = () => clearTimeout(timer);
          signal.addEventListener("abort", clear, { once: true });
          try {
            if (!live()) return;
            const { LibraryReviewReopen } = await import("@/components/dearbuild/library-review-reopen");
            // Ignore a previous generation even if the two hosts already
            // match again. Reconfirm after import and on every resume.
            if (!live() || !await checks.confirm() || !live() ||
                !await checkDocument(signal) || !live() || !await review.check() || !live()) {
              if (!signal.aborted) stop();
              return;
            }
            if (!suspend && (application.inert || document.querySelector('[role="dialog"], [role="alertdialog"]'))) return stop();
            const show = (suspended: boolean) => flushSync(() => render(
              <LibraryReviewReopen selection={selection} application={application} access={access}
                suspended={suspended} readContext={readContext} returnFocus={returnFocus}
                onExit={exit} onReattachRequired={checks.reattach} />
            ));
            suspend = () => show(true);
            if (live()) show(false);
          } catch {
            if (!signal.aborted) stop();
          } finally {
            clear();
            signal.removeEventListener("abort", clear);
          }
        };
        resume();
      }, paused => {
        if (paused) {
          attempt.abort();
          suspend?.();
        } else {
          attempt = new AbortController();
          resume?.();
        }
      });
  } finally {
    if (!resume) stop();
  }
}
