"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

/** `Knowledge / <subject>` (and the topic, when one is chosen). The subject is the current page unless a topic is open. */
export function SubjectCrumbs({ subjectName, subjectHref, topicName }: { subjectName: string; subjectHref: string; topicName?: string }) {
  return <nav aria-label="Breadcrumb" className="kf-crumbs">
    <Link href="/studio/knowledge">Knowledge</Link>
    <span className="kf-sep" aria-hidden="true">/</span>
    {topicName ? <><Link href={subjectHref}>{subjectName}</Link><span className="kf-sep" aria-hidden="true">/</span><span aria-current="page">{topicName}</span></>
      : <span aria-current="page">{subjectName}</span>}
  </nav>;
}

export type SubjectTab = { key: "review" | "sources" | "history"; label: string; href: string; count?: number; current?: boolean };

/** Review · N, Sources, History. A tab that has no backend yet (Publish) is not shown. */
export function SubjectTabs({ tabs, more, maintenance }: { tabs: SubjectTab[]; more?: ReactNode; maintenance?: ReactNode }) {
  return <div className="kf-header-end">
    <nav aria-label="Subject" className="kf-tabs">
      {tabs.map(tab => <Link key={tab.key} href={tab.href} scroll={tab.key === "sources"} className="kf-tab" aria-current={tab.current ? "page" : undefined}>
        {tab.label}{tab.count ? <><span aria-hidden="true">·</span><span className="studio-count">{tab.count}</span><span className="sr-only"> waiting</span></> : null}
      </Link>)}
      {maintenance}
      {more ? <MorePanel>{more}</MorePanel> : null}
    </nav>
  </div>;
}

/** `···`: a disclosure, not a menu, so the dialogs of the controls inside it do not close it. Escape and a second press close it. */
function MorePanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function key(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && event.target.closest("[role=dialog], [role=alertdialog]")) return;
      setOpen(false);
      root.current?.querySelector<HTMLElement>("button[aria-controls]")?.focus();
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  return <div className="kf-more" ref={root}>
    <button type="button" className="kf-tab" aria-expanded={open} aria-controls={id} aria-label="More" onClick={() => setOpen(value => !value)}>
      <MoreHorizontal className="size-4" aria-hidden="true" />
    </button>
    <div id={id} className="kf-more-panel" hidden={!open}>{children}</div>
  </div>;
}
