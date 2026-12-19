import { StrictMode, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../components/form";
import { LibraryReviewSelection } from "../../components/dearbuild/library-review-selection";
import { createLibraryReviewTransport } from "../../components/dearbuild/library-review-transport";
import type { BindLibraryReviewSave, LibraryReview } from "../../lib/build/review-handshake";
import type { PreparedLibraryReviewNote } from "../../lib/build/review-note";
import { mountLibrary } from "./library-fixture";
import type {} from "./review-note-transport.test.fixture";

export function mountSelection(review: LibraryReview, access: AbortSignal, bindSave: BindLibraryReviewSave,
  focus: RefObject<HTMLButtonElement | null>) {
  window.libraryPinNavigation = [];
  const library = mountLibrary(document.getElementById("library")!);
  const state = window.delivery;
  const root = createRoot(document.querySelector("aside")!);
  let current = true;
  let hold: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;
  const readers: (() => boolean)[] = [];
  let sameNote = true;
  const transport = createLibraryReviewTransport({
    review, access, readContext: library.context,
    isDocumentCurrent: () => current,
    checkDocument: async () => {
      state.documentChecks++;
      return hold ? hold.promise : current;
    },
    bindSave(capture, read) {
      readers.push(() => read() === capture);
      const send = bindSave(capture, read);
      let original: PreparedLibraryReviewNote | undefined;
      return (note, signal) => {
        original ??= note;
        sameNote &&= Object.isFrozen(note) && note === original;
        state.attempts++;
        return send(note, signal);
      };
    },
  });
  const fixture = {
    ...library,
    hold: () => { hold = Promise.withResolvers<boolean>(); },
    release: (ok: boolean) => { hold!.resolve(ok); hold = undefined; },
    status: () => ({ sameNote, bindings: readers.map(read => read()), paused: transport.suspended(),
      closed: transport.access.aborted, actions: library.actions, navigation: window.libraryPinNavigation }),
  };
  window.picker = fixture;
  state.withdraw = () => { current = false; };
  state.unmount = () => root.unmount();
  root.render(<StrictMode><FormScope theme="light" reduceMotion>
    <LibraryReviewSelection application={document.getElementById("application")!}
      transport={transport} returnFocus={focus} onSaved={receipt => state.saved.push(receipt)}
      onExit={() => void review.end()} />
  </FormScope></StrictMode>);
  return transport.suspensionChanged;
}

declare global {
  interface Window {
    picker: Pick<ReturnType<typeof mountLibrary>, "render"> & {
      hold(): void;
      release(ok: boolean): void;
      status(): {
        sameNote: boolean; bindings: boolean[]; paused: boolean; closed: boolean;
        actions: ReturnType<typeof mountLibrary>["actions"]; navigation: string[];
      };
    };
  }
}
