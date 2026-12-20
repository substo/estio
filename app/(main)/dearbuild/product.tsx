"use client";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { matches, applyFilters, areas, defaultFilters, kindWords, statusWords, statuses, type Feature, type Filters, type Kind, type ProductMap, type Status } from "@/lib/build/features";
import { undescribed, type Profile } from "@/lib/build/contract";
import { activePage, removedSource } from "@/lib/build/pages";
import { suggestedReferences } from "@/lib/build/watch-suggestions";
import type { WorkspaceNode as MapNode } from "@/lib/build/workspace-view";
import type { Release } from "@/lib/build/release";
import { Chevron, Dot, StoryView, WorkItem, type Job } from "./progress";
import type { ProductNavigation } from "./product-navigation";
import { useIdentity } from "./identity-session";
import { IdentityAction } from "./product-identity";
import { ProductMemory, type ProductMemorySession } from "./product-memory";
import { ProductOverview } from "./product-overview";
import { FiledComments } from "./filed-comments";
import { PublicationSummaryView, type PublicationSummaryReader } from "./publication-summary";
import { BehaviorComparisonAction } from "./behavior-comparison";
import { useBehaviorComparisonReader, type BehaviorComparisonReader, type BehaviorComparisonSession } from "./behavior-comparison-reader";
import { btn, solid, field, label } from "./ui";
import { selectTalkSubject, type TalkSelection } from "./talk-selection";

type Edge = { fromId: string; toId: string; kind: string };
type Send = (command: unknown) => Promise<boolean>;

const linkMessage = {
  pending: "Checking Product link…",
  invalid: "Invalid Product link. Check the original link or name.",
  unavailable: "Product link temporarily unavailable.",
  changed: "The workspace changed. Check the link again after refresh.",
  "choose-app": "Choose an app to continue.",
  review: "This Product link needs review. Check the record before continuing.",
  unknown: "No matching Product record found.",
  filtered: "This record is outside the current filters. Adjust the filters and try again.",
};

const pill = (_on: boolean) => "fm-chip";
const select = "fm-field !w-auto";
const kindPlural: Record<Kind, string> = { feature: "Features", page: "Pages", process: "Background processes", technology: "Technologies" };
const entryKind = (f: Feature) => f.storyKey ? "Work by story" : kindWords[f.kind];
const statusText: Record<Status, string> = { idea: "text-muted-foreground", doing: "text-form-notice", done: "text-form-accent" };
/** Bookkeeping prefixes ("Idea:", "Owner clarified scope …:") removed from record text. */
const clean = (text: string) => { const p = /^([^:.]{0,90}):\s+/.exec(text.trim()); return (p && /\b(idea|owner|retain|note|scope|correction)\b/i.test(p[1]) ? text.trim().slice(p[0].length) : text.trim()).replace(/^[a-z]/, c => c.toUpperCase()); };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The product, one list: features, pages with work, background processes and technologies, each once, with its status.
 * Done is hidden until asked for. A row opens to its story, its work and what it is linked to. See lib/build/features.ts.
 */
type TalkLink = { talkOf: (job: Job) => { id: string; title: string } | null; jobNeedsSubjectReview: (job: Job) => boolean; openTalk: (id: string) => void };
type Ask = (text: string, selection?: TalkSelection) => void;
export function ProductList({ map, jobs, nodes, release, profiles, busy, send, ask, navigation, memory, talkOf, jobNeedsSubjectReview, openTalk, readPublicationSummary, behaviorComparisonReader }: { map: ProductMap; jobs: Job[]; nodes: MapNode[]; release: Release | null; profiles: Profile[]; busy: boolean; send: Send; ask: Ask; navigation: ProductNavigation; memory: ProductMemorySession; readPublicationSummary?: PublicationSummaryReader; behaviorComparisonReader?: BehaviorComparisonReader } & TalkLink) {
  const { filters, changeFilters, chooseApp, target, followEntry, cancel, findName, retry } = navigation;
  const comparison = useBehaviorComparisonReader(behaviorComparisonReader);
  const identity = useIdentity();
  const noticeText = identity.disabled ? "Product naming is unavailable." : identity.message;
  const notice = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (noticeText && document.activeElement === document.body) notice.current?.focus();
  }, [noticeText]);
  const { setActive } = memory;
  useLayoutEffect(() => { setActive(null); }, [filters, target, setActive]);
  const commentsNavigation = useMemo(() => Symbol(), [filters, target]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const selected = target?.kind === "entry" ? target : null;
  const expanded = (id: string) => open.has(id) || selected?.entry.id === id;
  const { shown, counts } = useMemo(() => applyFilters(map.features, filters), [map, filters]);
  const set = (patch: Partial<Filters>) => changeFilters({ ...filters, ...patch });
  const toggle = (id: string) => {
    cancel();
    setActive(null);
    const next = new Set(open);
    if (expanded(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };
  const filtered = !!(filters.q || filters.area || filters.app || filters.kind || filters.tech);
  const jobById = useMemo(() => new Map(jobs.map(j => [j.id, j])), [jobs]);
  const nodeById = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  useLayoutEffect(() => {
    if (!target || target.kind === "pending") return;
    const element = document.querySelector<HTMLElement>("[data-product-destination]");
    const group = element?.closest("details");
    if (group) group.open = true;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "center" });
  }, [target]);
  const [confirmed, setConfirmed] = useState<{ id: string; revision: number }>();
  useLayoutEffect(() => {
    const { saved } = identity;
    if (!saved) return;
    identity.setSaved(null);
    const entry = map.byId.get(saved.id);
    if (nodes !== saved.nodes || !entry || entry.nodeId !== saved.id || map.features.filter(f => f.id === saved.id).length !== 1) return;
    // Open the returned row from this refresh only. This is a local expansion,
    // never a name lookup, link redirect or optimistic change to the map.
    const visible = matches(entry, filters) ? filters : {
      app: filters.app && matches(entry, { app: filters.app }) ? filters.app : undefined,
    };
    changeFilters({ ...visible, statuses: filters.statuses.includes(entry.status) ? filters.statuses : [...filters.statuses, entry.status] });
    if (location.hash) history.pushState(null, "", location.pathname + location.search);
    setOpen(previous => new Set([...previous, entry.id]));
    setConfirmed({ id: entry.id, revision: saved.revision });
  }, [identity, nodes, map, filters, changeFilters]);
  useLayoutEffect(() => {
    if (!confirmed) return;
    const element = document.getElementById("identity-confirmed");
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "center" });
  }, [confirmed]);
  const doneHidden = !filters.statuses.includes("done");

  return <section aria-labelledby="product-heading" className="space-y-3" onClickCapture={event => {
    // Product's read-only dialogs preserve any open identity draft.
    if (event.target instanceof Element && event.currentTarget.contains(event.target) &&
        !event.target.closest("[data-filed-comments], [data-publication-summary], [data-behavior-comparison]")) identity.leaveEditor(event);
  }}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="product-heading" tabIndex={-1} className={label}>Product</h2>
      <IdentityAction />
    </div>
    {noticeText && <p ref={notice} tabIndex={-1} role="alert" className="text-sm">{noticeText}</p>}
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex min-w-0 basis-full flex-wrap items-center gap-2 sm:basis-52 sm:grow" onSubmit={e => {
          e.preventDefault();
          if (filters.q?.trim() && filters.q.length <= 160) findName();
        }}>
          <input type="search" value={filters.q ?? ""} onChange={e => set({ q: e.target.value })}
            placeholder="Search" aria-label="Search features, pages and technologies"
            className="fm-field !min-w-32 flex-1" />
          {filters.q?.trim() && <button className={btn} disabled={filters.q.length > 160}>Find former name</button>}
        </form>
        <select aria-label="App" className={select} value={filters.app ?? ""} onChange={e => chooseApp((e.target.value || undefined) as Filters["app"])}>
          <option value="">Both apps</option><option value="estio">Estio</option><option value="substo">Substo</option></select>
        <select aria-label="Kind" className={select} value={filters.kind ?? ""} onChange={e => set({ kind: (e.target.value || undefined) as Kind | undefined })}>
          <option value="">Any kind</option>{(Object.keys(kindPlural) as Kind[]).map(k => <option key={k} value={k}>{kindPlural[k]}</option>)}</select>
        <select aria-label="Technology" className={select} value={filters.tech ?? ""} onChange={e => set({ tech: e.target.value || undefined })}>
          <option value="">Any technology</option>{map.technologies.map(t => <option key={t}>{t}</option>)}</select>
        {readPublicationSummary && <PublicationSummaryView read={readPublicationSummary} />}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label="Status" className="flex flex-wrap gap-1.5">{statuses.map(s => { const on = filters.statuses.includes(s);
          return <button key={s} aria-pressed={on} className={pill(on)} onClick={() => set({ statuses: on ? filters.statuses.filter(x => x !== s) : [...filters.statuses, s] })}>
            <Dot status={s} />{statusWords[s]}<span className="tabular-nums text-muted-foreground">{counts[s]}</span></button>; })}</div>
        <span aria-hidden className="hidden h-5 w-px bg-form-line sm:block" />
        <div role="group" aria-label="Area" className="flex flex-wrap gap-1.5">
          {[undefined, ...areas].map(a => <button key={a ?? "all"} aria-pressed={filters.area === a} className={pill(filters.area === a)} onClick={() => set({ area: a })}>{a ?? "All areas"}</button>)}
        </div>
        {filtered && <button className="px-1 text-sm text-muted-foreground underline underline-offset-2" onClick={() => changeFilters({ statuses: filters.statuses })}>Clear</button>}
      </div>
    </div>

    {target && target.kind !== "entry" && <div role="status" tabIndex={-1} data-product-destination=""
      className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      {target.kind === "summary" ? <div className="min-w-0">
        <h3 className="font-medium">{target.job.title}</h3>
        <p>Task {target.job.id} · {target.job.state === "revoked" ? "Dropped" : target.job.state} · Read only</p>
        {target.job.state !== "revoked" && <p className="text-muted-foreground">This task is outside the current list.</p>}
      </div> : <p>{linkMessage[target.kind]}</p>}
      {target.kind === "choose-app" && <>
        <button className={btn} onClick={() => chooseApp("estio")}>Estio</button>
        <button className={btn} onClick={() => chooseApp("substo")}>Substo</button>
      </>}
      {(target.kind === "filtered" || (target.kind === "unknown" && filters.app)) && <button className={btn} onClick={navigation.retryUnfiltered}>Clear filters and retry</button>}
      {(target.kind === "unavailable" || target.kind === "changed") && <button className={btn} onClick={retry}>Retry link</button>}
    </div>}

    {!map.features.length ? <p className="rounded-xl bg-form-soft p-6 text-center text-sm text-muted-foreground">Nothing here yet. {nodes.some(activePage) && !identity.disabled
        ? <>Open a page under The app to describe its first feature. <button className="underline" onClick={() => document.getElementById("app-heading")?.focus()}>Browse pages</button></>
        : "The Mac maps the code when it connects. New ideas start in Talk."}</p>
      : !shown.length ? <div className="space-y-2 rounded-xl bg-form-soft p-6 text-center text-sm">
        <p>Nothing matches{filtered ? " these filters" : ""}.</p>
        <div className="flex flex-wrap justify-center gap-2">
          {filtered && <button className={btn} onClick={() => changeFilters({ statuses: filters.statuses })}>Clear filters</button>}
          {doneHidden && counts.done > 0 && <button className={btn} onClick={() => set({ statuses: [...filters.statuses, "done"] })}>Show done · {counts.done}</button>}
          {!filtered && !filters.statuses.length && <button className={btn} onClick={() => changeFilters(defaultFilters)}>Show what&apos;s open</button>}
        </div></div>
      : <ul className="divide-y divide-form-line overflow-hidden rounded-xl bg-form-soft">{shown.map(f => <li key={f.id} id={`item-${f.id}`} className="scroll-mt-24">
        <button data-product-destination={selected?.entry.id === f.id && !selected.jobId ? "" : undefined}
          onClick={() => toggle(f.id)} aria-expanded={expanded(f.id)} aria-controls={`detail-${f.id}`}
          className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
          <Dot status={f.status} className="mt-[7px]" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline gap-x-2"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{f.name}</span>
              <span className="text-xs text-muted-foreground">{entryKind(f)}{f.kind !== "technology" ? ` · ${f.areas.join(", ")}` : ""}</span></span>
            {f.summary && !expanded(f.id) && <span className="mt-0.5 block truncate text-sm text-muted-foreground">{f.summary}</span>}
          </span>
          <span className={`mt-0.5 hidden shrink-0 text-xs font-medium sm:block ${statusText[f.status]}`}>{statusWords[f.status]}</span>
          <span className="sr-only sm:hidden">{statusWords[f.status]}</span>
          <Chevron open={expanded(f.id)} />
        </button>
        {expanded(f.id) && <div id={`detail-${f.id}`} onClickCapture={target?.kind === "pending" ? cancel : undefined}>
          {confirmed?.id === f.id && confirmed.revision === nodeById.get(f.id)?.revision &&
            <p id="identity-confirmed" role="status" tabIndex={-1} className="px-4 pb-2 text-sm text-form-accent [overflow-wrap:anywhere] sm:pl-[2.6rem]">
              Confirmed {f.name}. You can record feedback or open Talk.
            </p>}
          <Detail f={f} map={map} jobById={jobById} nodeById={nodeById} release={release} profiles={profiles} busy={busy} send={send} ask={ask} edition={filters.app} memory={memory} commentsNavigation={commentsNavigation} talkOf={talkOf} jobNeedsSubjectReview={jobNeedsSubjectReview} openTalk={openTalk} openJob={selected?.entry.id === f.id ? selected.jobId : undefined}
          reveal={followEntry} openVerifiedJob={id => navigation.follow({ kind: "job", id })}
          comparison={comparison?.subjectId === f.id ? comparison : undefined}
          byTech={t => { changeFilters({ ...defaultFilters, app: filters.app, tech: t }); document.getElementById("product-heading")?.scrollIntoView({ behavior: "smooth" }); }} /></div>}
      </li>)}</ul>}
    {!!shown.length && doneHidden && counts.done > 0 && <button className="text-sm text-muted-foreground underline underline-offset-2" onClick={() => set({ statuses: [...filters.statuses, "done"] })}>Show done · {counts.done}</button>}
  </section>;
}

function Group({ title, count, children, open }: { title: string; count?: number; children: ReactNode; open?: boolean }) {
  return <details open={open} className="group">
    <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
      <svg aria-hidden viewBox="0 0 20 20" className="h-3.5 w-3.5 text-muted-foreground transition-transform group-open:rotate-90"><path d="M7.5 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {title}{count !== undefined && <span className="font-normal text-muted-foreground">{count}</span>}</summary>
    <div className="mt-1.5 pl-5">{children}</div>
  </details>;
}
function Links({ items, reveal }: { items: Feature[]; reveal: (entry: Feature) => void }) {
  return <ul className="space-y-0.5">{items.map(x => <li key={x.id}><button onClick={() => reveal(x)} className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted/60">
    <Dot status={x.status} className="mt-1.5" /><span className="min-w-0"><span>{x.name}</span>{x.summary && <span className="block truncate text-xs text-muted-foreground">{x.summary}</span>}</span></button></li>)}</ul>;
}

/** An opened entry: its story, then its work, pages, processes, related features and technologies; files last. */
function Detail({ f, map, jobById, nodeById, release, profiles, busy, send, ask, edition, memory, commentsNavigation, comparison, reveal, byTech, talkOf, jobNeedsSubjectReview, openTalk, openJob, openVerifiedJob }: { f: Feature; map: ProductMap; jobById: Map<string, Job>; nodeById: Map<string, MapNode>; release: Release | null; profiles: Profile[]; busy: boolean; send: Send; ask: Ask; edition: Filters["app"]; memory: ProductMemorySession; commentsNavigation: symbol; comparison?: BehaviorComparisonSession; reveal: (entry: Feature) => void; byTech: (t: string) => void; openVerifiedJob: (id: string) => void } & TalkLink & { openJob?: string }) {
  const node = f.nodeId ? nodeById.get(f.nodeId) : undefined;
  const work = f.jobIds.map(id => jobById.get(id)).filter((j): j is Job => !!j && j.state !== "revoked");
  const pages = f.pageIds.map(id => nodeById.get(id)).filter((n): n is MapNode => !!n);
  const get = (ids: string[]) => ids.map(id => map.byId.get(id)).filter((x): x is Feature => !!x);
  const history = [...map.history].filter(([, h]) => h.entryIds.includes(f.id));
  const usedBy = f.kind === "process" ? map.features.filter(x => x.processIds.includes(f.id)) : f.kind === "technology" ? map.features.filter(x => x.kind !== "technology" && x.kind !== "process" && x.tech.includes(f.name)) : [];
  const described = node && node.spec.kind === "feature" ? clean(node.spec.purpose) : node && node.spec.purpose !== undescribed ? node.spec.purpose : null;
  return <div className="space-y-4 pb-5 pl-4 pr-5 [overflow-wrap:anywhere] sm:pl-[2.6rem]">
    {f.story ? <StoryView story={f.story} /> : <p className="text-sm leading-relaxed">{described ?? (f.kind === "page" ? "This page isn't described yet. The daily review describes pages one at a time." : f.summary)}</p>}
    {node?.id === f.id && node.spec.kind === f.kind &&
      <div className="space-y-2">
        <ProductOverview node={node} app={edition} session={memory} openJob={openVerifiedJob} />
        {node.spec.kind === "feature" && node.spec.primaryArea === "Studio" &&
          <>
            <FiledComments node={node} app={edition} session={memory} navigation={commentsNavigation} />
            {comparison && <BehaviorComparisonAction node={node} app={edition} session={comparison} navigation={commentsNavigation} />}
          </>}
      </div>}
    {f.tech.length > 0 && f.kind !== "technology" && <div className="flex flex-wrap items-center gap-1.5 text-sm"><span className="text-xs text-muted-foreground">Uses</span>
      {f.tech.map(t => <button key={t} onClick={() => byTech(t)} className="rounded-full bg-muted px-2.5 py-0.5 text-xs hover:bg-muted/70" title={`Show everything that uses ${t}`}>{t}</button>)}</div>}
    <div className="space-y-2.5">
      {work.length > 0 && <Group title="Work" count={work.length} open={work.length <= 4 || work.some(j => j.id === openJob)}>
        <ul className="-ml-2 space-y-0.5">{work.map(j => <WorkItem key={openJob === j.id ? "!" + j.id : j.id} job={j} sameStory={!!f.story && (j.checkpoint as { story?: { updatedAt?: string } } | null)?.story?.updatedAt === f.story.updatedAt} profiles={profiles} release={release} busy={busy} send={send} talk={talkOf(j)} subjectReview={jobNeedsSubjectReview(j)} openTalk={openTalk} opened={openJob === j.id} />)}</ul></Group>}
      {history.map(([id, h]) => <p key={id} className="break-words text-sm text-muted-foreground">
        {nodeById.get(h.previousId)?.spec.name} moved from {nodeById.get(h.previousId)?.spec.route} to{" "}
        <a className="underline" href={nodeById.get(id)?.spec.route}>{nodeById.get(id)?.spec.route}</a>.
      </p>)}
      {f.relatedIds.length > 0 && <Group title={f.kind === "feature" && f.nodeId ? "Other features on these pages" : "Features here"} count={f.relatedIds.length}><Links items={get(f.relatedIds)} reveal={reveal} /></Group>}
      {usedBy.length > 0 && <Group title="Used by" count={usedBy.length}><Links items={usedBy} reveal={reveal} /></Group>}
      {pages.length > 0 && f.kind !== "page" && <Group title="Pages" count={pages.length}><ul className="space-y-1 text-sm">{pages.map(p => <li key={p.id}>{p.spec.section} › {p.spec.name}<span className="ml-2 font-mono text-xs text-muted-foreground">{p.spec.route}</span></li>)}</ul></Group>}
      {f.processIds.length > 0 && <Group title="Background processes" count={f.processIds.length}><Links items={get(f.processIds)} reveal={reveal} /></Group>}
      {(f.files.length > 0 || node) && <Group title="Files and record" count={f.files.length || undefined}>
        <div className="space-y-2 text-xs text-muted-foreground">
          {f.kind === "page" && node?.spec.route && <p>Address: <span className="font-mono">{node.spec.route}</span></p>}
          {node?.spec.kind === "feature" && node.spec.observed && <p className="whitespace-pre-line">{node.spec.observed}</p>}
          <ul className="space-y-0.5 break-all font-mono">{f.files.slice(0, 40).map(p => <li key={p}>{p}</li>)}</ul>
          {f.files.length > 40 && <p>and {f.files.length - 40} more</p>}
          <p>Record {f.id}</p>
        </div></Group>}
    </div>
    {node && ((node.id === f.id && node.spec.kind === f.kind) || (f.kind === "page" && activePage(node))) && <IdentityAction node={node} />}
    <button className={btn} onClick={() => {
      memory.setActive(null);
      const selection = node?.id === f.id && node.spec.kind === f.kind ? selectTalkSubject(node, edition) : undefined;
      ask(`About "${f.name}" (${entryKind(f).toLowerCase()}): `, selection);
    }}>Ask or change something</button>
    {node?.id === f.id && node.spec.kind === f.kind && <ProductMemory node={node} app={edition} session={memory} />}
  </div>;
}

const sections = ["CRM", "Studio", "Public website", "Platform admin", "DearBuild", "Account & onboarding"];
/** The app as users see it: section › page › features. Names only; addresses and details when a page is opened. */
export function AppMap({ map, nodes, edges, busy, send, ask, reveal }: { map: ProductMap; nodes: MapNode[]; edges: Edge[]; busy: boolean; send: Send; ask: (text: string) => void; reveal: (entry: Feature) => void }) {
  const identity = useIdentity();
  const [section, setSection] = useState<string | null>(null), [page, setPage] = useState<string | null>(null);
  const pages = useMemo(() => nodes.filter(activePage).sort((a, b) => a.spec.name.localeCompare(b.spec.name)), [nodes]);
  // Work on a page: entries whose work reaches into the page itself (not just a shared folder above it).
  const workOn = useMemo(() => { const m = new Map<string, Feature[]>(); for (const f of map.features) for (const p of f.workPageIds) m.set(p, [...(m.get(p) ?? []), f]); return m; }, [map]);
  return <section aria-labelledby="app-heading" className="space-y-3" onClickCapture={identity.leaveEditor}>
    <h2 id="app-heading" tabIndex={-1} className={label}>The app</h2>
    <ul className="divide-y divide-form-line overflow-hidden rounded-xl bg-form-soft">{sections.map(s => { const list = pages.filter(p => p.spec.section === s), isOpen = section === s;
      const doing = list.filter(p => workOn.get(p.id)?.some(f => f.status === "doing")).length;
      return <li key={s}>
        <button onClick={() => { setSection(isOpen ? null : s); setPage(null); }} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
          <span className="flex-1 font-medium">{s}</span>
          <span className="text-xs text-muted-foreground">{plural(list.length, "page")}{doing ? ` · ${doing} in work` : ""}</span><Chevron open={isOpen} />
        </button>
        {isOpen && <ul className="border-t bg-muted/20 py-1">{list.map(p => { const features = map.featuresOfPage.get(p.id) ?? [], here = workOn.get(p.id) ?? [], pOpen = page === p.id;
          const status = here.some(f => f.status === "doing") ? "doing" : null;
          return <li key={p.id}>
            <button onClick={() => setPage(pOpen ? null : p.id)} aria-expanded={pOpen} className="flex w-full items-center gap-3 py-2.5 pl-8 pr-4 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none">
              <span className="flex-1">{p.spec.name}</span>
              {features.length > 0 && <span className="text-xs text-muted-foreground">{plural(features.length, "feature")}</span>}
              {status && <span className="inline-flex items-center gap-1.5 text-xs text-form-notice"><Dot status="doing" />in work</span>}
              {!!p.spec.draft && <span className="text-xs text-form-accent">description to confirm</span>}
              <Chevron open={pOpen} />
            </button>
            {pOpen && <PageDetail page={p} map={map} features={features.map(id => map.byId.get(id)!).filter(Boolean)} work={here} nodes={nodes} edges={edges} ask={ask} reveal={reveal} />}
          </li>; })}
          {!list.length && <li className="py-2.5 pl-8 pr-4 text-sm text-muted-foreground">No pages in this section yet.</li>}
        </ul>}
      </li>; })}</ul>
    <Watching nodes={nodes} edges={edges} busy={busy} send={send} />
  </section>;
}
function PageDetail({ page, map, features, work, nodes, edges, ask, reveal }: { page: MapNode; map: ProductMap; features: Feature[]; work: Feature[]; nodes: MapNode[]; edges: Edge[]; ask: (text: string) => void; reveal: (entry: Feature) => void }) {
  const linked = (kind: string, from: boolean, id = page.id) => edges.filter(e => e.kind === kind && (from ? e.fromId === id : e.toId === id)).map(e => nodes.find(n => n.id === (from ? e.toId : e.fromId))).filter((n): n is MapNode => !!n);
  const contained = new Set(linked("contains", true).map(n => n.id));
  const records = features.filter(f => contained.has(f.id));
  const possible = features.filter(f => !contained.has(f.id));
  const rules = linked("governed-by", true), refs = linked("inspires", false);
  const history = map.history.get(page.id);
  const old = history && nodes.find(n => n.id === history.previousId);
  const oldLinks = old ? [...linked("governed-by", true, old.id), ...linked("inspires", false, old.id)] : [];
  const described = page.spec.purpose !== undescribed;
  return <div className="space-y-3 pb-4 pl-8 pr-5 pt-1 text-sm [overflow-wrap:anywhere]">
    <p className={described ? "leading-relaxed" : "text-muted-foreground"}>{described ? page.spec.purpose : "Not described yet. The daily review describes pages one at a time, or ask about it below."}</p>
    {described && page.spec.journey && !/^Not /.test(page.spec.journey) && <p className="text-muted-foreground">{page.spec.journey}</p>}
    {records.length > 0 && <div><p className="mb-1 text-xs font-semibold text-muted-foreground">Features</p><Links items={records} reveal={reveal} /></div>}
    {possible.length > 0 && <div><p className="mb-1 text-xs font-semibold text-muted-foreground">Possible matches from work</p><Links items={possible} reveal={reveal} /></div>}
    {work.length > 0 && <div><p className="mb-1 text-xs font-semibold text-muted-foreground">Work touching this page</p><Links items={work.filter(w => !features.includes(w))} reveal={reveal} /></div>}
    {rules.length > 0 && <p className="text-xs text-muted-foreground">Rules: {rules.map(r => r.spec.name).join(", ")}</p>}
    {refs.length > 0 && <p className="text-xs text-muted-foreground">Watching for ideas: {refs.map(r => r.spec.name).join(", ")}</p>}
    {old && history && <div className="space-y-1 break-words border-t pt-2">
      <p className="text-xs font-semibold">Previous page · {old.spec.name} ({old.spec.route})</p>
      <p className="text-xs text-muted-foreground">These records describe the previous page. They do not confirm current behavior.</p>
      {oldLinks.length > 0 && <p className="text-xs text-muted-foreground">Previous rules and watch links · {oldLinks.map(n => n.spec.name).join(", ")}</p>}
      <Links items={history.entryIds.map(id => map.byId.get(id)!).filter(f => !features.includes(f) && !work.includes(f))} reveal={reveal} />
    </div>}
    <p className="text-xs text-muted-foreground">Address: <span className="font-mono">{page.spec.route}</span></p>
    <IdentityAction node={page} />
    <button className={btn} onClick={() => ask(`About the ${page.spec.section} page "${page.spec.name}" (${page.spec.route}): `)}>Ask or change something here</button>
  </div>;
}

/** Links worth learning from, each with why it's here and the pages it could improve. */
function Watching({ nodes, edges, busy, send }: { nodes: MapNode[]; edges: Edge[]; busy: boolean; send: Send }) {
  const [adding, setAdding] = useState(false);
  const refs = nodes.filter(n => n.spec.kind === "reference" && n.spec.watch?.status !== "rejected");
  const linked = (id: string) => edges.filter(e => e.fromId === id && e.kind === "inspires").map(e => {
    const page = nodes.find(n => n.id === e.toId);
    return page && (removedSource(page) ? `${page.spec.name} (removed)` : page.spec.name);
  }).filter(Boolean);
  const suggestions = suggestedReferences.filter(r => !nodes.some(n => n.spec.watch?.url === r.url));
  return <details className="group rounded-xl bg-form-soft px-4 py-3">
    <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
      <svg aria-hidden viewBox="0 0 20 20" className="h-3.5 w-3.5 text-muted-foreground transition-transform group-open:rotate-90"><path d="M7.5 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Watching for ideas <span className="font-normal text-muted-foreground">{refs.length}</span></summary>
    <p className="mt-2 text-xs text-muted-foreground">Repos, apps and videos to learn from. GitHub repos are checked daily without using AI; when one changes, the daily review looks at its linked page with that in mind.</p>
    <div className="mt-2 space-y-1.5">{refs.map(n => { const updated = !!n.spec.watch?.latest && n.spec.watch.latest !== n.spec.watch.seen, screens = linked(n.id);
      return <div key={n.id} className="flex flex-wrap items-start gap-2 rounded-md bg-form-soft p-2 text-sm"><div className="min-w-0 flex-1">
        <a href={n.spec.watch?.url} target="_blank" rel="noreferrer" className="font-medium underline">{n.spec.name}</a>{updated && <span className="ml-1 text-xs text-form-notice">· updated</span>}
        <p className="text-xs">Why: {n.spec.intent}</p><p className="text-xs text-muted-foreground">{screens.length ? `For: ${screens.join(", ")}` : "Not linked to a page yet; ask in Talk which page it fits"}</p></div>
        <select aria-label="Status" className={`${field} !p-1 text-xs`} value={n.spec.watch?.status} disabled={busy} onChange={e => send({ action: "watch-update", id: n.id, status: e.target.value })}><option value="watching">Watching</option><option value="adopted">Adopted</option><option value="rejected">Not for us</option></select></div>; })}</div>
    {adding ? <form className="mt-2 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await send({ action: "watch", url: String(f.get("url")).trim(), note: String(f.get("note") ?? "").trim() || undefined, screenIds: [] })) setAdding(false); }}>
      <input name="url" type="url" required placeholder="Link" className={`${field} min-w-52 flex-1`} /><input name="note" placeholder="What could we take from it?" className={`${field} min-w-52 flex-[2]`} maxLength={1000} /><button className={solid} disabled={busy}>Add</button></form>
      : <button className={`${btn} mt-2`} onClick={() => setAdding(true)}>+ Watch a link</button>}
    {suggestions.length > 0 && <div className="mt-2 space-y-1"><p className="text-xs text-muted-foreground">Mentioned before, not added:</p>{suggestions.map(r => <div key={r.url} className="flex items-start gap-2 text-xs"><button className={btn} disabled={busy} onClick={() => send({ action: "watch", url: r.url, note: r.note, screenIds: [] })}>Add</button><span><span className="break-all">{r.url}</span><br /><span className="text-muted-foreground">{r.note}</span></span></div>)}</div>}
  </details>;
}
