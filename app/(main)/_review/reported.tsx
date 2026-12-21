"use client";

import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import {
  isPlacementTab, prepareReservedLibraryReview, receiveReportedLibraryReviewWithNotes,
  type LibraryReview, type ReviewHost,
} from "@/lib/build/review-handshake";
import type { Evidence } from "./library-document";
import { receiveReservedNotes, type Picker } from "./library-notes";
import { LocateHost } from "../dearbuild/locate-saved-comment";
import { savedPinSession } from "./saved-pin";
import { initialOwner } from "./library-owner";

type Attempt = NonNullable<Awaited<ReturnType<typeof prepareReservedLibraryReview>>>;

// The click must open the new tab synchronously. Preparation generates only
// local entropy. It never requests a reservation until the reviewer clicks.
export function ReportedLauncher({ host }: {host: ReviewHost}) {
  const connect = useContext(LocateHost);
  useEffect(() => connect?.(host, savedPinSession), [connect, host]);
  const [attempt, setAttempt] = useState<Attempt>();
  const [message, show] = useState("");
  const [cycle, restart] = useState(0);
  const started = useRef(false);
  useEffect(() => {
    let disposed = false;
    let prepared: Attempt | undefined;
    started.current = false;
    setAttempt(undefined);
    void prepareReservedLibraryReview(host).then(value => {
      if (disposed) return value?.cancel();
      if (!value || value.signal.aborted) return show("Review unavailable. Check your access and reload DearBuild.");
      prepared = value;
      value.signal.addEventListener("abort", () => {
        if (disposed || started.current) return;
        setAttempt(undefined);
        show("Review access changed. Reload DearBuild.");
      }, {once:true});
      setAttempt(value);
    });
    return () => { disposed = true; prepared?.cancel(); };
  }, [host,cycle]);
  return <div className="flex flex-wrap items-center gap-2">
    <FormButton size="sm" disabled={!attempt || attempt.signal.aborted || host.signal.aborted}
      onClick={event => {
        if (!attempt || started.current || !event.isTrusted || event.button !== 0 || event.defaultPrevented ||
            !host.current() || attempt.signal.aborted) return;
        started.current = true;
        const opening = attempt.launch(event.nativeEvent);
        setAttempt(undefined);
        show("Opening Library…");
        void opening.then(sent => {
          if (host.signal.aborted) return;
          show(sent ? "Check the Library tab. Keep both tabs open during review." :
            "Could not start Review. Check access and allow pop-ups.");
          restart(n => n + 1);
        });
      }}>Review Library</FormButton>
    <span role="status" className="fm-meta">{message}</span>
  </div>;
}

// The render ID is a public selector from the authorized form response.
// Only the server can admit a save. These local checks can only stop one.
function pin(original: Document, id: string, lifetime: AbortSignal): Evidence | null {
  const body = original.body;
  const markers = original.querySelectorAll<HTMLElement>("[data-render]");
  const marker = markers[0];
  if (!body || markers.length !== 1 || !marker || !body.contains(marker) || !/^[a-f0-9]{32}$/.test(id) || lifetime.aborted) return null;
  const revoked = new AbortController();
  const observer = new MutationObserver(() => revoked.abort());
  observer.observe(marker, {attributes:true, attributeFilter:["data-render"]});
  lifetime.addEventListener("abort", () => observer.disconnect(), {once:true});
  const isCurrent = () => original === document && original.body === body && body.contains(marker) &&
    marker.dataset.render === id && original.querySelectorAll("[data-render]").length === 1 &&
    original.visibilityState === "visible" && !lifetime.aborted && !revoked.signal.aborted;
  return {revoked:revoked.signal, isCurrent, check:async signal => !signal.aborted && isCurrent()};
}

// Mount only inside the original, private saved-sources response. A prop
// change or unmount revokes the first attempt. Never fall back to a plain tab.
export function ReportedLibrary({host, renderId}: {host: ReviewHost; renderId: string}) {
  const status = useRef<HTMLDivElement>(null);
  const attempted = useRef(false);
  const review = useRef<LibraryReview | undefined>(undefined);
  const [placement, setPlacement] = useState<ReactNode>(null);
  const [picker, setPicker] = useState<Picker>();
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, host.signal]);
    const stop = () => {
      review.current = undefined;
      if (!controller.signal.aborted) {
        setStopped(true);
        setPlacement(null);
        setPicker(undefined);
        controller.abort();
      }
    };
    active.addEventListener("abort", stop, {once:true});
    const owner = initialOwner();
    const timer = window.setTimeout(stop, 15000);
    // Let Strict Mode finish its initial effect replay before claiming a tab.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      if (attempted.current || active.aborted || !owner || !status.current || !host.current()) return stop();
      attempted.current = true;
      if (isPlacementTab(owner)) {
        const element = status.current;
        void import("./library-saved-pin").then(async ({ receiveSavedPin }) => {
          if (active.aborted || !isPlacementTab(owner) || status.current !== element) return stop();
          await receiveSavedPin({ ...host, signal: active }, owner, renderId, element, pin, view => {
            if (active.aborted || !view) return stop();
            clearTimeout(timer);
            setPlacement(view);
          });
        }).catch(stop);
        return;
      }
      void receiveReservedNotes(receiveReportedLibraryReviewWithNotes, renderId, pin, {...host, signal:active},
        owner, status.current, (session, signal) => {
          if (active.aborted || signal.aborted) return stop();
          review.current = session;
          signal.addEventListener("abort", stop, {once:true});
        }, next => {
          if (!active.aborted && review.current) {
            clearTimeout(timer);
            setPicker(next);
          }
        }).then(() => { if (!review.current) stop(); }, stop);
    });
    return () => { clearTimeout(timer); controller.abort(); };
  }, [host,renderId]);
  return <div role="status" tabIndex={-1} ref={status} className="fm-meta">
    {stopped ? "Review stopped. Check Saved comments in DearBuild for any submitted comment." :
      placement ?? (picker ? <picker.Selection application={picker.application} transport={picker.transport}
        returnFocus={status} onSaved={() => { /* The editor owns the receipt. */ }}
        onExit={() => void review.current?.end()} /> : "Checking Review access…")}
  </div>;
}
