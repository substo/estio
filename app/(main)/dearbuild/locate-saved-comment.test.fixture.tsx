import { useState } from "react";
import { FormScope } from "@/components/form";
import { reviewNoteDetail } from "@/lib/build/review-history-api";
import { DearBuildAccess } from "./access-boundary";
import type { SavedPinCapability } from "./locate-saved-comment";
import { useProductMemory, type ProductMemorySession } from "./product-memory";
import { SavedComments } from "./saved-comments";

type Preparation = "ready" | "unavailable" | "expired" | "error";
type Launch = { trusted: boolean; active: boolean; enabled: boolean; dispatching: boolean; detail: number };
type FixtureControls = {
  state: () => { aborted: boolean; selected: boolean }[];
  resolve: (index: number, value: Preparation) => void;
  end: (index: number) => void;
  reattach: (index: number) => void;
  loseHost: () => void;
  launches: Launch[];
};

function fixture(memory: ProductMemorySession) {
  const host = new AbortController();
  const detached = new Set<string>();
  const preparations: { abort: () => void; aborted: () => boolean; selected: () => boolean;
    reattach: () => void; resolve: (value: Preparation) => void }[] = [];
  const launches: Launch[] = [];
  const capability: SavedPinCapability = {
    signal: host.signal,
    pins: {
      needsReattachment: id => detached.has(id),
      cancel: () => preparations.at(-1)?.abort(),
      async prepare(original, current, onReattach) {
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, host.signal]);
        const cancel = () => controller.abort();
        const result = await new Promise<Preparation>(resolve => preparations.push({
          abort: cancel, aborted: () => signal.aborted, selected: () => current() === original, resolve,
          reattach() {
            if (signal.aborted || current() !== original) return;
            detached.add(original.eventId);
            onReattach();
          },
        }));
        if (result === "unavailable") return;
        if (result === "expired") cancel();
        if (result === "error") throw new Error("Private preparation failure");
        return { signal, cancel, async launch(click) {
          launches.push({
            trusted: click instanceof MouseEvent && click.isTrusted,
            active: navigator.userActivation.isActive,
            enabled: click.target instanceof Element && !!click.target.closest("button:enabled"),
            dispatching: click.eventPhase !== 0,
            detail: click.detail,
          });
          try {
            const originalAgain = reviewNoteDetail.parse(await memory.request({
              action: "read-review-note", eventId: original.eventId,
            }, { disableOn404: true }));
            return !!originalAgain && originalAgain.eventId === original.eventId && !signal.aborted;
          } catch {
            cancel();
            return false;
          }
        } };
      },
    },
  };
  window.locateFixture = {
    state: () => preparations.map(item => ({ aborted: item.aborted(), selected: item.selected() })),
    resolve: (index: number, value: Preparation) => preparations[index].resolve(value),
    end: (index: number) => preparations[index].abort(),
    reattach: (index: number) => preparations[index].reattach(),
    loseHost: () => { detached.clear(); host.abort(); },
    launches,
  };
  return capability;
}

declare global {
  interface Window { locateFixture: FixtureControls }
}

function Owner() {
  const unexpected = (): never => { throw new Error("Unexpected action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  const [capability] = useState(() => fixture(memory));
  return <FormScope frame><SavedComments session={memory} savedPin={capability} /></FormScope>;
}

export function LocateSavedCommentFixture() {
  return <DearBuildAccess current="Workspace"><Owner /></DearBuildAccess>;
}
