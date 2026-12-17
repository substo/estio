"use client";
import { SlidersHorizontal } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import type { StudioTextProvider } from "@/lib/studio/text-provider";

/** Keep settings mounted so closing this menu never clears the evidence picker. */
export function AssistantOptions({ provider, children, menuRef }: {
  provider: StudioTextProvider; children: ReactNode; menuRef?: React.RefObject<HTMLDetailsElement | null>;
}) {
  const local = useRef<HTMLDetailsElement>(null);
  const menu = menuRef ?? local;
  const title = useId();
  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  }
  return <details ref={menu} className="group min-w-0" data-assistant-options onKeyDown={event => {
    if (event.key === "Escape" && menu.current?.open && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-full px-2 text-xs hover:bg-accent group-open:bg-accent focus-visible:ring-2 [&::-webkit-details-marker]:hidden"
      aria-label="Assistant settings" title="Assistant settings">
      <SlidersHorizontal aria-hidden className="size-4" />
      {provider === "openai" ? "Paid API" : provider === "subscription" ? "My Mac" : "AI order · may charge"}
    </summary>
    <section className="absolute inset-x-1 bottom-full z-10 max-h-[min(48dvh,28rem)] space-y-3 overflow-y-auto rounded-xl border bg-card px-3 pb-3 text-sm text-card-foreground shadow-md" aria-labelledby={title}>
      <div className="sticky top-0 z-10 flex min-h-11 items-center justify-between border-b bg-card">
        <h3 id={title} className="font-semibold">Assistant settings</h3>
        <button type="button" className="min-h-10 px-2 font-medium text-primary" onClick={close}>Done</button>
      </div>
      {children}
    </section>
  </details>;
}
