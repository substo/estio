"use client";

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FormButton, useFormScopeClass } from "@/components/form";
import { resolveLibraryPin, type LibraryPinContext } from "@/lib/build/library-pin-resolution";
import { normalizeLibraryReviewSelection, type LibraryReviewSelection } from "@/lib/build/review-note";
import { browseFrame, type Point } from "./library-selection-geometry";

type Props = {
  selection: LibraryReviewSelection;
  access: AbortSignal;
  suspended: boolean;
  readContext: () => LibraryPinContext | null;
  application: HTMLElement;
  returnFocus: RefObject<HTMLElement | null>;
  onExit: () => void;
  /** Keep this result with the selection in the authorized caller until explicit reattachment. */
  onReattachRequired: () => void;
};

const messages = {
  checking: "Checking saved placement…",
  "out-of-view": "The saved Library control is out of view.",
  unverified: "The browser could not verify the saved control’s visibility.",
  page: "Saved for the whole Library page. Page content may have changed.",
  region: "Historical Library area. Reattach to mark a current area.",
  reattach: "Saved placement unavailable. Reattachment required.",
  visible: "Saved Library control marked.",
} as const;
type Display = keyof typeof messages;
const placementKey = "data-dearbuild-placement";
const placementVersion = "data-dearbuild-placement-version";
const savedView = "data-library-view";

function pointInView(button: HTMLButtonElement, rect: DOMRectReadOnly, point: Point,
  application: HTMLElement) {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const right = left + (viewport?.width ?? window.innerWidth);
  const bottom = top + (viewport?.height ?? window.innerHeight);
  if (point.x < left || point.x >= right || point.y < top || point.y >= bottom) return false;

  // A saved edge can fall exactly on the adjoining element. Test just inside
  // the button, while keeping the displayed point at the saved coordinates.
  const insetX = Math.min(1, rect.width / 2);
  const insetY = Math.min(1, rect.height / 2);
  const x = Math.max(rect.left + insetX, Math.min(point.x, rect.right - insetX));
  const y = Math.max(rect.top + insetY, Math.min(point.y, rect.bottom - insetY));
  // Inert excludes the button from hit testing. Restore it in this same call,
  // before any input can be dispatched.
  application.inert = false;
  try {
    const hit = document.elementFromPoint(x, y);
    return !!hit && button.contains(hit);
  } finally {
    application.inert = true;
  }
}

function positionMarker(marker: HTMLElement, button: HTMLButtonElement, point: Point) {
  if (marker.parentElement !== button) button.append(marker);
  let { x, y } = point;
  const containingBlock = marker.offsetParent;
  // A transformed ancestor can become the containing block for a fixed child.
  if (containingBlock instanceof HTMLElement && containingBlock.offsetWidth && containingBlock.offsetHeight) {
    const box = containingBlock.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    x = (x - box.left) * containingBlock.offsetWidth / box.width - containingBlock.clientLeft + containingBlock.scrollLeft;
    y = (y - box.top) * containingBlock.offsetHeight / box.height - containingBlock.clientTop + containingBlock.scrollTop;
  }
  const left = `${x - 7}px`;
  const top = `${y - 7}px`;
  if (marker.style.left !== left) marker.style.left = left;
  if (marker.style.top !== top) marker.style.top = top;
  return true;
}

function ReopenLayer({ selection, access, suspended, readContext, application, returnFocus, onExit,
  onReattachRequired }: Omit<Props, "selection"> & { selection: LibraryReviewSelection | undefined }) {
  const scope = useFormScopeClass();
  const dialog = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const originalRoot = useRef<HTMLElement | null>(null);
  const detached = useRef(false);
  const reportReattach = useRef(onReattachRequired);
  const [display, setDisplay] = useState<Display>("checking");

  useLayoutEffect(() => { reportReattach.current = onReattachRequired; }, [onReattachRequired]);
  useLayoutEffect(() => {
    const opener = returnFocus.current;
    const layer = dialog.current!;
    // Keep clicks outside the bar from moving focus or reaching other controls.
    const blockOutside = (event: Event) => {
      if (event.target instanceof Node && !layer.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    application.inert = true;
    document.addEventListener("pointerdown", blockOutside, true);
    document.addEventListener("click", blockOutside, true);
    close.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", blockOutside, true);
      document.removeEventListener("click", blockOutside, true);
      application.inert = false;
      (returnFocus.current ?? opener)?.focus({ preventScroll: true });
    };
  }, [application, returnFocus]);

  useLayoutEffect(() => {
    if (suspended || detached.current || access.aborted) return;
    const layer = dialog.current!;
    const marker = document.createElement("span");
    marker.setAttribute("aria-hidden", "true");
    marker.setAttribute("data-review-marker", "element");
    marker.className = "pointer-events-none fixed size-[14px] rounded-full border-2";
    marker.style.background = "var(--form-accent)";
    marker.style.borderColor = "var(--form-surface)";
    marker.style.outline = "2px solid var(--form-accent)";
    let animationFrame = 0;
    let stopped = false;
    let watchedButton: HTMLButtonElement | undefined;
    let watchedRoot: HTMLElement | undefined;
    let visible: boolean | undefined;
    const viewport = window.visualViewport;
    const resize = new ResizeObserver(schedule);
    // Geometric hit testing misses paint from pointer-events:none elements.
    // A marker inside the button does not occlude the button in this observer.
    const visibility = typeof IntersectionObserverEntry !== "undefined" &&
      "isVisible" in IntersectionObserverEntry.prototype ? new IntersectionObserver(entries => {
        const entry = entries.findLast(entry => entry.target === watchedButton);
        if (!entry || stopped) return;
        visible = Reflect.get(entry, "isVisible") === true;
        if (!visible) marker.remove();
        schedule();
      }, { trackVisibility: true, delay: 100 } as IntersectionObserverInit) : undefined;
    const mutations = new MutationObserver(records => {
      const outside = records.filter(record => !layer.contains(record.target) && record.target !== marker &&
        (record.type !== "childList" || [...record.addedNodes, ...record.removedNodes].some(node => node !== marker)));
      if (!outside.length) return;
      if (outside.some(({ target, attributeName, oldValue }) =>
        (target === originalRoot.current && attributeName === savedView && oldValue !== "sources") ||
        (target === watchedButton && (
          (attributeName === placementVersion && selection?.kind === "element" && oldValue !== String(selection.placement.version)) ||
          (attributeName === placementKey && selection?.kind === "element" && oldValue !== selection.placement.key) ||
          (attributeName === "type" && oldValue !== watchedButton.getAttribute("type"))
        )))) return detach();
      // Geometry alone cannot refresh paint evidence after an observed change.
      if (watchedButton && visibility && visible !== undefined) {
        marker.remove();
        visible = undefined;
        visibility.takeRecords();
        visibility.unobserve(watchedButton);
        visibility.observe(watchedButton);
      }
      // Check structural changes at delivery, before a later render can put a
      // lost key back. Batched replacement with the same declaration is valid.
      if (outside.some(({ type, attributeName }) => type === "childList" ||
          attributeName === savedView || attributeName === placementKey || attributeName === placementVersion ||
          attributeName === "type" || attributeName === "hidden" || attributeName === "aria-hidden")) {
        cancelAnimationFrame(animationFrame);
        measure();
      } else schedule();
    });
    const measuredEvents = ["load", "transitionrun", "transitionend", "transitioncancel",
      "animationstart", "animationend", "animationcancel"];
    const shifts = typeof PerformanceObserver !== "undefined" &&
      PerformanceObserver.supportedEntryTypes.includes("layout-shift") ? new PerformanceObserver(schedule) : undefined;

    function update(next: Display) {
      if (next !== "visible") marker.remove();
      setDisplay(next);
    }

    function detach() {
      if (stopped) return;
      detached.current = true;
      stop();
      update("reattach");
      reportReattach.current();
    }

    function measure() {
      animationFrame = 0;
      if (stopped || access.aborted) return;
      let context: LibraryPinContext | null;
      try { context = readContext(); } catch { return detach(); }
      if (stopped || access.aborted) return;
      if (!context?.root || context.view !== "sources" || context.root.getAttribute(savedView) !== "sources" ||
          (originalRoot.current && context.root !== originalRoot.current) || !browseFrame(application, context) ||
          !selection) return detach();
      originalRoot.current = context.root;
      if (!watchedRoot) {
        watchedRoot = context.root;
        resize.observe(watchedRoot);
      }
      if (selection.kind !== "element") return update(selection.kind);

      const pin = resolveLibraryPin(context, selection.placement, "attached");
      if (pin.status === "reattach") return detach();
      const { button, rect } = pin.target;
      if (button !== watchedButton) {
        if (watchedButton) {
          resize.unobserve(watchedButton);
          visibility?.unobserve(watchedButton);
        }
        visible = undefined;
        watchedButton = button;
        resize.observe(button);
        visibility?.observe(button);
      }
      if (!visibility) return update("unverified");
      if (visible === undefined) return update("checking");
      if (!visible || !pointInView(button, rect, pin.point, application) ||
          !positionMarker(marker, button, pin.point)) return update("out-of-view");
      update("visible");
    }

    function schedule() {
      if (!stopped && !animationFrame) animationFrame = requestAnimationFrame(measure);
    }

    function stop() {
      stopped = true;
      cancelAnimationFrame(animationFrame);
      resize.disconnect();
      visibility?.disconnect();
      mutations.disconnect();
      shifts?.disconnect();
      marker.remove();
      for (const event of measuredEvents) document.removeEventListener(event, schedule, true);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("popstate", schedule);
      viewport?.removeEventListener("scroll", schedule);
      viewport?.removeEventListener("resize", schedule);
      document.fonts.removeEventListener("loadingdone", schedule);
      access.removeEventListener("abort", abort);
    }

    function abort() {
      layer.hidden = true;
      stop();
    }

    resize.observe(application);
    resize.observe(bar.current!);
    mutations.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true,
      attributeFilter: ["class", "style", "hidden", "aria-hidden", "open", "type", savedView, placementKey, placementVersion],
    });
    shifts?.observe({ type: "layout-shift" });
    for (const event of measuredEvents) document.addEventListener(event, schedule, true);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("popstate", schedule);
    viewport?.addEventListener("scroll", schedule);
    viewport?.addEventListener("resize", schedule);
    document.fonts.addEventListener("loadingdone", schedule);
    access.addEventListener("abort", abort, { once: true });
    measure();
    return stop;
  }, [access, application, readContext, selection, suspended]);

  const text = suspended ? "Checking Review access…" : messages[display];
  return createPortal(<div className={scope}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Saved Library placement"
      className="fixed left-0 top-0 z-[60] size-0 select-none"
      onPointerDown={event => {
        if (!close.current?.contains(event.target as Node)) event.preventDefault();
        event.stopPropagation();
      }} onClick={event => event.stopPropagation()}
      onKeyUp={event => event.stopPropagation()} onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Tab") event.preventDefault();
        if (event.key === "Escape") {
          event.preventDefault();
          onExit();
        }
      }}>
      <div ref={bar} className="fm-reviewbar fixed bottom-3 left-1/2 w-max max-w-[94vw] -translate-x-1/2 shadow-[var(--form-shadow-floating)]">
        <p role="status" className="fm-reviewbar-count">{text}</p>
        <FormButton ref={close} size="sm" onClick={onExit}>Close</FormButton>
      </div>
    </div>
  </div>, document.body);
}

/** Mount once per authorized attempt with one saved selection. No host checks or writes run here. */
export function LibraryReviewReopen(props: Props) {
  const [original] = useState(() => ({
    access: props.access, application: props.application, selection: props.selection,
    validated: normalizeLibraryReviewSelection(props.selection),
    shellAvailable: !props.application.closest("[inert]"),
  }));
  const [closed, setClosed] = useState(false);
  const subscribe = useCallback((notify: () => void) => {
    original.access.addEventListener("abort", notify);
    return () => original.access.removeEventListener("abort", notify);
  }, [original]);
  const allowed = useSyncExternalStore(subscribe, () => !original.access.aborted, () => false);
  const replaced = props.access !== original.access || props.application !== original.application ||
    props.selection !== original.selection;
  if (replaced && !closed) setClosed(true);
  if (!allowed || replaced || closed || !original.shellAvailable) return null;
  return <ReopenLayer {...props} selection={original.validated} onExit={() => {
    setClosed(true);
    props.onExit();
  }} />;
}
