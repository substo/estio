"use client";
import { SlidersHorizontal } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";
import type { StudioTextProvider } from "@/lib/studio/text-provider";

/** Sending includes route consent. Keep this readable with settings collapsed, including on a restored thread. */
export function AssistantCost({ provider, id }: { provider: StudioTextProvider; id: string }) {
  if (provider === "subscription") return null;
  return <p id={id} role="status" className="text-xs font-medium text-form-notice">
    {provider === "openai" ? "Sending authorizes a paid OpenAI API request." : "Sending uses the Location AI order and may incur charges."}
  </p>;
}

/** Native disclosure keeps evidence, scope and web choices mounted. Stay in flow on short screens. */
export function AssistantOptions({ children, menuRef, label = "Settings" }: {
  children: ReactNode; menuRef?: RefObject<HTMLDetailsElement | null>; label?: string;
}) {
  const local = useRef<HTMLDetailsElement>(null);
  const menu = menuRef ?? local;
  const title = useId();
  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  }
  return <details ref={menu} className="group min-w-0 open:basis-full" data-assistant-options
    onToggle={event => {
      if (event.target === event.currentTarget && event.currentTarget.open) {
        event.currentTarget.scrollIntoView({ block: "nearest" });
      }
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && menu.current?.open && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
    <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-full px-2 text-xs hover:bg-accent group-open:bg-accent focus-visible:ring-2 [&::-webkit-details-marker]:hidden"
      aria-label={label === "Settings" ? "Assistant settings" : `Assistant settings · ${label}`} title="Assistant settings">
      <SlidersHorizontal aria-hidden className="size-4" />{label}
    </summary>
    <section className="max-h-[min(42dvh,28rem)] space-y-3 overflow-y-auto rounded-xl border bg-card px-3 pb-3 text-sm text-card-foreground" aria-labelledby={title}>
      <div className="sticky top-0 z-10 flex min-h-11 items-center justify-between border-b bg-card">
        <h3 id={title} className="font-semibold">Assistant settings</h3>
        <button type="button" className="min-h-11 px-2 font-medium text-primary" onClick={close}>Done</button>
      </div>
      {children}
    </section>
  </details>;
}
