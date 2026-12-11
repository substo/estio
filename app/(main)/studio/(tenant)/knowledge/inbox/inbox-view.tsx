"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ageLabel, bulkKeepable, bulkLabel, chunkIds, inboxHref, inboxKey, inboxKindLabels, inboxKinds, inboxViewLabels, inboxViews, nextActive, selectRange,
  type InboxFacets, type InboxFilters, type InboxRow, type InboxView, INBOX_HISTORY_DAYS,
} from "@/lib/studio/knowledge-inbox-policy";
import type { UpdateOutcome } from "@/lib/studio/knowledge-screen-mutations";
import { cn } from "@/lib/utils";
import { EmptyKnowledge, SectionLink } from "../screen-ui";
import { useKnowledgeRequestIds } from "../use-knowledge-request";
import { openBulkBatch, sealBulkBatch, submitUpdateCommand } from "./actions";
import { InboxDetail } from "./inbox-detail";

type Action = "keep" | "skip" | "undo";
type Run = { action: Action; done: number; total: number };

const selectClass = "studio-action studio-action-compact max-w-full min-w-0 bg-transparent";
const desktop = () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches;

/**
 * The Knowledge inbox: every pending update across subjects in one scannable list, with filters, selection and bulk Keep or Skip.
 * Opening a row shows the in-place diff review beside the list (a full screen on a phone), and the list keeps its position.
 */
export function InboxView({ locationId, filters, rows: serverRows, facets, counts, recentAuto, canDecide, initialOpen }: {
  locationId: string; filters: InboxFilters; rows: InboxRow[]; facets: InboxFacets; counts: Record<InboxView, number>;
  recentAuto: InboxRow[]; canDecide: boolean; initialOpen?: string;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const locked = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusRow = useRef(false);
  const scrollTop = useRef(0);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(serverRows.find(row => row.id === initialOpen)?.id ?? serverRows[0]?.id ?? null);
  const [openId, setOpenId] = useState<string | null>(serverRows.find(row => row.id === initialOpen)?.id ?? null);
  const [run, setRun] = useState<Run | null>(null);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const rows = useMemo(() => serverRows.filter(row => !removed.has(row.id)), [serverRows, removed]);
  const order = useMemo(() => rows.map(row => row.id), [rows]);
  const byId = useMemo(() => new Map(rows.map(row => [row.id, row])), [rows]);
  const review = filters.view === "review";
  const selectable = canDecide && filters.view !== "kept";
  const openRow = openId ? byId.get(openId) ?? null : null;
  const filtered = Boolean(filters.subject || filters.source || filters.kind);
  const busy = run !== null;

  const go = (next: Partial<InboxFilters>) => router.replace(inboxHref({ ...filters, ...next }));
  const rowSelectable = (row: InboxRow) => selectable && !(filters.view === "auto" && (row.undoneAt || undone.has(row.id)));

  // The open update is in the address, so a reload or a shared link returns to it.
  useEffect(() => {
    window.history.replaceState(window.history.state, "", inboxHref({ ...filters, open: openId ?? undefined }));
  }, [filters, openId]);

  useEffect(() => {
    if (!focusRow.current || !activeId) return;
    focusRow.current = false;
    rowRefs.current.get(activeId)?.focus({ preventScroll: false });
    rowRefs.current.get(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function activate(id: string) {
    focusRow.current = true;
    setActiveId(id);
    if (openId) setOpenId(id);
  }

  function move(step: 1 | -1) {
    const at = activeId ? order.indexOf(activeId) : -1;
    const next = order[Math.min(Math.max(at + step, 0), order.length - 1)];
    if (next) activate(next);
  }

  function open(id: string) {
    scrollTop.current = window.scrollY;
    setActiveId(id);
    setOpenId(id);
  }

  function close() {
    setOpenId(null);
    requestAnimationFrame(() => {
      if (activeId) rowRefs.current.get(activeId)?.focus({ preventScroll: true });
      window.scrollTo({ top: scrollTop.current });
    });
  }

  function toggle(id: string, range = false) {
    setSelected(current => {
      const next = new Set(current);
      if (range) selectRange(order, anchor, id).forEach(item => { const row = byId.get(item); if (row && rowSelectable(row)) next.add(item); });
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setAnchor(id);
    setConfirm(null);
  }

  const selectableIds = rows.filter(rowSelectable).map(row => row.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.has(id));
  const selectAll = () => { setSelected(new Set(allSelected ? [] : selectableIds)); setConfirm(null); };

  /** The updates an action works on: the checked rows, or the active one when nothing is checked. */
  function targets(action: Action) {
    const picked = order.filter(id => selected.has(id));
    const base = picked.length ? picked : activeId ? [activeId] : [];
    return { explicit: picked.length > 0, ids: action === "keep" ? base.filter(id => { const row = byId.get(id); return row && bulkKeepable(row); }) : base };
  }

  async function perform(action: Action, targetIds: string[]) {
    if (locked.current || !targetIds.length) return;
    locked.current = true;
    setConfirm(null);
    setNotice("");
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => !targetIds.includes(id))));
    const total = targetIds.length;
    setRun({ action, done: 0, total });
    const succeeded: string[] = [];
    const failed: Record<string, string> = {};
    let batch: string | null = null;
    const key = (id: string) => `${action}:${id}`;
    try {
      // Kept updates share one batch, so each topic and subject overview is checked once for all of them.
      if (action === "keep" && total > 1) {
        const opened = await openBulkBatch(locationId).catch(() => null);
        if (!opened?.ok) {
          setNotice(opened?.error ?? "The overview batch could not start. Try again.");
          return;
        }
        batch = opened.data.batchId;
      }
      for (const chunk of chunkIds(targetIds)) {
        const items = chunk.map(updateId => ({ updateId, requestId: ids.idFor(key(updateId)) }));
        const command = { action: action === "keep" ? "bulkApply" : action === "skip" ? "bulkDismiss" : "bulkUndo", items } as const;
        let outcomes: UpdateOutcome[] = [];
        try {
          const response = await submitUpdateCommand(locationId, command);
          if (response.ok) outcomes = response.data;
          else chunk.forEach(id => { failed[id] = response.error; });
        } catch {
          chunk.forEach(id => { failed[id] = "The result could not be confirmed. Retry to check the same request."; });
        }
        for (const outcome of outcomes) {
          if (outcome.result.ok) { succeeded.push(outcome.updateId); ids.complete(key(outcome.updateId)); }
          else failed[outcome.updateId] = outcome.result.error;
        }
        setRun({ action, done: Math.min(total, succeeded.length + Object.keys(failed).length), total });
      }
    } finally {
      if (batch) await sealBulkBatch(locationId, batch).catch(() => null);
      locked.current = false;
      setRun(null);
    }
    const gone = new Set(succeeded);
    if (action === "undo") setUndone(current => new Set([...current, ...gone]));
    else {
      const before = order;
      setRemoved(current => new Set([...current, ...gone]));
      const following = nextActive(before, activeId, gone);
      setActiveId(following);
      if (openId && gone.has(openId)) { if (desktop()) setOpenId(following); else close(); }
    }
    setSelected(current => new Set([...current].filter(id => !gone.has(id))));
    setErrors(current => ({ ...current, ...failed }));
    const failures = Object.keys(failed).length;
    const noun = (count: number) => `${count} ${count === 1 ? "update" : "updates"}`;
    setNotice(`${succeeded.length ? `${action === "keep" ? "Kept" : action === "skip" ? "Skipped" : "Undid"} ${noun(succeeded.length)}.` : "Nothing changed."}${
      action === "keep" && succeeded.length ? " Bullets and overviews update on your Mac." : ""}${failures ? ` ${noun(failures)} still need attention.` : ""}`);
    if (succeeded.length) router.refresh();
  }

  function request(action: Action) {
    const { explicit, ids: picked } = targets(action);
    if (!picked.length) {
      const row = activeId ? byId.get(activeId) : null;
      setNotice(row && !bulkKeepable(row) ? "A conflict needs you to choose which statement stays. Open it to decide." : "Choose an update first.");
      if (row && !bulkKeepable(row)) open(row.id);
      return;
    }
    // Several updates ask first. A single active row acts at once, like the buttons in its own review.
    if (picked.length > 1 || explicit && action !== "undo") setConfirm(action);
    else void perform(action, picked);
  }

  const latest = useRef({ move, request, toggle, open, close, selectAll, activeId, openId, filters, review, selectable });
  latest.current = { move, request, toggle, open, close, selectAll, activeId, openId, filters, review, selectable };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inList = Boolean(target && listRef.current?.contains(target));
      if (!inList && target && target !== document.body && event.key !== "Escape") return;
      const typing = Boolean(target && (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName)
        || target instanceof HTMLInputElement && target.type !== "checkbox"));
      const key = inboxKey({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, typing, dialog: Boolean(document.querySelector('[role="dialog"]')) });
      if (!key) return;
      const now = latest.current;
      const enterKeeps = key === "open" && event.key === "Enter" && now.openId === now.activeId
        && Boolean(now.openId) && now.selectable && now.review && (target === document.body || (now.activeId && target === rowRefs.current.get(now.activeId)));
      if (key === "open" && event.key === "Enter" && !enterKeeps && target?.closest("button,a")) return;
      if (event.repeat && (enterKeeps || key === "keep" || key === "skip" || key === "select" || key === "all")) {
        event.preventDefault();
        return;
      }
      if (key === "close" && !now.openId) return;
      event.preventDefault();
      switch (key) {
        case "next": now.move(1); break;
        case "previous": now.move(-1); break;
        case "select": if (now.activeId && now.selectable) now.toggle(now.activeId); break;
        case "open": if (enterKeeps) now.request("keep"); else if (now.activeId) now.open(now.activeId); break;
        case "close": now.close(); break;
        case "keep": if (now.selectable && now.review) now.request("keep"); break;
        case "skip": if (now.selectable && now.review) now.request("skip"); break;
        case "all": if (now.selectable) now.selectAll(); break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const tabs = <nav aria-label="Inbox views" className="flex flex-wrap gap-x-5 border-b">
    {inboxViews.map(view => <SectionLink key={view} href={inboxHref({ ...filters, view })} current={filters.view === view}>
      {inboxViewLabels[view]} <span className="ml-1.5 text-xs text-muted-foreground">{counts[view]}</span>
    </SectionLink>)}
  </nav>;

  const filterBar = <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter updates">
    <select aria-label="Subject" className={selectClass} value={filters.subject ?? ""} onChange={event => go({ subject: event.target.value || undefined })}>
      <option value="">All subjects</option>
      {facets.subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name} ({subject.count})</option>)}
    </select>
    <select aria-label="Source" className={cn(selectClass, "max-w-[16rem]")} value={filters.source ?? ""} onChange={event => go({ source: event.target.value || undefined })}>
      <option value="">All sources</option>
      {facets.sources.map(source => <option key={source.id} value={source.id}>{source.title} ({source.count})</option>)}
    </select>
    <select aria-label="Kind" className={selectClass} value={filters.kind ?? ""} onChange={event => go({ kind: (event.target.value || undefined) as InboxFilters["kind"] })}>
      <option value="">All kinds</option>
      {inboxKinds.map(kind => <option key={kind} value={kind}>{inboxKindLabels[kind]}{facets.kinds.find(entry => entry.kind === kind) ? ` (${facets.kinds.find(entry => entry.kind === kind)!.count})` : ""}</option>)}
    </select>
    {filtered ? <Link className="studio-action studio-action-compact" href={inboxHref({ view: filters.view })}>Clear filters</Link> : null}
  </div>;

  const picked = order.filter(id => selected.has(id));
  const keepCount = picked.filter(id => { const row = byId.get(id); return row && bulkKeepable(row); }).length;
  const bulkBar = selectable && picked.length ? <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2" role="group" aria-label="Selected updates">
    <span className="text-[length:var(--studio-text-control)] font-medium">{picked.length} selected</span>
    {confirm ? <>
      <span className="text-[length:var(--studio-text-compact)]">{confirm === "keep"
        ? `Keep ${keepCount} ${keepCount === 1 ? "update" : "updates"}? Their bullets and overviews update on your Mac.${keepCount < picked.length ? ` ${picked.length - keepCount} to decide in review are left out.` : ""}`
        : confirm === "skip" ? `Skip ${picked.length} ${picked.length === 1 ? "update" : "updates"}? They are not proposed again.` : `Undo ${picked.length} automatic ${picked.length === 1 ? "update" : "updates"}?`}</span>
      <Button type="button" size={null} variant={null} className="studio-action studio-action-compact studio-action-primary" disabled={busy}
        onClick={() => void perform(confirm, confirm === "keep" ? picked.filter(id => bulkKeepable(byId.get(id)!)) : picked)}>Confirm</Button>
      <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
    </> : <>
      {review ? <>
        <Button type="button" size={null} variant={null} className="studio-action studio-action-compact studio-action-primary" aria-keyshortcuts="a" disabled={busy || !keepCount} onClick={() => request("keep")}>{bulkLabel("keep", keepCount)}</Button>
        <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" aria-keyshortcuts="s" disabled={busy} onClick={() => request("skip")}>{bulkLabel("skip", picked.length)}</Button>
      </> : filters.view === "auto" ? <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" disabled={busy} onClick={() => setConfirm("undo")}>{bulkLabel("undo", picked.length)}</Button> : null}
      <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" disabled={busy} onClick={() => { setSelected(new Set()); setConfirm(null); }}>Clear</Button>
    </>}
  </div> : null;

  const progress = run ? <div role="status" className="space-y-1 rounded-lg border p-2">
    <p className="text-[length:var(--studio-text-control)]">{bulkLabel(run.action, run.total, run.done)}</p>
    <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(run.done / run.total * 100)}%` }} /></div>
  </div> : null;

  if (!rows.length) {
    const caughtUp = review && !filtered;
    return <div className="space-y-4">
      {tabs}{filterBar}
      <p role="status" className={cn("flex items-center gap-1.5 text-[length:var(--studio-text-control)]", !notice && "sr-only")}><Check className="size-4" aria-hidden="true" />{notice}</p>
      <EmptyKnowledge title={caughtUp ? "You're all caught up" : filtered ? "No updates match these filters" : filters.view === "auto" ? "Nothing applied automatically" : "Nothing kept recently"}
        action={filtered ? <Link className="studio-action studio-action-compact" href={inboxHref({ view: filters.view })}>Clear filters</Link> : null}>
        {caughtUp ? "No updates are waiting for you. New proposals appear here when the agent finds them."
          : filtered ? "Try another subject, source or kind."
          : `Updates ${filters.view === "auto" ? "the agent applied" : "you kept"} in the last ${INBOX_HISTORY_DAYS} days appear here.`}
      </EmptyKnowledge>
      {caughtUp ? <section aria-label="Applied automatically" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[length:var(--studio-text-control)] font-semibold">Applied automatically</h2>
          <Link className="text-[length:var(--studio-text-compact)] text-primary hover:underline" href={inboxHref({ view: "auto" })}>
            {counts.auto ? `See all ${counts.auto}` : "Open Applied automatically"}
          </Link>
        </div>
        {recentAuto.length ? <ul className="divide-y rounded-xl border">{recentAuto.map(row => <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
          <span className="min-w-0 flex-1 break-words text-[length:var(--studio-text-control)]">{row.summary}</span>
          <span className="text-[length:var(--studio-text-label)] text-muted-foreground">{[row.subjectName, ...row.path].join(" › ")}</span>
          <Link className="studio-action studio-action-compact" href={inboxHref({ view: "auto", open: row.id })}>Review or undo</Link>
        </li>)}</ul> : <p className="text-[length:var(--studio-text-compact)] text-muted-foreground">The agent has not applied anything automatically in the last {INBOX_HISTORY_DAYS} days.</p>}
      </section> : null}
    </div>;
  }

  return <div className="space-y-3">
    {tabs}
    {filterBar}
    <p role="status" aria-live="polite" className={cn("flex items-center gap-1.5 text-[length:var(--studio-text-control)]", !notice && "sr-only")}>
      {notice ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}{notice}
    </p>
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
      <section aria-label="Updates" className={cn("min-w-0 space-y-2", openRow && "max-md:hidden")}>
        {progress}
        {bulkBar}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--studio-text-compact)] text-muted-foreground">
          {selectable ? <label className="flex min-h-9 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-primary" checked={allSelected} disabled={busy || !selectableIds.length} onChange={selectAll} />
            Select all {selectableIds.length}{filtered ? " in this filter" : ""}
          </label> : null}
          <span>{rows.length} {rows.length === 1 ? "update" : "updates"}</span>
          {selectable && review ? <span className="hidden md:inline" id="inbox-keys">j/k move · x select · Enter open or keep · s skip</span> : null}
        </div>
        <ul ref={listRef} className="divide-y rounded-xl border md:max-h-[calc(100dvh-17rem)] md:overflow-y-auto" aria-describedby="inbox-keys">
          {rows.map(row => {
            const isActive = row.id === activeId;
            const isSelected = selected.has(row.id);
            const isUndone = Boolean(row.undoneAt) || undone.has(row.id);
            return <li key={row.id} data-active={isActive || undefined} data-selected={isSelected || undefined} data-testid="inbox-row"
              className={cn("flex items-start gap-1 p-1", isActive && "bg-muted/60", row.id === openId && "bg-secondary")}>
              {selectable ? <label className="flex size-10 shrink-0 cursor-pointer items-center justify-center">
                <input type="checkbox" className="size-4 accent-primary" checked={isSelected} disabled={busy || !rowSelectable(row)}
                  aria-label={`Select: ${row.summary}`}
                  onClick={event => { if (event.shiftKey) { event.preventDefault(); toggle(row.id, true); } }}
                  onChange={() => toggle(row.id)} />
              </label> : <span className="w-2 shrink-0" />}
              <button type="button" ref={node => { if (node) rowRefs.current.set(row.id, node); else rowRefs.current.delete(row.id); }}
                tabIndex={isActive || (!activeId && row === rows[0]) ? 0 : -1} aria-current={row.id === openId ? "true" : undefined}
                className="min-w-0 flex-1 space-y-0.5 rounded-md px-1.5 py-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => open(row.id)} onFocus={() => { if (activeId !== row.id) setActiveId(row.id); }}>
                <span className="block truncate text-[length:var(--studio-text-label)] text-muted-foreground" title={[row.subjectName, ...row.path].join(" › ")}>{[row.subjectName, ...row.path].join(" › ")}</span>
                <span className={cn("block truncate text-[length:var(--studio-text-control)]", isUndone && "line-through")} title={row.summary}>{row.summary}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[length:var(--studio-text-label)] text-muted-foreground">
                  <Badge variant={row.kind === "conflict" ? "destructive" : "secondary"}>{inboxKindLabels[row.kind]}</Badge>
                  {row.sourceTitle ? <span className="min-w-0 max-w-[14rem] truncate" title={row.sourceTitle}>{row.sourceTitle}</span> : null}
                  <time dateTime={row.decidedAt ?? row.createdAt} title={new Date(row.decidedAt ?? row.createdAt).toLocaleString()} suppressHydrationWarning>{ageLabel(row.decidedAt ?? row.createdAt)}</time>
                  {row.unconfirmed ? <span>Unconfirmed</span> : null}
                  {isUndone ? <span>Undone</span> : null}
                </span>
                {errors[row.id] ? <span role="alert" className="block text-[length:var(--studio-text-compact)] text-destructive">{errors[row.id]}</span> : null}
              </button>
            </li>;
          })}
        </ul>
      </section>
      <section aria-label="Update" className={cn("min-w-0 md:sticky md:top-4 md:max-h-[calc(100dvh-6rem)] md:overflow-y-auto", !openRow && "max-md:hidden")}>
        {openRow ? <InboxDetail key={openRow.id} locationId={locationId} row={undone.has(openRow.id) ? { ...openRow, undoneAt: openRow.undoneAt ?? new Date().toISOString() } : openRow} canDecide={canDecide} busy={busy}
          position={`${order.indexOf(openRow.id) + 1} of ${rows.length}`}
          onBack={close}
          onUndo={id => void perform("undo", [id])}
          onDecided={(id, kind) => {
            const gone = new Set([id]);
            const following = nextActive(order, id, gone);
            setRemoved(current => new Set([...current, id]));
            setSelected(current => new Set([...current].filter(item => item !== id)));
            setActiveId(following);
            setNotice(kind === "kept" ? "Kept. Bullets and overviews update on your Mac." : "Skipped.");
            if (desktop() && following) setOpenId(following); else close();
          }} />
          : <div className="hidden rounded-xl border border-dashed p-6 text-center text-[length:var(--studio-text-control)] text-muted-foreground md:block">
            <Inbox className="mx-auto mb-2 size-5" aria-hidden="true" />Open an update to compare the change with what is saved.
          </div>}
      </section>
    </div>
  </div>;
}
