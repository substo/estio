"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  return !target.closest?.("[role='dialog'], [contenteditable='true']");
}

export const matchesQuery = (query: string, ...parts: Array<string | null | undefined>) => {
  const needle = query.trim().toLocaleLowerCase();
  return !needle || parts.some(part => part?.toLocaleLowerCase().includes(needle));
};

/** The Knowledge home in Form: title and Add subject, search, subject cards, then the latest changes. Existing content comes first. */
export function KnowledgeHome({ subjects, changes, create, extra, removalLocationId, notice }: {
  subjects: readonly KnowledgeSubjectSummary[]; changes: readonly HomeChange[]; create: ReactNode; extra?: ReactNode;
  removalLocationId?: string; notice?: ReactNode;
}) {
  const [query, setQuery] = useState("");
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
  const shownSubjects = useMemo(() => subjects.filter(subject => matchesQuery(query, subject.name)), [subjects, query]);
  const shownChanges = useMemo(() => changes.filter(change => matchesQuery(query, change.title, change.subjectName, change.topicName)), [changes, query]);
  const searching = query.trim().length > 0;
  return <main className="knowledge-form kf-home studio-visual">
    <header className="kf-home-head">
      <h1 id="knowledge-home-title" tabIndex={-1}>Knowledge</h1>
      <div className="kf-home-actions">{extra}{create}</div>
    </header>
    {notice}
    <div className="kf-search" role="search">
      <Search className="size-4" aria-hidden="true" />
      <input ref={input} type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search Knowledge"
        aria-keyshortcuts="/" placeholder="Search Knowledge" autoComplete="off" />
      <kbd aria-hidden="true">/</kbd>
    </div>
    {shownSubjects.length ? <SubjectCards subjects={shownSubjects} removalLocationId={removalLocationId} /> : null}
    {shownChanges.length ? <>
      <div className="kf-section-row"><h2>Latest changes</h2></div>
      <ul className="kf-latest" aria-label="Latest changes">
        {shownChanges.map(change => <li key={change.id}>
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
    {searching && !shownSubjects.length && !shownChanges.length ? <p className="kf-none" role="status">Nothing in Knowledge matches “{query.trim()}”.</p> : null}
  </main>;
}
