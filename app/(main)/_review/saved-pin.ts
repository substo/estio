import { prepareReservedLibraryReview, type ReviewHost } from "@/lib/build/review-handshake";
import { reviewNoteDetail, type ReviewNoteDetail } from "@/lib/build/review-history-api";
import type { PinRow } from "@/lib/build/review-pin-api";
import { savedLibraryReviewSelection } from "@/lib/build/review-note";
import type { ProductMemorySession } from "../dearbuild/product-memory";

type Original = NonNullable<ReviewNoteDetail>;

export type CurrentPin = {
  revision: number;
  target: PinRow["target"];
  check: () => Promise<boolean>;
};

/** One instance per authorized Saved comments session, outside its dialog.
 * Keep the original in DearBuild. Invalidate the choice synchronously on
 * refresh, dismissal or replacement, including a change back. */
export function savedPinSession(host: ReviewHost, memory: Pick<ProductMemorySession, "request" | "canRequest">) {
  const detached = new Set<string>();
  let active: AbortController | undefined;
  host.signal.addEventListener("abort", () => detached.clear(), { once: true });
  return {
    needsReattachment: (eventId: string, revision = 0) => detached.has(eventId + "/" + revision),
    cancel: () => active?.abort(),
    async prepare(original: Original, current: () => Original | null, onReattach: () => void, correction?: CurrentPin) {
      active?.abort();
      const chosen = reviewNoteDetail.safeParse(original);
      if (!chosen.success || !chosen.data) return;
      const key = chosen.data.eventId + "/" + (correction?.revision ?? 0);
      if (detached.has(key)) return;
      const { eventId, selection } = chosen.data;
      const exact = JSON.stringify(selection);
      const controller = active = new AbortController();
      const cancel = () => controller.abort();
      const signal = AbortSignal.any([controller.signal, host.signal]);
      const live = () => !signal.aborted && memory.canRequest() && current() === original &&
        original.eventId === eventId && JSON.stringify(savedLibraryReviewSelection(original.selection)) === exact;
      const attempt = await prepareReservedLibraryReview({
        ...host, signal, current: () => live() ? host.current() : null,
      }, {
        async read() {
          try {
            if (!live()) return;
            // Keep even obsolete requests under the page denial boundary.
            const value = await memory.request({ action: "read-review-note", eventId }, { disableOn404: true });
            const fresh = reviewNoteDetail.safeParse(value);
            if (!live() || !fresh.success || fresh.data?.eventId !== eventId ||
                JSON.stringify(fresh.data.selection) !== exact) return;
            if (correction && (!await correction.check() || !live())) return;
            if (!correction?.target) return fresh.data.selection;
            // Only a stable Library placement crosses the handoff. The
            // owner's correction never claims to recover a prior click.
            return savedLibraryReviewSelection({ kind:"element", placement:{
              key:correction.target, version:1, routeTemplate:"/studio/library", position:{x:0.5,y:0.5},
              viewportClass:selection.kind === "element" ? selection.placement.viewportClass : selection.viewportClass,
            }});
          } catch { /* Never forward request errors to the other document. */ }
          return undefined;
        },
        reattach() {
          if (!live() || detached.has(key)) return;
          detached.add(key);
          onReattach();
        },
        closed: cancel,
      });
      if (!attempt || attempt.signal.aborted || !live()) return cancel();
      let launched = false;
      attempt.signal.addEventListener("abort", () => { if (!launched) cancel(); }, { once: true });
      return Object.freeze({
        signal, cancel,
        async launch(click: MouseEvent) {
          if (launched || signal.aborted) return false;
          launched = true;
          const sent = await attempt.launch(click);
          if (!sent) cancel();
          return sent;
        },
      });
    },
  };
}
