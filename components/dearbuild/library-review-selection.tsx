"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { FormButton, useFormScopeClass } from "@/components/form";
import { listLibraryPinTargets, type LibraryPinContext } from "@/lib/build/library-pin-resolution";
import type { LibraryReviewSelection as Selection } from "@/lib/build/review-note";
import type { LibraryReviewTransport } from "./library-review-transport";
import { LibraryReviewEditor } from "./library-review-editor";
import {
  browseFrame, contains, pagePlacement, pinBox, regionBox, regionSelection, visibleChoices,
  type Box, type Choice, type Point,
} from "./library-selection-geometry";

type Editor = ComponentProps<typeof LibraryReviewEditor>;
type Common = Pick<Editor, "onSaved" | "onExit" | "returnFocus" | "selectionSource"> & {
  /** Stable shell containing the entire application, including the live Library root. */
  application: HTMLElement;
};
type Props = Common & (
  | { transport: LibraryReviewTransport; selectionSource?: never }
  | Pick<Editor, "access" | "save"> & { readContext: () => LibraryPinContext; suspended: boolean }
);
type PickerProps = Common & (
  | { transport: LibraryReviewTransport; save?: never }
  | { save: Editor["save"]; transport?: never }
) & {
  access: AbortSignal;
  readContext: () => LibraryPinContext | null;
  suspended: boolean;
};
type Capture = { selection: Selection; view: string; frame: Box };
type Layout = { frame?: Box; choices: Choice[]; marker?: Box };
const outline = "2px solid var(--form-accent)";

function sameBox(a: Box, b: Box) {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

function Area({ frame, choose }: { frame: Box; choose: (a: Point, b: Point) => void }) {
  const pointer = useRef<number | null>(null);
  const [start, setStart] = useState<Point>();
  const [cursor, setCursor] = useState(() => ({
    x: (Math.max(0, frame.left) + Math.min(innerWidth, frame.left + frame.width)) / 2,
    y: (Math.max(0, frame.top) + Math.min(innerHeight, frame.top + frame.height)) / 2,
  }));
  const region = start && regionSelection(frame, start, cursor);
  const position = (event: { clientX: number; clientY: number }) => ({ x: event.clientX, y: event.clientY });
  const reset = () => { pointer.current = null; setStart(undefined); };
  function move(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 8;
    const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
    const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
    if (dx || dy) {
      event.preventDefault();
      setCursor({
        x: Math.max(frame.left, 0, Math.min(cursor.x + dx, frame.left + frame.width, innerWidth - 1)),
        y: Math.max(frame.top, 0, Math.min(cursor.y + dy, frame.top + frame.height, innerHeight - 1)),
      });
    }
  }
  return <button type="button" aria-label="Select area corners" aria-describedby="library-area-position" autoFocus
    className="fixed cursor-crosshair touch-none focus-visible:outline-[var(--form-focus)]"
    style={{ ...frame, border: "2px dashed var(--form-accent)" }}
    onKeyDown={move} onClick={event => {
      if (event.detail !== 0 || pointer.current !== null) return;
      if (!start) setStart(cursor);
      else if (region) choose(start, cursor);
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || !contains(frame, position(event))) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      setStart(position(event));
      setCursor(position(event));
    }}
    onPointerMove={event => { if (pointer.current === event.pointerId) setCursor(position(event)); }}
    onPointerCancel={reset} onLostPointerCapture={reset}
    onPointerUp={event => {
      if (pointer.current !== event.pointerId) return;
      if (start) choose(start, position(event));
      reset();
    }}>
    <span id="library-area-position" aria-live="polite" className="fm-sr">
      {start ? "Second" : "First"} corner. {Math.round(100 * (cursor.x - frame.left) / frame.width)}% across,
      {" "}{Math.round(100 * (cursor.y - frame.top) / frame.height)}% down.
    </span>
    <span className="fixed rounded-full bg-form-accent" style={{ left: cursor.x - 5, top: cursor.y - 5, width: 10, height: 10 }} />
    {region && <span className="fixed" style={{ ...regionBox(frame, region), outline, background: "var(--form-scrim)" }} />}
  </button>;
}

function Picker({ application, readContext, access, suspended, save, transport, returnFocus, onSaved, onExit, selectionSource }: PickerProps) {
  const scope = useFormScopeClass();
  const shield = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Editor["initialDraft"]>();
  const [capture, setCapture] = useState<Capture>();
  const [detached, setDetached] = useState(false);
  const [area, setArea] = useState(false);
  const [layout, setLayout] = useState<Layout>({ choices: [] });
  const observer = useRef<MutationObserver | null>(null);
  const [areaRevision, setAreaRevision] = useState(0);
  const invalid = useRef(false);
  const pendingChange = useRef(false);
  const focusChoice = useRef(true);
  const cancel = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const inert = application.inert;
    const live = application.getAttribute("aria-live");
    // Mute the inert shell. Radix leaves live regions alone, so the editor's
    // own modal does not make the resolver mistake the shell for a hidden view.
    application.setAttribute("aria-live", "off");
    application.inert = true;
    return () => {
      application.inert = inert;
      if (live === null) application.removeAttribute("aria-live");
      else application.setAttribute("aria-live", live);
      queueMicrotask(() => returnFocus.current?.focus({ preventScroll: true }));
    };
  }, [application, returnFocus]);

  function measure(changed = false): Layout {
    if (access.aborted || !application.inert || !shield.current) return { choices: [] };
    const context = readContext();
    if (!context) return { choices: [] };
    const frame = browseFrame(application, context);
    if (!frame) return { choices: [] };
    if (!capture) return { frame, choices: suspended || area ? [] : visibleChoices(application, context, shield.current) };
    const stable = capture.view === context.view && (capture.selection.kind !== "region" ||
      (!changed && sameBox(frame, capture.frame)));
    const marker = !invalid.current && stable ? pinBox(context, capture.selection, frame) : undefined;
    return { frame, marker, choices: [] };
  }

  function refresh(changed = false) {
    const next = measure(changed);
    if (capture && !next.marker) {
      invalid.current = true;
      setDetached(true);
    }
    if (area && changed) setAreaRevision(n => n + 1);
    setLayout(next);
    return !!next.marker;
  }

  // Also check synchronously before preparing a request and accepting its receipt.
  const current = useRef<(expected: Capture) => boolean>(() => false);
  const binding = useRef<{ capture: Capture; save: Editor["save"] } | null>(null);
  const paused = () => suspended || !!transport?.suspended();
  const canAct = () => !access.aborted && !paused() && (!transport || !!transport.readContext());
  useLayoutEffect(() => {
    const update = () => refresh();
    const invalidate = () => refresh(true);
    const resize = new ResizeObserver(update);
    function watchSizes() {
      resize.disconnect();
      resize.observe(application);
      const context = readContext();
      if (!context) return;
      if (context.root) resize.observe(context.root);
      for (const { button } of listLibraryPinTargets(context)) resize.observe(button);
    }
    const mutations = new MutationObserver(changes => {
      if (!changes.some(change => change.target !== application || change.attributeName !== "inert")) return;
      watchSizes();
      invalidate();
    });
    observer.current = mutations;
    mutations.observe(application, { childList: true, subtree: true, attributes: true, characterData: true });
    watchSizes();
    application.addEventListener("load", invalidate, true);
    application.addEventListener("transitionend", invalidate, true);
    document.fonts.addEventListener("loadingdone", invalidate);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", invalidate);
    window.addEventListener("popstate", invalidate);
    current.current = expected => expected === capture && !paused() && !access.aborted && !invalid.current &&
      refresh(mutations.takeRecords().length > 0);
    refresh(pendingChange.current);
    pendingChange.current = false;
    // Bind only after commit. Never let a retained reader adopt a replacement target.
    if (transport && capture && binding.current?.capture !== capture && current.current(capture)) {
      try {
        const bound = transport.bindSave(capture, () => current.current(capture) ? capture : null);
        binding.current = { capture, save: bound };
      } catch {
        if (!paused()) {
          invalid.current = true;
          setDetached(true);
        }
      }
    }
    return () => {
      current.current = () => false;
      pendingChange.current = mutations.takeRecords().length > 0;
      application.removeEventListener("load", invalidate, true);
      application.removeEventListener("transitionend", invalidate, true);
      document.fonts.removeEventListener("loadingdone", invalidate);
      mutations.disconnect();
      resize.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", invalidate);
      window.removeEventListener("popstate", invalidate);
    };
  }, [application, readContext, capture, area, suspended, access, transport]);

  useLayoutEffect(() => {
    if (capture || suspended || area) focusChoice.current = true;
    if (capture) return;
    const panel = shield.current!;
    if ((focusChoice.current && layout.choices.length) || !panel.contains(document.activeElement) || document.activeElement === panel) {
      const target = focusChoice.current ? panel.querySelector<HTMLElement>("button:enabled") : cancel.current;
      if (layout.choices.length) focusChoice.current = false;
      (target ?? panel).focus({ preventScroll: true });
    }
  }, [capture, layout, suspended, area]);

  function choose(selection: Selection, expected?: Box) {
    if (paused() || access.aborted || capture || !application.inert) return;
    const context = readContext();
    if (!context) return;
    const frame = browseFrame(application, context);
    if (!frame || (expected && (!sameBox(expected, frame) || observer.current?.takeRecords().length))) {
      refresh(true);
      return;
    }
    if (!pinBox(context, selection, frame)) return;
    invalid.current = false;
    setDetached(false);
    setArea(false);
    setCapture({ selection, frame, view: context.view });
  }

  function keyboard(event: KeyboardEvent) {
    event.stopPropagation();
    if (capture) return; // Radix owns Escape and focus containment in the editor.
    if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
    if (event.key !== "Tab") return;
    const buttons = Array.from(shield.current!.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = buttons.findIndex(button => document.activeElement === button);
    event.preventDefault();
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus({ preventScroll: true });
  }

  const { choices, marker, frame } = layout;
  return createPortal(<div className={scope} onKeyDown={keyboard} onKeyUp={e => e.stopPropagation()}>
    {capture ? <>
      <div ref={shield} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[51]">
        {!suspended && !detached && marker && <span data-review-marker={capture.selection.kind} className="fixed"
          style={{ ...marker, outline, ...(capture.selection.kind === "element"
            ? { background: "var(--form-accent)", border: "2px solid var(--form-surface)", borderRadius: "50%" }
            : { outlineOffset: -2 }) }} />}
      </div>
      <LibraryReviewEditor access={access} suspended={suspended} capture={detached ? null : capture}
        selectionSource={selectionSource} initialDraft={draft} returnFocus={returnFocus} canAct={canAct}
        isCurrent={() => current.current(capture)}
        save={save ?? (async (note, signal, click) => {
          const bound = binding.current;
          if (bound?.capture === capture && current.current(capture)) return bound.save(note, signal, click);
        })} onSaved={receipt => { setDraft(undefined); onSaved(receipt); }} onExit={onExit}
        onReattach={text => {
          current.current = () => false;
          binding.current = null;
          setDraft(text);
          setCapture(undefined);
        }} />
    </> : <div ref={shield} role="dialog" aria-modal="true" aria-label="Review Library" tabIndex={-1}
      className="fixed inset-0 z-[60] overflow-hidden select-none">
      {choices.map(({ key, version, label, ...rect }) => <button key={key} type="button" aria-label={label}
        className="fixed cursor-crosshair rounded-full hover:bg-[var(--form-scrim)] focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-[var(--form-accent)]"
        style={{ ...rect, border: "2px dashed var(--form-accent)" }}
        onClick={event => {
          const point = event.detail ? { x: event.clientX, y: event.clientY } : undefined;
          if (paused() || access.aborted) return;
          const context = readContext();
          if (!context) return;
          const live = visibleChoices(application, context, shield.current!, point).find(item => item.key === key);
          if (!live || !sameBox(live, rect)) return refresh();
          const position = point ? { x: (point.x - rect.left) / rect.width, y: (point.y - rect.top) / rect.height }
            : { x: 0.5, y: 0.5 };
          choose({ kind: "element", placement: { ...pagePlacement(), key, version, position } });
        }} />)}
      {!suspended && area && frame && <Area key={JSON.stringify([frame, areaRevision])} frame={frame} choose={(a, b) => {
        const selection = regionSelection(frame, a, b);
        if (selection) choose(selection, frame);
      }} />}
      <div className="fm-reviewbar fixed bottom-3 left-1/2 w-max max-w-[94vw] -translate-x-1/2 shadow-[var(--form-shadow-floating)]">
        <p role="status" className="fm-reviewbar-count">
          {suspended ? "Checking review access…" : !frame ? "Library unavailable." :
            area ? "Drag an area or use the arrow keys and press Enter at each corner." :
            choices.length ? "Select a highlighted control." : "No controls in view."}
        </p>
        <div className="flex flex-wrap gap-2">
          {!suspended && frame && <>
            {!area && <FormButton size="sm" variant="surface" onClick={() => choose({ kind: "page", ...pagePlacement() })}>Whole page</FormButton>}
            <FormButton size="sm" variant="surface" onClick={() => { if (canAct()) setArea(!area); }}>{area ? "Back" : "Select area"}</FormButton>
          </>}
          <FormButton ref={cancel} size="sm" onClick={onExit}>Cancel review</FormButton>
        </div>
      </div>
    </div>}
  </div>, document.body);
}

const noSubscription = () => () => {};
const alwaysPaused = () => true;

/** Mount once for an authorized attempt. A new access signal requires a fresh mount. */
export function LibraryReviewSelection(props: Props) {
  const transport = "transport" in props ? props.transport : undefined;
  const signal = "transport" in props ? props.transport.access : props.access;
  const [original] = useState({ transport, access: signal, application: props.application });
  const { access } = original;
  const suspended = useSyncExternalStore(
    transport?.subscribe ?? noSubscription, transport?.suspended ?? alwaysPaused, alwaysPaused,
  );
  const [closed, setClosed] = useState(false);
  const allowed = useSyncExternalStore(
    notify => {
      access.addEventListener("abort", notify);
      return () => access.removeEventListener("abort", notify);
    },
    () => !access.aborted, () => false,
  );
  const replaced = signal !== access || transport !== original.transport || props.application !== original.application;
  if (!closed && replaced) setClosed(true);
  if (!allowed || replaced || closed) return null;
  const onExit = () => { setClosed(true); props.onExit(); };
  if ("transport" in props) return <Picker application={props.application} transport={props.transport}
    access={access} suspended={suspended} readContext={props.transport.readContext}
    selectionSource={props.transport.bindSave.selectionSource} returnFocus={props.returnFocus} onSaved={props.onSaved} onExit={onExit} />;
  return <Picker {...props} onExit={onExit} />;
}
