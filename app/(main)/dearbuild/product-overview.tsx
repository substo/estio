"use client";

import type { LibraryCheck } from "@/lib/build/library-check-api";
import { checkedRule } from "@/lib/build/library-owner-check-api";
import { LibrarySample } from "./library-sample";

import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import { ownerOverview, ownerOverviewRequest, type OverviewCitation, type OwnerOverview, type OwnerOverviewRequest } from "@/lib/build/product-overview-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { ProductDiscussions } from "./product-discussions";
import { memoryKey, memoryTarget } from "./memory-page";
import { memoryError, type ProductMemorySession } from "./product-memory";
import { editionName, selectTalkSubject } from "./talk-selection";
import { Citation, scopeName } from "./memory-citation";

type Edition = OwnerOverviewRequest["target"]["app"];
type Work = OwnerOverview["openWork"];
type Job = Work["tasks"][number] | Work["proposals"][number];
type Read = { app: Edition } & (
  { status: "loading" | "unavailable" | "invalid" } | { status: "ready"; overview: OwnerOverview }
);
type Refresh = { key: symbol; discussion: boolean; status: "loading" | "failed" | "ready" };
const editions = ["estio", "substo"] as const;
const stages = {
  queued: "Queued", "in-progress": "In progress", stopping: "Stopping",
  blocked: "Blocked", "awaiting-review": "Awaiting review",
} satisfies Record<Work["tasks"][number]["stage"], string>;
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const muted = "text-muted-foreground";
const detail = "cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";
const section = "space-y-2 border-t border-form-line pt-3";

export function ProductOverview({ node, app, session, openJob }: {
  node: WorkspaceNode;
  app?: Edition;
  session: ProductMemorySession;
  openJob: (id: string) => void;
}) {
  const subject = selectTalkSubject(node, app);
  const scope = subject?.availableIn;
  const fixed = subject?.edition;
  const key = useMemo(() => Symbol(), [node.id, node.revision, node.spec.kind, node.spec.name, scope, app]);
  const open = session.active === key;
  const [read, setRead] = useState<Read>();
  const [refresh, setRefresh] = useState<Refresh>();
  const stale = refresh?.key === key ? refresh.status : undefined;
  const selectedEdition = fixed ?? read?.app;
  const inFlight = useRef<symbol | null>(null);
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    if (!open || session.disabled) {
      inFlight.current = null;
      setRead(undefined);
    }
    if (open && session.disabled) container.current?.closest("li")?.querySelector("button")?.focus();
    else if (open && !wasOpen.current) heading.current?.focus();
    else if (!open && wasOpen.current && document.activeElement === document.body) opener.current?.focus();
    wasOpen.current = open;
  }, [open, session.disabled]);
  useLayoutEffect(() => () => { inFlight.current = null; }, [key]);

  if (!subject || !memoryTarget(node, fixed ?? "both")) return null;

  async function refreshRecord(discussion = false) {
    setRefresh({ key, discussion, status: "loading" });
    const nodes = await session.refreshProduct();
    if (session.canRequest()) setRefresh(current => current?.key === key
      ? { key, discussion, status: nodes ? "ready" : "failed" } : current);
  }

  function conflict(discussion = false) {
    inFlight.current = null;
    heading.current?.focus();
    void refreshRecord(discussion);
  }

  async function load(app: Edition) {
    const target = memoryTarget(node, app);
    const expected = subject;
    if (!target || !expected || !session.isActive(key) || !session.canRequest() ||
        !session.targetIsCurrent(target, expected)) return;
    const requestKey = memoryKey(target);
    const token = Symbol();
    inFlight.current = token;
    if (session.rejectedOverviews.has(requestKey)) {
      setRead({ app, status: "invalid" });
      return;
    }
    const current = () => inFlight.current === token && session.isActive(key) &&
      session.canRequest() && session.targetIsCurrent(target, expected);
    setRead({ app, status: "loading" });
    const input = ownerOverviewRequest.parse({ action: "overview", target: { id: expected.id, revision: expected.revision, app } });
    try {
      const value = await session.request(input);
      if (!current()) return;
      const parsed = ownerOverview.safeParse(value);
      if (!parsed.success) throw new Error("Invalid Product overview");
      const result = parsed.data;
      if (result.subject.id !== target.subjectId || result.subject.revision !== target.nodeRevision ||
          result.subject.app !== app || result.subject.kind !== target.kind ||
          result.subject.name !== expected.name || result.subject.scope !== expected.availableIn)
        throw new Error("Product overview does not match the selection");
      setRead({ app, status: "ready", overview: result });
    } catch (error) {
      if (!current()) return;
      if (memoryError(error, 409, "Product memory conflict")) {
        conflict();
      } else if (memoryError(error, 400, "Invalid product memory request")) {
        session.rejectedOverviews.add(requestKey);
        setRead({ app, status: "invalid" });
      } else setRead({ app, status: "unavailable" });
    }
  }

  function close() {
    inFlight.current = null;
    setRead(undefined);
    session.setActive(null);
    opener.current?.focus();
  }

  return <div ref={container} className="min-w-0">
    {session.disabled ? open && <p role="status" className={`text-sm ${muted}`}>Product overview is unavailable.</p> : <>
      <FormButton ref={opener} size="sm" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => {
        if (open) return close();
        inFlight.current = null;
        setRead(undefined);
        session.setActive(key);
        if (stale === "ready") setRefresh(undefined);
        if (fixed && (!stale || stale === "ready")) void load(fixed);
      }}>Product overview</FormButton>
      {open && <section id={id} aria-labelledby={id + "-title"}
        className="mt-2 min-w-0 space-y-3 rounded-lg bg-form-surface p-3 text-sm [overflow-wrap:anywhere]"
        onKeyDown={event => {
          if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); }
        }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 id={id + "-title"} tabIndex={-1} ref={heading} className="font-semibold">Product overview</h4>
            <p className={muted}>{subject.name}{selectedEdition && <> · {editionName[selectedEdition]}</>}</p>
          </div>
          <FormButton size="sm" variant="ghost" onClick={close}>Close product overview</FormButton>
        </div>
        {stale ? <>
          <p role="status">{refresh?.discussion ? "DearBuild couldn’t verify this discussion." : "Product changed."} {stale === "loading" ? "Refreshing Product…" :
            stale === "failed" ? "Refresh Product before selecting this record again." :
            "Close this overview and select the current record again."}</p>
          {stale === "failed" && <FormButton size="sm" onClick={() => {
            heading.current?.focus();
            void refreshRecord(refresh?.discussion);
          }}>Refresh Product</FormButton>}
        </> : <>
          {!fixed && <div role="group" aria-label="Product overview edition" className="space-y-2">
            {!read && <p>Choose an edition for this shared record.</p>}
            <div className="flex flex-wrap gap-2">{editions.map(option =>
              <button type="button" className="fm-chip" aria-pressed={option === read?.app} key={option}
                onClick={() => { if (option !== read?.app) void load(option); }}>{editionName[option]}</button>)}</div>
          </div>}
          {read?.status === "loading" && <p role="status" className={muted}>Loading product overview…</p>}
          {read?.status === "invalid" && <p role="alert">DearBuild rejected this request. Check the Product record and edition before selecting again.</p>}
          {read?.status === "unavailable" && <>
            <p role="alert">Couldn’t load the product overview.</p>
            <FormButton size="sm" onClick={() => {
              heading.current?.focus();
              void load(read.app);
            }}>Retry overview</FormButton>
          </>}
          {read?.status === "ready" && <>
            <ProductDiscussions key={read.app} subject={read.overview.subject} session={session}
              selection={key} conflict={() => conflict(true)} />
            <OverviewSections overview={read.overview} node={node} openJob={openJob} />
          </>}
        </>}
      </section>}
    </>}
  </div>;
}

export function OverviewSections({ overview, askWork, savedIdeas, node, openJob, openCitation, check, level = 5 }: {
  askWork?: ReactNode;
  savedIdeas?: ReactNode;
  check?: LibraryCheck;
  overview: OwnerOverview;
  node?: WorkspaceNode;
  openJob?: (id: string) => void;
  openCitation?: (citation: OverviewCitation) => void;
  level?: 4 | 5;
}) {
  const { openWork } = overview;
  const observation = node?.spec.kind === "feature" ? node.spec.observed : undefined;
  const observed = observation?.trim() === "No implementation evidence" ? undefined : observation;
  const sources = node?.spec.kind === "feature" ? node.spec.sourceRefs ?? [] : [];
  const evidence = !!observed?.trim() || sources.length > 0;
  const Heading = level === 4 ? "h4" : "h5";
  const Subheading = level === 4 ? "h5" : "h6";
  return <div className="space-y-3">
    <div className={section}>
      <Heading className="font-semibold">Current</Heading>
      <OverviewGuidance overview={overview} check={check} heading={Subheading} openCitation={openCitation} />
      <div className="space-y-1">
        {node && <Subheading className="font-medium">Implementation evidence</Subheading>}
        {evidence && <details>
          <summary className={detail}>Recorded observations and sources</summary>
          {observed && <p className={prose}>{observed}</p>}
          {sources.length > 0 && <ul className="space-y-0.5 font-mono text-xs">{sources.map((source, i) => <li key={i}>{source}</li>)}</ul>}
        </details>}
        {!check && <p className={muted}>{node && (evidence ? "The Product record can contain unverified observations. " : "No implementation evidence is available here. ")}Release status is unknown.</p>}
      </div>
    </div>
    <div className={section}>
      <Heading className="font-semibold">Next</Heading>
      {askWork}
      {askWork && <Subheading className="font-medium">Build jobs</Subheading>}
      <p className={muted}>{openWork.status === "unknown" ? (askWork ? "Open Build jobs are unknown." : "Open work is unknown.") :
        openWork.status === "verified" ? "These links passed verification. More work can exist." :
        openWork.reason === "links" ? "Some work links need review. Only verified links appear here." :
        "The work lookup reached its limit. The results can be incomplete."}</p>
      {Object.entries(stages).map(([stage, label]) => {
        const jobs = openWork.tasks.filter(task => task.stage === stage);
        return jobs.length > 0 && <div key={stage} className="space-y-1">
          <Subheading className="font-medium">{label}</Subheading><Jobs jobs={jobs} openJob={openJob} />
        </div>;
      })}
      {openWork.status !== "unknown" && !openWork.tasks.length && <p className={muted}>{askWork ? "No verified Build jobs appear here." : "No verified task appears in this result."}</p>}
    </div>
    <div className={section}>
      <Heading className="font-semibold">Ideas</Heading>
      {savedIdeas}
      {openWork.proposals.length > 0 ? <>
        <p className={muted}>Job proposals awaiting approval.</p>
        <Jobs jobs={openWork.proposals} openJob={openJob} />
      </> : <p className={muted}>{openWork.status === "unknown" ? "Job proposals are unknown." :
        savedIdeas ? "No verified job proposal appears in this result." : "No verified proposal appears in this result."}</p>}
    </div>
  </div>;
}

export function OverviewGuidance({ overview, heading: Heading, openCitation, check }: {
  check?: LibraryCheck;
  overview: OwnerOverview; heading: "h3" | "h4" | "h5" | "h6"; openCitation?: (citation: OverviewCitation) => void;
}) {
  return <>
    <Heading className="font-medium">Accepted guidance</Heading>
    {overview.status === "review" && overview.reason === "shared-overlap" &&
      <p>Shared and edition guidance can conflict. Review both scopes. Neither takes priority here.</p>}
    {overview.status === "unknown" ?
      <p className={muted}>No accepted guidance was found in the selected scopes. Other constraints can still apply.</p> :
      overview.scopes.map(scope => <div key={scope.app} className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{scopeName[scope.app]} scope</p>
        {scope.accepted.length > 0 ? <ul className="space-y-2">{scope.accepted.map(unit =>
          <li key={unit.citation.recordId} className="space-y-1 rounded-md bg-form-soft p-2">
            <p className="text-xs font-medium text-muted-foreground">{unit.kind === "decision" ? "Decision" : "Goal"}</p>
            <p className={prose}>{unit.text}</p>
            {check && checkedRule(unit, check) && <LibrarySample check={check} />}
            <details>
              <summary className={detail}>Reason and citations</summary>
              <div className="space-y-1 pt-1">
                <p className={prose}>{unit.reason}</p>
                <Citation label="Accepted revision" citation={unit.citation} open={openCitation} />
                <Citation label="Original feedback" citation={unit.feedbackCitation} open={openCitation} />
              </div>
            </details>
          </li>)}</ul> : !scope.omitted && <p className={muted}>No accepted guidance found in this scope.</p>}
        {scope.omitted > 0 && <p>{scope.omitted} accepted {scope.omitted === 1 ? "item is" : "items are"} omitted from this overview.</p>}
      </div>)}
  </>;
}

function Jobs({ jobs, openJob }: { jobs: Job[]; openJob?: (id: string) => void }) {
  return <ul className="space-y-1">
    {jobs.map(job => <li key={job.jobId} className="rounded-md bg-form-soft p-2">
      {openJob ? <FormButton size="sm" variant="link" className="!h-auto !whitespace-normal !p-0 text-left [overflow-wrap:anywhere]"
        onClick={() => openJob(job.jobId)}>{job.title}</FormButton> : <p>{job.title}</p>}
      <details className="text-xs">
        <summary className={detail}>Job details</summary>
        <p>{job.state} · revision {job.revision}</p>
        <p className="font-mono">{job.jobId}</p>
      </details>
    </li>)}
  </ul>;
}
