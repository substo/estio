"use client";
import { Loader2 } from "lucide-react";
import { createContext, useContext, useCallback, useEffect, useId, useRef, useState } from "react";

export type SourceTab = { id: string; label: string; badge?: string; pending?: boolean; panel: React.ReactNode };
export const OPEN_TAB_EVENT = "studio:open-tab";
const ActiveSourceTab = createContext(true);
export const useSourceTabActive = () => useContext(ActiveSourceTab);
const RELATED_SEARCH_EVENT = "studio:related-search";

/** Horizontal tabs: one panel at a time so the page never needs scrolling between tasks. Panels stay mounted (state survives). */
export function SourceTabs({ tabs, initial }: { tabs: SourceTab[]; initial?: string }) {
  const base = useId();
  const [active, setActive] = useState(initial && tabs.some(tab => tab.id === initial) ? initial : tabs[0]!.id);
  const root = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const select = useCallback((id: string) => { setActive(id); if (typeof history !== "undefined") history.replaceState(null, "", `#${id}`); }, []);
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash && tabs.some(tab => tab.id === hash)) setActive(hash);
    const open = (event: Event) => { const id = (event as CustomEvent<string>).detail; if (tabs.some(tab => tab.id === id)) select(id); };
    const related = () => { if (tabs.some(tab => tab.id === "related")) select("related"); };
    window.addEventListener(OPEN_TAB_EVENT, open); window.addEventListener(RELATED_SEARCH_EVENT, related);
    return () => { window.removeEventListener(OPEN_TAB_EVENT, open); window.removeEventListener(RELATED_SEARCH_EVENT, related); };
  }, [tabs, select]);
  function openPanel(id: string) {
    if (id === active) return;
    select(id);
    requestAnimationFrame(() => {
      if (root.current && root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView({ block: "start" });
    });
  }
  function onKey(event: React.KeyboardEvent) {
    const index = tabs.findIndex(tab => tab.id === active);
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault(); const id = tabs[next]!.id; openPanel(id); refs.current[id]?.focus({ preventScroll: true });
  }
  return <div ref={root} className="min-w-0">
    <div className="sticky top-0 z-30 bg-form-canvas py-1"><div role="tablist" aria-label="Source workspace tabs" onKeyDown={onKey} className="fm-tabs flex-nowrap overflow-x-auto">
      {tabs.map(tab => <button key={tab.id} ref={node => { refs.current[tab.id] = node; }} role="tab" type="button" id={`${base}-t-${tab.id}`} aria-selected={active === tab.id} aria-controls={`${base}-p-${tab.id}`} tabIndex={active === tab.id ? 0 : -1} onClick={() => openPanel(tab.id)}
        className="fm-tab shrink-0 gap-1.5">
        {tab.label}{tab.pending ? <><Loader2 aria-hidden="true" className="size-3 motion-safe:animate-spin" /><span className="sr-only"> — processing</span></> : null}{tab.badge ? <span className="fm-tag tabular-nums">{tab.badge}</span> : null}
      </button>)}
    </div></div>
    {tabs.map(tab => <div key={tab.id} role="tabpanel" id={`${base}-p-${tab.id}`} aria-labelledby={`${base}-t-${tab.id}`} hidden={active !== tab.id} tabIndex={0} className={`min-w-0 pb-4 focus-visible:outline-none ${tab.id === tabs[0].id ? "" : "pt-4"}`}><ActiveSourceTab.Provider value={active === tab.id}>{tab.panel}</ActiveSourceTab.Provider></div>)}
  </div>;
}
