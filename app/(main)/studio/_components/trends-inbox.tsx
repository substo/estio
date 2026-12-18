"use client";

import "./trends-inbox.css";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FormButton, formButtonClass } from "@/components/form/button";
import { SearchField, SegmentedControl, type Segment } from "@/components/form/controls";
import { EmptyState } from "@/components/form/content";
import { DEFAULT_INBOX_FILTERS, inboxFilterParams, INBOX_SINCE, type InboxFilters, type InboxStateFilter } from "@/lib/studio/trends/inbox-policy";
import type { ContenderItem, InboxFacets } from "@/lib/studio/trends/inbox-service";
import { trendsApi } from "./trends-api";
import { TrendsCard } from "./trends-card";
import { TrendsDetailDialog } from "./trends-detail-dialog";
import { TrendsIntakeDialog, type IntakeResult, type SharePrefill } from "./trends-intake-dialog";
import { languageLabel, matchesFilters, platformLabel, stateLabel } from "./trends-presentation";
import { TrendsTopPicks } from "./trends-top-picks";

export interface TrendsPage { items: ContenderItem[]; nextCursor: string | null; facets: InboxFacets }
const STATES: readonly Segment<InboxStateFilter>[] = [
  { value: "new", label: "New" }, { value: "shortlisted", label: "Shortlisted" }, { value: "dismissed", label: "Dismissed" },
  { value: "imported", label: "Imported" }, { value: "all", label: "All" },
];
const PLATFORMS = ["instagram", "tiktok", "facebook", "youtube"] as const;
const SINCE_LABELS: Record<string, string> = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" };
const EMPTY_FACETS: InboxFacets = { topics: [], languages: [], markets: [], platforms: [] };
const isDefault = (f: InboxFilters) => f.state === "new" && !f.platform && !f.q && !f.since && !f.topic && !f.language && !f.market;
const merge = <T,>(list: T[], value: T) => (list.includes(value) ? list : [...list, value].sort());

/** Keep the address current without a server render: the page already holds this list. */
function writeUrl(filters: InboxFilters) {
  try {
    const params = inboxFilterParams(filters);
    const query = new URLSearchParams({ view: "trends" });
    params.forEach((value, key) => query.set(key, value));
    window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
  } catch { /* The address is a convenience only. */ }
}

export function TrendsInbox({ locationId, locationName, tenantWord, filters: initialFilters, initial, initialError, prefill, picks, coverage }: {
  locationId: string; locationName: string;
  /** "location" or "brand": the edition's word for the place that owns the inbox. */
  tenantWord: string;
  filters: InboxFilters; initial: TrendsPage | null; initialError?: string | null;
  prefill?: SharePrefill | null;
  /** Never supplied in phase 2: there are no observations to pick from. */
  picks?: ContenderItem[];
  coverage?: ReactNode;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [items, setItems] = useState(initial?.items ?? []);
  const [nextCursor, setNextCursor] = useState(initial?.nextCursor ?? null);
  const [facets, setFacets] = useState(initial?.facets ?? EMPTY_FACETS);
  const [loading, setLoading] = useState<"list" | "more" | null>(null);
  const [listError, setListError] = useState(initialError ?? "");
  const [dirty, setDirty] = useState(false);
  const [active, setActive] = useState<ContenderItem | null>(null);
  const [undo, setUndo] = useState<{ id: string; version: number } | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [addOpen, setAddOpen] = useState(Boolean(prefill));
  const [qText, setQText] = useState(initialFilters.q ?? "");
  const [picksList, setPicksList] = useState(picks ?? []);
  const root = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const seenSent = useRef(new Set<string>());
  const focusAfterAdd = useRef<string | null>(null);
  const prefillOrigin = useRef(prefill ?? null);
  const latest = useRef(filters);
  latest.current = filters;

  const focusCard = useCallback((id: string) => {
    const cards = [...(root.current?.querySelectorAll<HTMLElement>("button[data-contender-id]") ?? [])].filter(node => node.dataset.contenderId === id);
    const card = cards.find(node => node.closest(".trends-list")) ?? cards[0];
    card?.focus();
    return Boolean(card);
  }, []);

  const patch = useCallback((updated: ContenderItem) => {
    const same = (item: ContenderItem) => (item.id === updated.id ? updated : item);
    setItems(list => list.map(same));
    setPicksList(list => list.map(same));
    setActive(current => (current?.id === updated.id ? updated : current));
  }, []);

  async function load(next: InboxFilters) {
    const id = ++request.current;
    setLoading("list"); setListError(""); setNotice(""); setUndo(null);
    const result = await trendsApi<TrendsPage>(locationId, `contenders?${inboxFilterParams(next)}`);
    if (id !== request.current) return;
    setLoading(null);
    if (!result.ok) { setListError(result.error); return; }
    setItems(result.data.items); setNextCursor(result.data.nextCursor); setFacets(result.data.facets); setDirty(false);
  }

  function applyFilters(change: Partial<InboxFilters>, resetSearch = false) {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setFilters(next); writeUrl(next);
    if (resetSearch) setQText("");
    void load(next);
  }

  // Creator search: apply a moment after typing stops. A timeout started by typing is not polling.
  useEffect(() => {
    const wanted = qText.trim() || null;
    if (wanted === (latest.current.q ?? null)) return;
    const timer = window.setTimeout(() => applyFilters({ q: wanted }), 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qText]);

  async function loadMore() {
    if (!nextCursor || loading) return;
    const id = ++request.current;
    setLoading("more");
    const params = inboxFilterParams(filters);
    params.set("cursor", nextCursor);
    const result = await trendsApi<TrendsPage>(locationId, `contenders?${params}`);
    if (id !== request.current) return;
    setLoading(null);
    if (!result.ok) { setListError(result.error); return; }
    setItems(list => { const known = new Set(list.map(item => item.id)); return [...list, ...result.data.items.filter(item => !known.has(item.id))]; });
    setNextCursor(result.data.nextCursor); setFacets(result.data.facets);
  }

  function openItem(item: ContenderItem) {
    setActive(item); setNotice("");
    if (!item.seen && !seenSent.current.has(item.id)) {
      seenSent.current.add(item.id);
      const seen = { ...item, seen: true };
      patch(seen); setActive(seen);
      void trendsApi(locationId, "seen", { method: "POST", body: { ids: [item.id] } });
    }
  }

  function changed(updated: ContenderItem) { patch(updated); setDirty(true); }
  function dismissed(updated: ContenderItem) {
    setActive(null); setUndo({ id: updated.id, version: updated.review.version }); setNotice("");
  }
  async function undoDismiss() {
    if (!undo) return;
    const target = items.find(item => item.id === undo.id) ?? picksList.find(item => item.id === undo.id);
    setUndoPending(true);
    const result = await trendsApi<{ state: string; version: number; item: ContenderItem | null }>(locationId, `contenders/${undo.id}/decision`, {
      method: "POST", body: { action: "restore", expectedVersion: target?.review.version ?? undo.version, reason: null },
    });
    setUndoPending(false);
    const id = undo.id;
    setUndo(null);
    if (result.ok) {
      const updated = result.data.item ?? (target ? { ...target, review: { ...target.review, state: result.data.state as ContenderItem["review"]["state"], version: result.data.version } } : null);
      if (updated) patch(updated);
      setDirty(true); setNotice("Dismissal undone.");
    } else if (result.status === 409) {
      if (target && result.current?.state) patch({ ...target, review: { ...target.review, state: result.current.state as ContenderItem["review"]["state"], version: result.current.version } });
      setDirty(true); setNotice("A teammate changed this. The latest state is shown.");
    } else setNotice(result.error);
    window.setTimeout(() => focusCard(id), 0);
  }

  function added(result: IntakeResult) {
    setAddOpen(false);
    if (prefillOrigin.current) { prefillOrigin.current = null; writeUrl(filters); }
    const item = result.item;
    if (result.created && item) {
      setFacets(current => ({
        topics: item.topic ? merge(current.topics, item.topic) : current.topics, languages: item.language ? merge(current.languages, item.language) : current.languages,
        markets: item.market ? merge(current.markets, item.market) : current.markets, platforms: merge(current.platforms, item.platform),
      }));
      if (matchesFilters(item, filters)) { setItems(list => [item, ...list.filter(entry => entry.id !== item.id)]); setNotice("Added to the inbox."); }
      else setNotice("Added to the inbox. Your current filters hide it.");
      return;
    }
    // Already there: say so, and show the card that holds it when it is loaded.
    if (item) patch(item);
    const loaded = items.some(entry => entry.id === result.contenderId);
    setNotice(`Already in the inbox${result.state ? ` (${stateLabel(result.state)})` : ""}.`);
    if (loaded) focusAfterAdd.current = result.contenderId;
  }

  const hasAny = items.length > 0 || facets.platforms.length > 0 || picksList.length > 0;
  const filtered = !isDefault(filters);
  const select = (label: string, value: string, options: [string, string][], onChange: (value: string | null) => void, all: string) =>
    <select aria-label={label} className="fm-field" value={value} onChange={event => onChange(event.target.value || null)}>
      <option value="">{all}</option>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>;
  const withCurrent = (values: string[], current: string | null) => (current && !values.includes(current) ? [...values, current] : values);

  return <div ref={root} className="grid gap-4">
    <div className="trends-bar">
      <SegmentedControl label="Review state" options={STATES} value={filters.state} onChange={state => applyFilters({ state })} className="trends-states" />
      <div className="trends-actions">
        <Link href="/studio/library?view=channels" className={formButtonClass({ variant: "secondary" })}>Manage channels</Link>
        <TrendsIntakeDialog locationId={locationId} locationName={locationName} tenantWord={tenantWord} open={addOpen} prefill={prefillOrigin.current} onResult={added}
          onOpenChange={next => { setAddOpen(next); if (!next && prefillOrigin.current) { prefillOrigin.current = null; writeUrl(filters); } }}
          onCloseFocus={event => { const id = focusAfterAdd.current; focusAfterAdd.current = null; if (id && focusCard(id)) event.preventDefault(); }} />
      </div>
    </div>
    {coverage}
    <TrendsTopPicks picks={picksList} onOpen={openItem} />
    <div className="trends-filters" role="group" aria-label="Filters">
      {select("Platform", filters.platform ?? "", PLATFORMS.map(value => [value, platformLabel(value)]), value => applyFilters({ platform: value as InboxFilters["platform"] }), "All platforms")}
      <SearchField label="Creator" className="trends-search" placeholder="Search creators" value={qText} maxLength={80}
        onChange={event => setQText(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); const wanted = qText.trim() || null; if (wanted !== latest.current.q) applyFilters({ q: wanted }); } }} />
      {select("Added within", filters.since ?? "", INBOX_SINCE.map(value => [value, SINCE_LABELS[value]]), value => applyFilters({ since: value as InboxFilters["since"] }), "Any time")}
      {facets.topics.length || filters.topic ? select("Topic", filters.topic ?? "", withCurrent(facets.topics, filters.topic).map(value => [value, value]), value => applyFilters({ topic: value }), "All topics") : null}
      {facets.languages.length || filters.language ? select("Language", filters.language ?? "", withCurrent(facets.languages, filters.language).map(value => [value, languageLabel(value)]), value => applyFilters({ language: value }), "All languages") : null}
      {facets.markets.length || filters.market ? select("Market", filters.market ?? "", withCurrent(facets.markets, filters.market).map(value => [value, value]), value => applyFilters({ market: value }), "All markets") : null}
      {filtered ? <FormButton variant="ghost" size="sm" onClick={() => applyFilters({ ...DEFAULT_INBOX_FILTERS }, true)}>Clear filters</FormButton> : null}
    </div>
    <div className="trends-heading">
      <h2 className="fm-h3">Latest</h2>
      {dirty ? <FormButton variant="secondary" size="sm" loading={loading === "list"} onClick={() => void load(filters)}>Show updated list</FormButton> : null}
    </div>
    <div role="status" aria-live="polite" className="grid gap-2">
      {undo ? <p className="trends-note"><span>Dismissed.</span><FormButton variant="link" size="sm" loading={undoPending} onClick={() => void undoDismiss()}>Undo</FormButton></p> : null}
      {notice ? <p className="trends-note">{notice}</p> : null}
    </div>
    {listError ? <p className="trends-error" role="alert">{listError} <button type="button" className="fm-link" onClick={() => void load(filters)}>Try again</button></p> : null}
    {items.length ? <ul className="trends-list" aria-label="Latest links" aria-busy={loading === "list" || undefined}>
      {items.map(item => <TrendsCard key={item.id} item={item} onOpen={openItem} />)}
    </ul> : loading === "list" ? <p className="fm-meta">Loading…</p> : listError ? null : !hasAny
      ? <EmptyState title="Paste or share a post link to start your team's inbox" action={<div><FormButton variant="secondary" onClick={() => setAddOpen(true)}>Add your first link</FormButton></div>}>
          Links your team adds appear here to shortlist, dismiss or import. Nothing is fetched or monitored.
        </EmptyState>
      : !filtered
        ? <EmptyState title="You're caught up" action={<div><FormButton variant="secondary" onClick={() => applyFilters({ state: "all" })}>Show all links</FormButton></div>}>
            No new links to review. Shortlisted, dismissed and imported links stay under their own filters.
          </EmptyState>
        : <EmptyState title="No links match these filters" action={<div><FormButton variant="secondary" onClick={() => applyFilters({ ...DEFAULT_INBOX_FILTERS }, true)}>Clear filters</FormButton></div>}>
            Try another state, platform or creator, or clear the filters.
          </EmptyState>}
    {nextCursor ? <div className="trends-footer" style={{ justifyContent: "center" }}><FormButton variant="secondary" loading={loading === "more"} onClick={() => void loadMore()}>Load more</FormButton></div> : null}
    <TrendsDetailDialog locationId={locationId} item={active} onClose={() => setActive(null)} onChange={changed} onDismissed={dismissed} onCloseFocus={focusCard} />
  </div>;
}
