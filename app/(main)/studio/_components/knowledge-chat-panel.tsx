"use client";

import type { ProjectSourcePolicy } from "@/lib/studio/knowledge-agent/project-policy";
import { createContext, useCallback, useContext, useId, useImperativeHandle, type Ref, type CSSProperties, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MessageSquare, PanelRightClose, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

import { ASK_AI } from "@/lib/branding/ask-ai";

export type KnowledgeProjectSelection = { deviceId: string; policy: ProjectSourcePolicy };
export type KnowledgePanelMessage = { id: number; text: string; project?: KnowledgeProjectSelection };

export type KnowledgePanelFocus = { topicId: string; section?: string; excerpt?: string; label: string };
const desktopQuery = "(min-width: 1024px)";
const minWidth = 306;
const maxWidth = 600;
const clampWidth = (width: number, limit = maxWidth) => Math.max(minWidth, Math.min(limit, Math.round(width)));
const PanelContext = createContext<{
  open: boolean;
  /** A source-owned mode can take over the dock without unmounting the regular chat. */
  modeHost: HTMLDivElement | null;
  modeActive: boolean;
  setModeActive: (next: boolean) => void;
  show: (origin?: HTMLElement) => void;
  knowledgeFocus: KnowledgePanelFocus | null;
  setKnowledgeFocus: (value: KnowledgePanelFocus | null) => void;
  reveal: (action: () => void) => void;
  /** Host a conversation about one pending update in the panel instead of the general chat. Pass null to return to the chat. */
  discuss: (node: ReactNode | null, from?: HTMLElement) => void;
  /** Open the chat and send this message to the agent, as if the owner had typed it. */
  send: (text: string, from?: HTMLElement, project?: KnowledgeProjectSelection) => void;
  outbox: KnowledgePanelMessage | null;
} | null>(null);

export const useOptionalKnowledgeChatPanel = () => useContext(PanelContext);

export function useKnowledgeChatPanel() {
  const panel = useOptionalKnowledgeChatPanel();
  if (!panel) throw new Error("KnowledgeChatPanel is missing");
  return panel;
}

export type AssistantPanelHandle = { show: (origin?: HTMLElement) => void; close: () => void; reveal: (action: () => void) => void };
export function KnowledgeChatPanel({ control, active = true, contextKey, description, initialFocus, initiallyOpen = false, openOnDesktop = false, toolbar, subjectActions, children, chat }: {
  control?: Ref<AssistantPanelHandle>; active?: boolean;
  contextKey: string; description: string; initialFocus?: KnowledgePanelFocus; initiallyOpen?: boolean; openOnDesktop?: boolean;
  toolbar?: ReactNode; subjectActions?: ReactNode; children: ReactNode; chat: ReactNode;
}) {
  const id = useId();
  const focusKey = initialFocus?.topicId ?? null;
  const [picked, setPicked] = useState<{ key: string | null; value: KnowledgePanelFocus | null }>();
  const knowledgeFocus = picked?.key === focusKey ? picked.value : initialFocus ?? null;
  const setKnowledgeFocus = useCallback((value: KnowledgePanelFocus | null) => setPicked({ key: focusKey, value }), [focusKey]);
  const preference = `studio:knowledge-panel:${contextKey}`;
  const [desktop, setDesktop] = useState<boolean | null>(null);
  const [expanded, setOpen] = useState(initiallyOpen);
  const open = active && expanded;
  const layout = useRef<HTMLDivElement>(null);
  const [preferredWidth, setPreferredWidth] = useState(376);
  const [widthLimit, setWidthLimit] = useState(maxWidth);
  const [modeHost, setModeHost] = useState<HTMLDivElement | null>(null);
  const [modeActive, setModeActive] = useState(false);
  const [modeWidth, setModeWidth] = useState<number>();
  const panelWidth = Math.min(modeActive ? modeWidth ?? widthLimit : preferredWidth, widthLimit);
  // Keep the keyboard limits and the saved preference independent of a narrower workspace.
  useLayoutEffect(() => {
    const node = layout.current;
    if (!node) return;
    const measure = () => setWidthLimit(modeActive
      ? Math.max(minWidth, Math.floor((node.clientWidth - 16) / 2))
      : clampWidth(Math.floor(node.clientWidth * 0.48)));
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(node);
    return () => observer.disconnect();
  }, [modeActive]);
  useLayoutEffect(() => {
    try {
      const width = Number(localStorage.getItem("studio:assistant-width"));
      if (width > 0) setPreferredWidth(clampWidth(width));
    } catch { /* Optional display preference. */ }
  }, []);
  const resizePanel = (width: number, save: boolean) => {
    const next = clampWidth(width, widthLimit);
    // A wider working mode must never change the normal chat width across the app.
    if (modeActive) { setModeWidth(next); return; }
    setPreferredWidth(next);
    if (save) try { localStorage.setItem("studio:assistant-width", String(next)); } catch { /* Optional preference. */ }
  };
  const [openedOnce, setOpenedOnce] = useState(initiallyOpen);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const desktopSlot = useRef<HTMLDivElement>(null);
  const mobileSlot = useRef<HTMLDivElement>(null);
  const [discussion, setDiscussion] = useState<ReactNode | null>(null);
  const [outbox, setOutbox] = useState<KnowledgePanelMessage | null>(null);
  const focusOnOpen = useRef(false);
  const mobileTitle = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const media = window.matchMedia(desktopQuery);
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(preference); } catch { /* Optional preference */ }
    const next = initiallyOpen || (saved === null ? openOnDesktop && media.matches : saved === "open");
    setOpen(next);
    if (next) setOpenedOnce(true);
  }, [initiallyOpen, openOnDesktop, preference]);

  useLayoutEffect(() => {
    const media = window.matchMedia(desktopQuery);
    const resize = () => {
      if (element.contains(document.activeElement)) focusOnOpen.current = true;
      setDesktop(media.matches);
    };
    const element = document.createElement("div");
    element.className = "flex min-h-0 min-w-0 flex-1 flex-col";
    setHost(element);
    resize();
    media.addEventListener("change", resize);
    return () => { media.removeEventListener("change", resize); element.remove(); };
  }, []);

  const setMobileSlot = useCallback((slot: HTMLDivElement | null) => {
    mobileSlot.current = slot;
    if (slot && host) slot.append(host);
  }, [host]);

  useLayoutEffect(() => {
    if (!host) return;
    if (!open) {
      host.querySelectorAll<HTMLDetailsElement>("[data-assistant-options][open]").forEach(menu => { menu.open = false; });
    }
    if (desktop) {
      if (host.parentElement !== desktopSlot.current) desktopSlot.current?.append(host);
      if (open && focusOnOpen.current) {
        (visibleComposer(host) ?? desktopSlot.current?.parentElement)?.focus();
        focusOnOpen.current = false;
      }
    } else if (mobileSlot.current) {
      if (host.parentElement !== mobileSlot.current) mobileSlot.current.append(host);
    } else host.remove();
  }, [desktop, host, open]);

  const restoredDesktop = useRef(false);
  useLayoutEffect(() => { restoredDesktop.current = Boolean(desktop && open); }, [desktop, open]);

  const remember = useCallback((next: boolean) => {
    setOpen(next);
    if (next) setOpenedOnce(true);
    try { sessionStorage.setItem(preference, next ? "open" : "closed"); } catch { /* Optional preference */ }
  }, [preference]);

  const returnFocus = useCallback(() => {
    (origin.current?.getClientRects().length ? origin.current : opener.current)?.focus({ preventScroll: true });
    origin.current = null;
  }, []);

  const close = useCallback(() => {
    remember(false);
    if (desktop) requestAnimationFrame(returnFocus);
  }, [desktop, remember, returnFocus]);

  const panel = useMemo(() => ({
    open, knowledgeFocus, setKnowledgeFocus, modeHost, modeActive, setModeActive,
    show(from?: HTMLElement) {
      // An explicit passage selection returns to the subject thread. Reopening the drawer resumes its current thread.
      if (from) setModeActive(false);
      if (from && discussion) setDiscussion(null);
      if (from || !open) origin.current = from ?? opener.current;
      if (open) {
        requestAnimationFrame(() => visibleComposer(host)?.focus());
        return;
      }
      focusOnOpen.current = true;
      remember(true);
    },
    outbox,
    send(text: string, from?: HTMLElement, project?: KnowledgeProjectSelection) {
      setModeActive(false);
      setDiscussion(null);
      setOutbox(previous => ({ id: (previous?.id ?? 0) + 1, text, project }));
      origin.current = from ?? opener.current;
      if (open) requestAnimationFrame(() => visibleComposer(host)?.focus());
      else { focusOnOpen.current = true; remember(true); }
    },
    discuss(node: ReactNode | null, from?: HTMLElement) {
      setModeActive(false);
      setDiscussion(node);
      if (!node && open) requestAnimationFrame(() => visibleComposer(host)?.focus());
      if (node) {
        origin.current = from ?? opener.current;
        if (!open) { focusOnOpen.current = true; remember(true); }
        else requestAnimationFrame(() => visibleComposer(host)?.focus());
      }
    },
    reveal(action: () => void) {
      if (desktop || !open) action();
      else {
        afterClose.current = action;
        remember(false);
      }
    },
  }), [desktop, host, open, remember, knowledgeFocus, setKnowledgeFocus, outbox, discussion, modeHost, modeActive]);

  useImperativeHandle(control, () => ({ show: panel.show, close, reveal: panel.reveal }), [panel, close]);

  function dismissOptions() {
    const menu = Array.from(host?.querySelectorAll<HTMLDetailsElement>("[data-assistant-options][open]") ?? [])
      .find(node => node.getClientRects().length);
    if (!menu) return false;
    menu.open = false;
    menu.querySelector("summary")?.focus();
    return true;
  }

  function onEscape(event: KeyboardEvent) {
    if (!desktop || event.nativeEvent.isComposing || event.defaultPrevented || event.key !== "Escape") return;
    event.stopPropagation();
    if (!dismissOptions()) close();
  }

  const mainPanel = useMemo(() => discussion || modeActive ? { ...panel, open: false } : panel, [discussion, modeActive, panel]);
  const subjectAppearance = subjectActions != null;
  const trigger = !active ? null : <Button ref={opener} type="button" hidden={open} variant="outline"
    className={`min-h-11 w-fit shrink-0 gap-1.5 rounded-full bg-background px-3 text-sm ${open ? "hidden" : ""}`}
    aria-expanded={open} aria-haspopup={desktop ? undefined : "dialog"} aria-controls={desktop ? id : undefined}
    onClick={() => panel.show()}>
    <MessageSquare className="size-4" aria-hidden="true" />{ASK_AI}
  </Button>;
  const focusChip = knowledgeFocus && !discussion ? <div className="flex items-center justify-between gap-1 border-b px-3 py-1 text-xs">
    <span className={subjectAppearance ? "studio-chip block min-w-0 truncate" : "min-w-0 truncate"}
      title={knowledgeFocus.excerpt ?? knowledgeFocus.label}>Talking about: {knowledgeFocus.label}</span>
    <Button type="button" size="icon" variant="ghost" className="size-9 shrink-0" aria-label="Clear selected context"
      onClick={() => { setKnowledgeFocus(null); visibleComposer(host)?.focus(); }}><X className="size-4" aria-hidden="true" /></Button>
  </div> : null;

  return <PanelContext.Provider value={panel}>
    <div className="relative min-w-0">
      {subjectAppearance ? <header className="knowledge-subject-header">
        {toolbar}
        <div className="kf-subject-actions">{subjectActions}{trigger}</div>
      </header> : <div className="mb-3 flex min-w-0 flex-wrap items-center justify-end gap-2 [&>:first-child:not(button)]:mr-auto">{toolbar}{trigger}</div>}
      <div ref={layout} style={{ "--assistant-width": panelWidth + "px" } as CSSProperties}
        className={`grid min-w-0 ${desktop && open ? "grid-cols-[minmax(0,1fr)_var(--assistant-width)] items-start gap-4" : ""}`}>
        <div className="min-w-0">{children}</div>
        <aside data-ask-ai id={id} aria-label={ASK_AI} tabIndex={-1} hidden={!desktop || !open} onKeyDown={onEscape}
          className="sticky top-4 flex h-[calc(100dvh-9rem)] min-h-64 min-w-0 flex-col rounded-xl border bg-card text-sm shadow-sm [&[hidden]]:hidden">
          <div role="separator" aria-label="Resize Ask AI" aria-orientation="vertical" aria-controls={id}
            aria-valuenow={panelWidth} aria-valuetext={`${panelWidth} pixels`} aria-valuemin={minWidth} aria-valuemax={widthLimit}
            tabIndex={0} className="absolute -left-4 top-0 flex h-full w-4 cursor-col-resize touch-none items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring"
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                resizePanel(event.currentTarget.parentElement!.getBoundingClientRect().right - event.clientX - 8, false);
            }}
            onPointerUp={event => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                resizePanel(event.currentTarget.parentElement!.getBoundingClientRect().right - event.clientX - 8, true);
            }}
            onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              resizePanel(event.key === "Home" ? minWidth : event.key === "End" ? widthLimit : panelWidth + (event.key === "ArrowLeft" ? 32 : -32), true);
            }}>
            <span className="h-10 w-1 rounded-full bg-muted-foreground/30" />
          </div>
          <header className="flex shrink-0 items-center justify-between gap-2 border-b pl-3 pr-1 py-1">
            <div className="min-w-0"><h2 className="font-semibold">{ASK_AI}</h2><p className="truncate text-xs text-muted-foreground" title={description}>{description}</p></div>
            <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" onClick={close} aria-label={`Close ${ASK_AI}`}><PanelRightClose className="size-4" aria-hidden="true" /></Button>
          </header>
          {focusChip}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-xl" ref={desktopSlot} />
        </aside>
      </div>
    </div>
    <Sheet open={desktop === false && open} onOpenChange={next => { if (!next) close(); }}>
      <SheetContent data-ask-ai side="right" className={`${subjectAppearance ? "studio-visual" : ""} flex h-dvh w-full flex-col gap-0 p-0 pb-[env(safe-area-inset-bottom)] sm:max-w-none text-sm motion-reduce:!animate-none motion-reduce:!transition-none [&>button:last-child]:right-2 [&>button:last-child]:top-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center`}
        onEscapeKeyDown={event => {
          // Radix listens before the focused settings field receives Escape.
          if (event.isComposing || dismissOptions()) event.preventDefault();
        }}
        onOpenAutoFocus={event => {
          const field = visibleComposer(host);
          event.preventDefault();
          (focusOnOpen.current ? field ?? mobileTitle.current : mobileTitle.current)?.focus({ preventScroll: true });
          focusOnOpen.current = false;
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const action = afterClose.current;
          afterClose.current = null;
          if (action) action();
          else if (!restoredDesktop.current) returnFocus();
        }}>
        <div className="shrink-0 border-b px-4 py-3 pr-12">
          <SheetTitle ref={mobileTitle} tabIndex={-1} className="text-base">{ASK_AI}</SheetTitle>
          <SheetDescription className="truncate text-xs">{description}</SheetDescription>
        </div>
        {focusChip}
        <div className="flex min-h-0 flex-1 flex-col" ref={setMobileSlot} />
      </SheetContent>
    </Sheet>
    {/* Library actions can request the composer before the mobile sheet has been opened. */}
    {host && (openedOnce || openOnDesktop) ? createPortal(
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [overflow-wrap:anywhere]" onKeyDown={onEscape}>
        <div ref={setModeHost} hidden={Boolean(discussion)}
          className={modeActive ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0 shrink-0 empty:hidden"} />
        <div hidden={Boolean(discussion) || modeActive} className="min-h-0 flex-1 flex-col [&:not([hidden])]:flex">
          <PanelContext.Provider value={mainPanel}>{chat}</PanelContext.Provider>
        </div>
        {discussion}
      </div>, host) : null}
  </PanelContext.Provider>;
}

function visibleComposer(host: HTMLElement | null) {
  return Array.from(host?.querySelectorAll<HTMLElement>("[data-assistant-field]:not(:disabled)") ?? [])
    .find(field => field.getClientRects().length > 0);
}
