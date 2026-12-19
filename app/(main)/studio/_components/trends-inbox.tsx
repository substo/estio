"use client";

import "./trends-inbox.css";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { FormButton, formButtonClass } from "@/components/form/button";
import { SearchField, SegmentedControl, type Segment } from "@/components/form/controls";
import { EmptyState } from "@/components/form/content";
import { DEFAULT_INBOX_FILTERS, INBOX_SINCE, type InboxFilters, type InboxStateFilter } from "@/lib/studio/trends/inbox-policy";
import type { ContenderDetail, ContenderItem, InboxFacets } from "@/lib/studio/trends/inbox-service";
import type { RecommendationEntry, RecommendationPage } from "@/lib/studio/trends/ranking/recommendations";
import { TrendsPatterns } from "./trends-patterns";
import { TrendsPreferences } from "./trends-preferences";
import {
  explanationDeadline, groupEntries, nextEvidenceDeadline, recommendationPath, stripExpiredEvidence, trendsResultsHref, withoutEvidence,
  type TrendsResultsQuery, type TrendsSegment,
} from "./trends-results";
import { trendsApi } from "./trends-api";
import { TrendsCard } from "./trends-card";
import { TrendsDetailDialog } from "./trends-detail-dialog";
import { TrendsIntakeDialog, type IntakeResult, type SharePrefill } from "./trends-intake-dialog";
import { languageLabel, matchesFilters, platformLabel, stateLabel, trendsDevicesHref } from "./trends-presentation";
import { TrendsTopPicks } from "./trends-top-picks";

const SEGMENTS: readonly Segment<TrendsSegment>[] = [
  { value: "recommended", label: "Recommended" }, { value: "rising", label: "Rising" },
  { value: "latest", label: "Latest" }, { value: "all", label: "All results" },
];
const CHANNEL_SEGMENTS: readonly Segment<TrendsSegment>[] = [
  { value: "recommended", label: "Best recent" }, { value: "latest", label: "Latest" },
];
const FALLBACK = {
  off: "Recommendations are off. Showing Latest.",
  collecting: "There is too little matching history for recommendations. Showing Latest.",
  unavailable: "Current comparison evidence is unavailable. Showing Latest.",
  ready: "",
};
const STATES: readonly Segment<InboxStateFilter>[] = [
  { value: "new", label: "New" }, { value: "shortlisted", label: "Shortlisted" }, { value: "dismissed", label: "Dismissed" },
  { value: "imported", label: "Imported" }, { value: "all", label: "All" },
];
const PLATFORMS = ["instagram", "tiktok", "facebook", "youtube"] as const;
const SINCE_LABELS: Record<string, string> = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" };
const EMPTY_FACETS: InboxFacets = { topics: [], languages: [], markets: [], platforms: [] };
const isDefault = (f: InboxFilters) => f.state === "new" && !f.platform && !f.q && !f.since && !f.topic && !f.language && !f.market;
const merge = <T,>(list: T[], value: T) => (list.includes(value) ? list : [...list, value].sort());

/** Keep the address current without a server render. */
function writeUrl(query: TrendsResultsQuery) {
  window.history.replaceState(null, "", trendsResultsHref(query));
}

function prepare(page: RecommendationPage, query: TrendsResultsQuery): RecommendationPage {
  const topPicks = query.segment === "all" || query.channelRecordId ? [] : groupEntries(page.topPicks);
  const featured = new Set(topPicks.map(entry => entry.item.id));
  return { ...page, topPicks, items: groupEntries(page.items.filter(entry => !featured.has(entry.item.id))) };
}

function replaceReviewedItem(entry: RecommendationEntry, item: ContenderItem): RecommendationEntry {
  const eligible = item.review.state === "new" || item.review.state === "shortlisted";
  return { item, recommendation: eligible ? entry.recommendation : null };
}

export function TrendsInbox({ locationId, locationName, tenantWord, initialQuery, initial, initialError, initialPost, postError, prefill, coverage,
  processingEnabled = false, deviceSettingsAvailable = false }: {
  locationId: string; locationName: string; tenantWord: string;
  initialQuery: TrendsResultsQuery; initial: RecommendationPage | null; initialError?: string | null;
  initialPost?: ContenderItem | null; postError?: string; prefill?: SharePrefill | null; coverage?: ReactNode;
  processingEnabled?: boolean; deviceSettingsAvailable?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState(() => initial ? prepare(initial, initialQuery) : null);
  const [facets, setFacets] = useState(initial?.facets ?? EMPTY_FACETS);
  const [clock, setClock] = useState(Date.now);
  const [evidenceExpired, setEvidenceExpired] = useState(false);
  const [loading, setLoading] = useState<"list" | "more" | null>(null);
  const [listError, setListError] = useState(initialError ?? "");
  const [active, setActive] = useState<ContenderItem | null>(initialPost ?? null);
  const [undo, setUndo] = useState<{ id: string; version: number } | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const [notice, setNotice] = useState(postError ?? "");
  const [addOpen, setAddOpen] = useState(Boolean(prefill));
  const [qText, setQText] = useState(initialQuery.filters.q ?? "");
  const [topicText, setTopicText] = useState(initialQuery.filters.topic ?? "");
  const topicOptionsId = useId();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const request = useRef(0);
  const postRequest = useRef(0);
  const seenSent = useRef(new Set<string>());
  const reviewed = useRef(new Map<string, ContenderItem>());
  const focusAfterAdd = useRef<string | null>(null);
  const prefillOrigin = useRef(prefill ?? null);
  const latest = useRef(query);
  const { filters, segment, channelRecordId } = query;

  // Stage a single local wake-up for the next permission or freshness deadline.
  // Expiry only changes the display. It never requests another page.
  const deadline = nextEvidenceDeadline(page);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setClock(now);
      if (now < deadline) return;
      setPage(current => current ? stripExpiredEvidence(current, now) : null);
      setEvidenceExpired(true);
    }, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [deadline, clock]);

  const focusCard = useCallback((id: string) => {
    const card = [...(root.current?.querySelectorAll<HTMLElement>("button[data-contender-id]") ?? [])].find(node => node.dataset.contenderId === id);
    if (!card) return false;
    card.focus({ preventScroll: true });
    return true;
  }, []);

  const patch = useCallback((updated: ContenderItem) => {
    const replace = (entry: RecommendationEntry) => entry.item.id === updated.id ? replaceReviewedItem(entry, updated) : entry;
    setPage(current => current ? { ...current, items: current.items.map(replace), topPicks: current.topPicks.map(replace) } : current);
    setActive(current => (current?.id === updated.id ? updated : current));
  }, []);

  async function load(next: TrendsResultsQuery, cursor?: string, successNotice = "") {
    const id = ++request.current;
    ++postRequest.current;
    setLoading(cursor ? "more" : "list"); setListError(""); setNotice("");
    if (!cursor) setUndo(null);
    const result = await trendsApi<RecommendationPage>(locationId, recommendationPath(next, cursor));
    if (id !== request.current) return;
    if (!result.ok) {
      // A failure cannot authorize evidence from the earlier response.
      if (result.status === 401 || result.status === 403) {
        setPage(null); setActive(null);
      } else setPage(current => current ? withoutEvidence(current) : null);
      if (cursor && result.status === 409) {
        void load(next, undefined, "Results changed. Trends loaded the current order.");
        return;
      }
      setLoading(null);
      setListError(result.error.replace(/\bLocation\b/g, tenantWord));
      return;
    }
    const nextPage = prepare(result.data, next);
    function reconcile(entry: RecommendationEntry): RecommendationEntry {
      const updated = reviewed.current.get(entry.item.id);
      if (updated && updated.review.version > entry.item.review.version) return replaceReviewedItem(entry, updated);
      return seenSent.current.has(entry.item.id) ? { ...entry, item: { ...entry.item, seen: true } } : entry;
    }
    nextPage.items = nextPage.items.map(reconcile);
    nextPage.topPicks = nextPage.topPicks.map(reconcile);
    const append = cursor && !nextPage.reset;
    setPage(current => {
      if (!current || !append || current.effectiveSort !== nextPage.effectiveSort) return nextPage;
      const incoming = new Set([...nextPage.items, ...nextPage.topPicks].map(entry => entry.item.id));
      // A later page does not reissue the comparison proof for earlier rows.
      const previous = current.items.filter(entry => !incoming.has(entry.item.id)).map(entry => ({ ...entry, recommendation: null }));
      return { ...nextPage, items: [...previous, ...nextPage.items] };
    });
    setClock(Date.now());
    setEvidenceExpired(false);
    setFacets(nextPage.facets);
    setLoading(null);
    if (nextPage.reset) setNotice("Results changed. Trends replaced the earlier list.");
    else if (successNotice) setNotice(successNotice);
  }

  function applyQuery(next: TrendsResultsQuery) {
    latest.current = next;
    setQuery(next); writeUrl(next);
    void load(next);
  }
  function applyFilters(change: Partial<InboxFilters>, resetSearch = false) {
    const current = latest.current;
    if (resetSearch) { setQText(""); setTopicText(""); }
    applyQuery({ ...current, filters: { ...current.filters, ...change } });
  }

  function applyTextFilters() {
    const q = qText.trim() || null;
    const topic = topicText.trim() || null;
    if (q !== latest.current.filters.q || topic !== latest.current.filters.topic) applyFilters({ q, topic });
  }
  useEffect(() => {
    if ((qText.trim() || null) === latest.current.filters.q && (topicText.trim() || null) === latest.current.filters.topic) return;
    const timer = window.setTimeout(applyTextFilters, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qText, topicText]);

  function openItem(item: ContenderItem) {
    setActive(item); setNotice("");
    if (!item.seen && !seenSent.current.has(item.id)) {
      seenSent.current.add(item.id);
      patch({ ...item, seen: true });
      void trendsApi(locationId, "seen", { method: "POST", body: { ids: [item.id] } });
    }
  }

  async function openPost(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    const link = event.currentTarget;
    const sequence = ++postRequest.current;
    const result = await trendsApi<{ contender: ContenderDetail }>(locationId, `contenders/${id}`);
    if (sequence !== postRequest.current || !link.isConnected) return;
    if (!result.ok) {
      setNotice(result.error.replace(/\bLocation\b/g, tenantWord));
      if ([401, 403, 404].includes(result.status)) setPage(current => current ? withoutEvidence(current) : null);
      return;
    }
    opener.current = link;
    openItem(result.data.contender);
  }

  function changed(updated: ContenderItem) {
    reviewed.current.set(updated.id, updated);
    patch(updated);
  }
  function dismissed(updated: ContenderItem) {
    setActive(null); setUndo({ id: updated.id, version: updated.review.version }); setNotice("");
  }

  const evidence = (entry: RecommendationEntry) => entry.recommendation && explanationDeadline(entry.recommendation) > clock ? entry.recommendation : null;
  const items = (page?.items ?? []).map(entry => ({ ...entry, recommendation: evidence(entry) }));
  const picks = segment === "all" || channelRecordId ? [] : (page?.topPicks ?? []).filter(entry => evidence(entry));
  const patterns = (page?.patterns ?? []).filter(pattern => Date.parse(pattern.evidenceExpiresAt) > clock);
  const allEntries = [...items, ...picks];

  async function undoDismiss() {
    if (!undo) return;
    const target = allEntries.find(entry => entry.item.id === undo.id)?.item;
    setUndoPending(true);
    const result = await trendsApi<{ state: string; version: number; item: ContenderItem | null }>(locationId, `contenders/${undo.id}/decision`, {
      method: "POST", body: { action: "restore", expectedVersion: target?.review.version ?? undo.version, reason: null },
    });
    setUndoPending(false);
    const id = undo.id;
    setUndo(null);
    if (result.ok) {
      const updated = result.data.item ?? (target ? { ...target, review: { ...target.review, state: result.data.state as ContenderItem["review"]["state"], version: result.data.version } } : null);
      if (updated) changed(updated);
      setNotice("Dismissal undone.");
    } else if (result.status === 409) {
      if (target && result.current?.state) changed({ ...target, review: { ...target.review, state: result.current.state as ContenderItem["review"]["state"], version: result.current.version } });
      setNotice("A teammate changed this. The latest state is shown.");
    } else setNotice(result.error);
    window.setTimeout(() => {
      if (!focusCard(id)) heading.current?.focus({ preventScroll: true });
    }, 0);
  }

  function added(result: IntakeResult) {
    setAddOpen(false);
    if (prefillOrigin.current) { prefillOrigin.current = null; writeUrl(query); }
    const item = result.item;
    if (result.created && item) {
      setFacets(current => ({
        topics: item.topic ? merge(current.topics, item.topic) : current.topics, languages: item.language ? merge(current.languages, item.language) : current.languages,
        markets: item.market ? merge(current.markets, item.market) : current.markets, platforms: merge(current.platforms, item.platform),
      }));
      if (page?.effectiveSort === "latest" && !channelRecordId && matchesFilters(item, filters)) {
        const entry = { item, recommendation: null };
        setPage(current => current ? { ...current, items: [entry, ...current.items.filter(row => row.item.id !== item.id)] } : current);
        setNotice("Added to the inbox.");
      } else setNotice("Added to the inbox. Open Latest or change your filters to find it.");
      return;
    }
    // Already there: say so, and show the card that holds it when it is loaded.
    if (item) patch(item);
    const loaded = allEntries.some(entry => entry.item.id === result.contenderId);
    setNotice(`Already in the inbox${result.state ? ` (${stateLabel(result.state)})` : ""}.`);
    if (loaded) focusAfterAdd.current = result.contenderId;
  }

  const hasAny = items.length > 0 || facets.platforms.length > 0 || picks.length > 0;
  const effective = page?.effectiveSort ?? "latest";
  const title = segment === "all" ? "All results" : effective === "latest" ? "Latest" : effective === "rising" ? "Rising" : channelRecordId ? "Best recent" : "Recommended";
  const fallback = segment !== "all" && segment !== "latest" && page?.effectiveSort === "latest"
    ? filters.state === "dismissed" || filters.state === "imported"
      ? `Showing Latest for ${filters.state} links.` : FALLBACK[page.rankingStatus]
    : "";
  const expired = Boolean(page && (page.topPicks.some(entry => entry.recommendation && !evidence(entry))
    || page.items.some(entry => entry.recommendation && !evidence(entry))
    || page.patterns.some(pattern => Date.parse(pattern.evidenceExpiresAt) <= clock)));
  const selectedEvidence = allEntries.find(entry => entry.item.id === active?.id)?.recommendation ?? null;
  const openCard = (item: ContenderItem) => { ++postRequest.current; opener.current = null; openItem(item); };
  const showNew = () => { if (!loading) void load(query); };
  const nextCursor = page?.nextCursor;
  const filtered = !isDefault(filters);
  const select = (label: string, value: string, options: [string, string][], onChange: (value: string | null) => void, all: string) =>
    <select aria-label={label} className="fm-field" value={value} onChange={event => onChange(event.target.value || null)}>
      <option value="">{all}</option>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>;
  const withCurrent = (values: string[], current: string | null) => (current && !values.includes(current) ? [...values, current] : values);

  return <div ref={root} className="grid min-w-0 gap-4">
    {channelRecordId ? <div className="trends-actions">
      <Link prefetch={false} href="/studio/library?view=channels" className="fm-link">Watched channels</Link>
      <Link prefetch={false} href="/studio/library?view=trends" className="fm-link">All Trends</Link>
    </div> : null}
    <div className="trends-bar">
      <SegmentedControl label="Results view" options={channelRecordId ? CHANNEL_SEGMENTS : SEGMENTS} value={segment}
        onChange={next => applyQuery({ ...latest.current, segment: next })} className="trends-states" />
      <div className="trends-actions">
        <Link prefetch={false} href="/studio/library?view=channels" className={formButtonClass({ variant: "secondary" })}>Manage channels</Link>
        <TrendsPreferences locationId={locationId} tenantWord={tenantWord} />
        <TrendsIntakeDialog locationId={locationId} locationName={locationName} tenantWord={tenantWord} open={addOpen} prefill={prefillOrigin.current} onResult={added}
          onOpenChange={next => { setAddOpen(next); if (!next && prefillOrigin.current) { prefillOrigin.current = null; writeUrl(query); } }}
          onCloseFocus={event => { const id = focusAfterAdd.current; focusAfterAdd.current = null; if (id && focusCard(id)) event.preventDefault(); }} />
      </div>
    </div>
    <div className="trends-filters" role="group" aria-label="Filters">
      {select("Platform", filters.platform ?? "", PLATFORMS.map(value => [value, platformLabel(value)]), value => applyFilters({ platform: value as InboxFilters["platform"] }), "All platforms")}
      <SearchField label="Creator" className="trends-search" placeholder="Search creators" value={qText} maxLength={80}
        onChange={event => setQText(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); applyTextFilters(); } }} />
      {select(effective === "latest" ? "Added within" : "Published within", filters.since ?? "", INBOX_SINCE.map(value => [value, SINCE_LABELS[value]]), value => applyFilters({ since: value as InboxFilters["since"] }), "Any time")}
      {facets.topics.length || filters.topic || page?.rankingStatus === "ready" || patterns.length ? <>
        <SearchField label="Topic" className="trends-search" placeholder="Search topics" list={topicOptionsId} value={topicText} maxLength={80}
          onChange={event => setTopicText(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); applyTextFilters(); } }} />
        <datalist id={topicOptionsId}>
          {[...new Set([...facets.topics, ...patterns.map(pattern => pattern.topic)])].map(topic => <option key={topic} value={topic} />)}
        </datalist>
      </> : null}
      {facets.languages.length || filters.language ? select("Language", filters.language ?? "", withCurrent(facets.languages, filters.language).map(value => [value, languageLabel(value)]), value => applyFilters({ language: value }), "All languages") : null}
      {facets.markets.length || filters.market ? select("Market", filters.market ?? "", withCurrent(facets.markets, filters.market).map(value => [value, value]), value => applyFilters({ market: value }), "All markets") : null}
      {filtered ? <FormButton variant="ghost" size="sm" onClick={() => applyFilters({ ...DEFAULT_INBOX_FILTERS }, true)}>Clear filters</FormButton> : null}
    </div>
    <SegmentedControl label="Review state" options={STATES} value={filters.state} onChange={state => applyFilters({ state })} className="trends-states" />
    {fallback ? <p className="fm-meta" role="status">{fallback}</p> : null}
    {expired || evidenceExpired ? <p className="fm-meta" role="status">Some comparisons expired. Show new picks or open Latest.</p> : null}
    <TrendsTopPicks picks={picks} onOpen={openCard} />
    <TrendsPatterns patterns={patterns} locationId={locationId} postHref={id => trendsResultsHref(query, id)} onOpen={openPost}
      onReturnFocus={() => heading.current?.focus({ preventScroll: true })}
      onReload={message => {
        setPage(current => current ? { ...current, patterns: [] } : null);
        void load(query, undefined, message);
      }} />
    <div className="trends-heading">
      <h2 className="fm-h3" ref={heading} tabIndex={-1}>{title}</h2>
      <div className="trends-actions">
        {deviceSettingsAvailable ? <Link prefetch={false} className="fm-link" href={trendsDevicesHref}>Trends device settings</Link> : null}
        <FormButton variant="secondary" size="sm" aria-disabled={loading !== null} onClick={showNew}>Show new picks</FormButton>
      </div>
    </div>
    <div role="status" aria-live="polite" className="grid gap-2">
      {undo ? <p className="trends-note"><span>Dismissed.</span><FormButton variant="link" size="sm" loading={undoPending} onClick={() => void undoDismiss()}>Undo</FormButton></p> : null}
      {notice ? <p className="trends-note">{notice}</p> : null}
    </div>
    {listError ? <p className="trends-error" role="alert">{listError} <button type="button" className="fm-link" onClick={showNew}>Try again</button></p> : null}
    {items.length ? <ul className="trends-list" aria-label={`${title} links`} aria-busy={loading === "list" || undefined}>
      {items.map(({ item, recommendation }) => <TrendsCard key={item.id} item={item} recommendation={recommendation} onOpen={openCard} />)}
    </ul> : loading === "list" ? <p className="fm-meta">Loading…</p> : listError ? null : effective !== "latest"
      ? <p className="fm-meta">{picks.length ? "No more matches beyond Top picks." : "No comparisons match this view."} Open Latest to browse recent links.</p>
      : channelRecordId ? <p className="fm-meta">No links from this watched channel match the current filters.</p>
      : !hasAny
      ? <EmptyState title="Paste or share a post link to start your team's inbox" action={<div><FormButton variant="secondary" onClick={() => setAddOpen(true)}>Add your first link</FormButton></div>}>
          Links your team adds appear here to shortlist, dismiss or import. Adding a link starts no monitoring.
        </EmptyState>
      : !filtered
        ? <EmptyState title="You're caught up" action={<div><FormButton variant="secondary" onClick={() => applyFilters({ state: "all" })}>Show all links</FormButton></div>}>
            No new links to review. Shortlisted, dismissed and imported links stay under their own filters.
          </EmptyState>
        : <EmptyState title="No links match these filters" action={<div><FormButton variant="secondary" onClick={() => applyFilters({ ...DEFAULT_INBOX_FILTERS }, true)}>Clear filters</FormButton></div>}>
            Try another state, platform or creator, or clear the filters.
          </EmptyState>}
    {nextCursor ? <div className="trends-footer" style={{ justifyContent: "center" }}><FormButton variant="secondary" loading={loading === "more"} disabled={loading === "list"}
      onClick={() => void load(query, nextCursor)}>Load more</FormButton></div> : null}
    {coverage}
    <TrendsDetailDialog locationId={locationId} tenantWord={tenantWord} processingEnabled={processingEnabled} item={active} recommendation={selectedEvidence} onClose={() => {
      setActive(null);
      if (initialPost) writeUrl(query);
    }} onChange={changed} onDismissed={dismissed}
      onCloseFocus={id => {
        if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        else if (!focusCard(id)) heading.current?.focus({ preventScroll: true });
        return true;
      }} />
  </div>;
}
