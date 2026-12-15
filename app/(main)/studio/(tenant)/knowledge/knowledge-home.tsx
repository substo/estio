"use client";

import Link from "next/link";
import { useEffect, useRef, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Clock, Layers, Search } from "lucide-react";
import type { KnowledgeSubjectSummary } from "@/lib/studio/knowledge-base";
import { SubjectCards } from "./subjects/subject-cards";

export type HomeChange = { id: string; href: string; title: string; subjectName: string; topicName: string | null; when: string; waiting: boolean };

/** True for a plain "/" key press that is not typed into a field, so the shortcut never steals a character. */
export function isSlashShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented"> & { target: unknown }) {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return false;
  const target = event.target as { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null;
  if (!target) return true;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName ?? "")) return false;
  return !target.closest?.("[role='dialog'], [role='alertdialog'], [contenteditable='true']");
}

export function KnowledgeSearchForm({ search = "" }: { search?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isSlashShortcut(event)) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <form className="kf-search" role="search" action="/studio/knowledge" onSubmit={event => {
    event.preventDefault();
    const q = input.current?.value.trim();
    start(() => router.push(q ? `/studio/knowledge?${new URLSearchParams({ q })}` : "/studio/knowledge"));
  }}>
    <div className="kf-search-field">
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <input key={search} ref={input} type="search" name="q" maxLength={160} defaultValue={search} aria-label="Search Knowledge"
        aria-keyshortcuts="/" placeholder="Search Knowledge" autoComplete="off" />
      <kbd aria-hidden="true">/</kbd>
    </div>
    <button type="submit" className="studio-action min-h-11 shrink-0" disabled={pending}>{pending ? "Searching…" : "Search"}</button>
  </form>;
}

/** The Knowledge home in Form: title and Add subject, search, subject cards, then the latest changes. Existing content comes first. */
export function KnowledgeHome({ subjects, changes, create, extra, removalLocationId, notice }: {
  subjects: readonly KnowledgeSubjectSummary[]; changes: readonly HomeChange[]; create: ReactNode; extra?: ReactNode;
  removalLocationId?: string; notice?: ReactNode;
}) {
  return <main className="knowledge-form kf-home studio-visual">
    <header className="kf-home-head">
      <h1 id="knowledge-home-title" tabIndex={-1}>Knowledge</h1>
      <div className="kf-home-actions">{extra}{create}</div>
    </header>
    {notice}
    <KnowledgeSearchForm />
    {subjects.length ? <SubjectCards subjects={subjects} removalLocationId={removalLocationId} /> : null}
    {changes.length ? <>
      <div className="kf-section-row"><h2>Latest changes</h2></div>
      <ul className="kf-latest" aria-label="Latest changes">
        {changes.map(change => <li key={change.id}>
          <Link href={change.href}>
            <span className="kf-latest-icon" aria-hidden="true">{change.waiting ? <Clock className="size-4" /> : <Layers className="size-4" />}</span>
            <span className="min-w-0">
              <span className="kf-latest-title block">{change.title}</span>
              <span className="kf-latest-where block">{[change.subjectName, change.topicName, change.waiting ? "Waiting for you" : null].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="kf-latest-time">{change.when}</span>
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        </li>)}
      </ul>
    </> : null}
  </main>;
}
