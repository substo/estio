"use client";

import { createContext, useCallback, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { FormButton } from "@/components/form";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";
import type { ReviewHost } from "@/lib/build/review-handshake";
import type { useBuildRequests } from "./access-boundary";
import type { CurrentPin, savedPinSession } from "../_review/saved-pin";

/** Inject the live owner session and its document signal. Keep the session outside the dialog. */
export type SavedPinCapability = {
  pins: ReturnType<typeof savedPinSession>;
  signal: AbortSignal;
};

type Connect = (host: ReviewHost, create: typeof savedPinSession) => () => void;
export const LocateHost = createContext<Connect | null>(null);

// The server-selected launcher is the only publisher. Keep this connection
// outside the dialog so a reattachment warning survives closing and reopening.
export function usePilotPins({ productMemory, isDenied }: Pick<ReturnType<typeof useBuildRequests>, "productMemory" | "isDenied">) {
  const [capability, set] = useState<SavedPinCapability>();
  const connect = useCallback<Connect>((host, create) => {
    const { signal } = host;
    if (signal.aborted || isDenied()) return () => {};
    const pins = create(host, { request: productMemory, canRequest: () => !isDenied() && !signal.aborted });
    const current = { pins, signal };
    function clear() {
      signal.removeEventListener("abort", clear);
      pins.cancel();
      set(previous => previous === current ? undefined : previous);
    }
    signal.addEventListener("abort", clear, { once: true });
    set(current);
    return clear;
  }, [productMemory, isDenied]);
  return { capability, connect };
}

type Original = NonNullable<ReviewNoteDetail>;
const messages = {
  preparing: "Preparing to locate this comment…",
  ready: "Open Studio Library in a new tab to check the saved target.",
  launching: "Connecting to Studio Library…",
  sent: "Sent the saved selection to Studio Library. Check that tab for the result.",
  ended: "The Locate attempt ended after sending the selection. Prepare a new attempt to check it again.",
  failed: "DearBuild couldn’t confirm the transfer. Prepare a new attempt to try again.",
  prepareFailed: "DearBuild couldn’t prepare Locate in Library. Prepare a new attempt to try again.",
  unavailable: "Locate in Library is unavailable for this comment right now.",
  reattach: "The saved control needs reattachment. This comment’s original placement is still recorded here.",
} as const;
type State = { status: Exclude<keyof typeof messages, "ready"> } |
  { status: "ready"; signal: AbortSignal; launch: (click: MouseEvent) => Promise<void> };

export function LocateSavedComment({ capability: { pins, signal }, original, canRequest, cancelRef, correction }: {
  correction?: CurrentPin;
  capability: SavedPinCapability;
  original: Original;
  canRequest: () => boolean;
  cancelRef: RefObject<(() => void) | null>;
}) {
  const [state, setState] = useState<State>({ status: "preparing" });
  const [revision, newAttempt] = useState(0);
  const dispose = useRef<(() => void) | null>(null);
  const allowed = useRef(canRequest);
  const action = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const description = useId();
  useLayoutEffect(() => { allowed.current = canRequest; }, [canRequest]);
  useImperativeHandle(cancelRef, () => () => dispose.current?.(), []);

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const stop = () => {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      pins.cancel();
    };
    const current = () => !lifetime.signal.aborted && !signal.aborted && allowed.current() ? original : null;
    function show(next: State) {
      if (action.current === document.activeElement || retry.current === document.activeElement) {
        status.current?.focus({ preventScroll: true });
      }
      setState(next);
    }

    if (!current()) {
      show({ status: "unavailable" });
      return;
    }
    dispose.current = stop;
    signal.addEventListener("abort", () => {
      stop();
      show({ status: "unavailable" });
    }, { signal: lifetime.signal });
    if (pins.needsReattachment(original.eventId, correction?.revision)) show({ status: "reattach" });
    else {
      show({ status: "preparing" });
      void prepare();
    }

    async function prepare() {
      let reattach = false;
      try {
        const attempt = await pins.prepare(original, current, () => {
          if (!current()) return;
          reattach = true;
          show({ status: "reattach" });
        }, correction);
        if (!current() || reattach) return;
        if (!attempt || attempt.signal.aborted) {
          show({ status: "unavailable" });
          return;
        }

        let used = false;
        let sent = false;
        attempt.signal.addEventListener("abort", () => {
          if (current() && !reattach) show({ status: sent ? "ended" : used ? "failed" : "unavailable" });
        }, { signal: lifetime.signal });
        show({ status: "ready", signal: attempt.signal, async launch(click) {
          if (used || reattach || !current() || attempt.signal.aborted) return;
          used = true;
          try {
            // The transport needs the trusted click while the native button is still enabled.
            const result = attempt.launch(click);
            if (!reattach && !attempt.signal.aborted) show({ status: "launching" });
            sent = await result;
          } catch {
            // Keep transport errors inside DearBuild.
          }
          if (!current() || reattach || attempt.signal.aborted) return;
          show({ status: sent ? "sent" : "failed" });
          if (!sent) attempt.cancel();
        } });
      } catch {
        if (current() && !reattach) show({ status: "prepareFailed" });
      }
    }
    return () => {
      dispose.current = null;
      stop();
    };
  }, [original, pins, revision, signal, correction]);

  const phase = signal.aborted ? "unavailable" : state.status;
  const canPrepare = !signal.aborted &&
    (phase === "unavailable" || phase === "prepareFailed" || phase === "failed" || phase === "sent" || phase === "ended");
  return <section aria-label="Locate saved comment" className="space-y-2 text-sm">
    <div ref={status} role="group" tabIndex={-1} aria-labelledby={description}>
      <p id={description} role="status">{messages[phase]}</p>
      {!correction?.target && original.selection.kind === "page" && <p className="fm-meta">This comment covers the whole Library page.</p>}
      {!correction?.target && original.selection.kind === "region" && <p className="fm-meta">This comment covers a past area of the Library page. Its current position is unknown.</p>}
    </div>
    <div className="flex flex-wrap gap-2">
      <FormButton ref={action} size="sm" aria-describedby={description}
        disabled={phase !== "ready" || state.status !== "ready" || state.signal.aborted}
        onClick={event => { if (state.status === "ready") void state.launch(event.nativeEvent); }}>
        Locate in Library
      </FormButton>
      {canPrepare && <FormButton ref={retry} size="sm" onClick={() => {
        dispose.current?.();
        newAttempt(value => value + 1);
      }}>Prepare a new attempt</FormButton>}
    </div>
  </section>;
}
