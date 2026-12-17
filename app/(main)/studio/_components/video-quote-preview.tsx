"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { youtubeCitationHref } from "@/lib/studio/citation-navigation";
import { evidenceTime } from "@/lib/studio/knowledge-outline";
import { useSourceTabActive } from "./source-tabs";
import type { VideoTakeaway } from "./video-takeaways-view";

export function VideoQuotePreview({ citation, videoId }: {
  citation: VideoTakeaway["citations"][number]; videoId?: string;
}) {
  const active = useSourceTabActive();
  const [mode, setMode] = useState<"hover" | "focus" | "open" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const skipFocus = useRef(false);
  const focusOnOpen = useRef(false);
  const time = evidenceTime(citation.start, citation.end);
  const label = `Quote ${citation.number}`;
  const href = videoId && citation.start !== null
    ? youtubeCitationHref(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, citation.start)
    : null;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!active) {
      clearTimeout(timer.current);
      setMode(null);
    }
  }, [active]);

  function close(returnFocus = false) {
    clearTimeout(timer.current);
    focusOnOpen.current = false;
    setMode(null);
    if (returnFocus) {
      skipFocus.current = true;
      trigger.current?.focus({ preventScroll: true });
      skipFocus.current = false;
    }
  }

  function leave() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMode(current => current === "hover" ? null : current), 200);
  }

  return <Popover open={active && mode !== null} onOpenChange={open => { if (!open) close(); }}>
    <PopoverTrigger asChild>
      <button ref={trigger} type="button" aria-label={label}
        className="fm-cite !ml-1 !h-6 !min-w-6 !px-1 align-middle [@media(pointer:coarse)]:!h-8 [@media(pointer:coarse)]:!min-w-8"
        onPointerEnter={event => {
          if (event.pointerType !== "mouse") return;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setMode(current => current ?? "hover"), 180);
        }}
        onPointerLeave={leave}
        onFocus={event => {
          if (!skipFocus.current && event.currentTarget.matches(":focus-visible")) setMode(current => current === "open" ? current : "focus");
        }}
        onKeyDown={event => {
          if (event.key === "Tab" && !event.shiftKey && mode && content.current) {
            event.preventDefault();
            content.current.querySelector<HTMLElement>("a, button")?.focus();
          }
        }}
        onClick={event => {
          event.preventDefault();
          clearTimeout(timer.current);
          if (mode === "open") close();
          else {
            setMode("open");
            if (event.detail === 0) {
              const target = content.current?.querySelector<HTMLElement>("a, button");
              if (target) target.focus();
              else focusOnOpen.current = true;
            }
          }
        }}>{citation.number}</button>
    </PopoverTrigger>
    <PopoverContent ref={content} aria-label={label} align="start" side="top" sideOffset={6} collisionPadding={12}
      className="max-h-[min(16rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-24px))] overflow-auto rounded-form-field border-form-line bg-form-surface p-3 text-sm text-form-ink"
      onPointerEnter={() => clearTimeout(timer.current)}
      onPointerLeave={leave}
      onFocusCapture={() => setMode("open")}
      onOpenAutoFocus={event => {
        event.preventDefault();
        if (focusOnOpen.current) content.current?.querySelector<HTMLElement>("a, button")?.focus();
        focusOnOpen.current = false;
      }}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => { event.preventDefault(); close(true); }}>
      <blockquote className="border-l-2 border-form-line pl-2 whitespace-pre-wrap [overflow-wrap:anywhere]">“{citation.quote}”</blockquote>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
        <p className="text-xs text-form-muted">
          {citation.role ? (citation.role === "proof" ? "Proof · " : "Explanation · ") : ""}
          {citation.type === "ocr" ? "On-screen text" : citation.type === "speech" ? "Transcript" : "Saved text"}
          {time ? <> · {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="fm-link inline-flex min-h-10 items-center underline">
            {time}<span className="sr-only"> in the video (new tab)</span>
          </a> : time}</> : null}
        </p>
        <button type="button" aria-label={`Close quote ${citation.number}`} className="fm-btn fm-btn--ghost fm-btn--icon"
          onClick={() => close(true)}><X aria-hidden="true" className="size-4" /></button>
      </div>
    </PopoverContent>
  </Popover>;
}
