"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { ReleaseReview } from "./release-review";
import type { LookupEdition, LookupProduct } from "./owner-lookup-read";
import { FormButton } from "@/components/form";
import type { ChangeRequest, ChatSnapshot, ReleaseGaps } from "@/lib/build/owner-chat-api";

type Change = NonNullable<ChatSnapshot["changes"]>[number];
type Cursor = Pick<ChangeRequest, "version" | "index">;
type Page = { cursor: Cursor; summary: ChatSnapshot["changes"]; result?: ChatSnapshot };

function hasPublication(changes: Change[], app: ChangeRequest["app"]) {
  return changes.some(change => change.state === "published" && change.publishedIn &&
    (!app || change.app === app || change.app === "both"));
}

export function LatestRelease({ summary, app, read, open }: {
  summary: Change[];
  app: ChangeRequest["app"];
  read: (input: ChangeRequest, signal: AbortSignal) => Promise<ChatSnapshot>;
  open: () => void;
}) {
  const confirmed = hasPublication(summary, app);
  const [verified, setVerified] = useState<Change[]>();
  useEffect(() => {
    // A full summary can omit every publication for the selected edition.
    if (confirmed || summary.length !== 24 || !app) return;
    const controller = new AbortController();
    void read({ action: "changes", app, index: 0, version: null }, controller.signal)
      .then(result => {
        if (!controller.signal.aborted && hasPublication(result.changes ?? [], app)) setVerified(summary);
      })
      .catch(() => { /* Keep the shortcut hidden without evidence. */ });
    return () => controller.abort();
  }, [app, confirmed, read, summary]);

  if (!confirmed && verified !== summary) return null;
  return <button type="button" onClick={open}
    className="min-h-9 rounded px-1 text-sm font-medium text-form-accent underline underline-offset-4 focus-visible:outline">
    Latest release
  </button>;
}

// Group by immutable chat identity. A shared title or commit is not a link.
export function groupActivity(changes:Change[]){
  const groups=new Map<string,Change[]>();
  const when=(c:Change)=>Date.parse(c.inclusion?.at??c.at);
  for(const [i,c] of [...changes].sort((a,b)=>when(b)-when(a)).entries()){
    const key=c.thread??"release-"+i;
    const history=groups.get(key);
    if(history) history.push(c);
    else groups.set(key,[c]);
  }
  return [...groups.values()];
}

export function RecentChanges({
  products, openProduct,
  title,
  snapshot,
  app,
  read,
  open,
  refresh,
  busy,
  releaseNotice,
  product,
  refreshProduct,
  refreshTasks,
}: {
  products?: LookupProduct[];
  openProduct?: (item: LookupProduct, app: LookupEdition) => void;
  title: React.RefObject<HTMLHeadingElement | null>;
  snapshot: ChatSnapshot;
  app: ChangeRequest["app"];
  read: (input: ChangeRequest, signal: AbortSignal) => Promise<ChatSnapshot>;
  open: (change: Change) => void;
  refresh: () => void;
  busy: boolean;
  releaseNotice?: string;
  product?: ChangeRequest["product"];
  refreshProduct?: () => void;
  refreshTasks?: () => void;
}) {
  const focus = useRef(false);
  const [cursor, setCursor] = useState<Cursor>({ index: 0, version: null });
  const [expanded, setExpanded] = useState(false);
  const [more,setMore]=useState(false);
  const [thread,filterThread]=useState("");
  const [options,setOptions]=useState<Change[]>([]);
  const [page, setPage] = useState<Page>();
  // The compact summary reserves places for pending changes. A full summary
  // can hide all matches for one edition. Ask for the scoped page before
  // showing an empty state. A short partial summary can also be expanded.
  // Pending status polls reuse the summary. They must not rebuild the
  // release timeline for every heartbeat.
  const summary = snapshot.changes;
  const enabled = !!product || expanded || cursor.index > 0 || summary?.length === 24;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const input: ChangeRequest = { action: "changes", app, ...cursor,
      ...(!product && {grouping:thread||"threads"}),
      ...(product && { product: { id: product.id, revision: product.revision } }) };
    void read(input, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          if(thread && result.changes?.some(c=>c.thread!==thread)) throw Error("Thread changed");
          setPage({ cursor, summary, result });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPage({ cursor, summary });
      });
    return () => controller.abort();
  }, [enabled, summary, cursor, app, read, product,thread]);
  const current = enabled && page?.cursor === cursor ? page : undefined;
  const loading = enabled && (!current || current.summary !== summary);
  const failed = enabled && !loading && !current?.result;
  const result = current?.result;
  const changes = enabled
    ? (result?.changes ?? [])
    : (snapshot.changes ?? []).filter((c) => !app || c.app === app || c.app === "both");
  const groups=product?changes.map(c=>[c]):groupActivity(changes);
  const choices=thread?options:groups.map(g=>g[0]).filter(c=>c.thread);
  const selected=groups.find(g=>g[0].thread===thread);
  function selectThread(id:string){
    if(id&&!thread) setOptions(choices);
    filterThread(id);
    setExpanded(true);
    setCursor({index:0,version:null});
  }
  const compact=!product&&!selected&&!more&&cursor.index===0;
  const displayed=selected?[selected]:compact?groups.slice(0,3):groups;
  const source = enabled ? result : snapshot;
  const partial = source?.releaseHistoryPartial;
  const history = result?.history;
  const go = (index: number) => {
    focus.current = true;
    setExpanded(true);
    setCursor({ index, version: index && history ? history.version : null });
  };
  useEffect(() => {
    if (focus.current && !loading) {
      focus.current = false;
      title.current?.focus();
    }
  }, [loading, cursor, title]);
  const states = {
    published: "Published",
    committed: "Local commit",
    pushed: "Pushed",
    requested: "Release requested",
  };
  return (
    <section aria-label="Recent changes" className="mb-4 min-w-0 rounded-2xl bg-form-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="scroll-mt-4 font-semibold" tabIndex={-1} ref={title}>
          Recent changes
        </h2>
        <FormButton
          size="sm"
          disabled={busy || loading}
          onClick={() => {
            if (enabled) {
              refreshTasks?.();
              go(0);
            }
            else refresh();
          }}
        >
          {refreshTasks ? "Refresh work and releases" : "Refresh changes"}
        </FormButton>
      </div>
      {!cursor.index && changes.some((c) => c.state === "requested") && releaseNotice && (
        <p role="status" className="mt-1 text-sm text-form-muted">
          {releaseNotice}
        </p>
      )}
      {!loading && partial && (
        <p className="mt-1 text-xs text-form-muted">
          {historyNotice(source.releaseGaps)}
        </p>
      )}
      {loading && (
        <p role="status" className="mt-2 text-sm text-form-muted">
          Checking changes…
        </p>
      )}
      {failed && (
        <p role="status" className="mt-2 text-sm">
          Couldn’t verify this page. {refreshTasks ? "Refresh work and releases" : "Refresh changes"} to return to the newest records.
        </p>
      )}
      {failed && refreshProduct && (
        <FormButton size="sm" onClick={refreshProduct}>Refresh Product</FormButton>
      )}
      {!loading && !failed && !changes.length && (
        <p className="mt-2 text-sm text-form-muted">
          {product ? "No completed edits linked to this product in the available history." : app
            ? "No changes for this edition in the available history."
            : "Completed Ask AI changes will appear here."}
        </p>
      )}
      {!product && choices.length>0 && <select aria-label="Filter changes by thread"
        className="my-2 max-w-full rounded-lg bg-form-soft px-2 py-2 text-sm"
        value={thread} onChange={e=>selectThread(e.target.value)}>
        <option value="">All threads and releases</option>
        {choices.map(c=>c.thread&&<option key={c.thread} value={c.thread}>{c.what.slice(0,65)} · {c.thread.slice(0,8)}</option>)}
      </select>}
      <div className="divide-y divide-form-line">
        {displayed.map(([c,...earlier], index) => (
          <ChangeDetails
            key={[c.thread, c.revision, c.thread ? "" : c.at + "/" + index, c.inclusion?.at, c.inclusion?.revision].join("-")}
          >{inspecting=><>
            <summary className="cursor-pointer">
              <span className="font-medium">{c.what}</span>
              {c.priorEdits&&<span className="ml-1 text-xs text-form-muted">+{c.priorEdits} earlier</span>}
              {!!earlier.length&&<span className="ml-1 text-xs text-form-muted">+{earlier.length} earlier</span>}
              <span aria-live="polite" className="mt-1 block text-xs text-form-muted">
                {c.inclusion ? (c.inclusion.kind === "restored" ? "Commit restored" : "Commit excluded") : states[c.state]} ·{" "}
                {c.app === "platform"
                  ? "Platform"
                  : c.app === "both"
                    ? "Both editions"
                    : c.app === "estio"
                      ? "Estio"
                      : "Substo"}{" "}
                · {new Date(c.inclusion?.at ?? c.at).toLocaleString()} · {c.revision.slice(0, 9)}
                {c.product && " · Product revision " + c.product.revision}
                {c.verification?.outcome === "failed" && " · Verification failed"}
                {c.verification?.outcome === "unconfirmed" && " · Verification unconfirmed"}
                {c.serving === true && " · In current release"}
                {c.serving === false && (c.thread || c.reviewedEdit || (c.publishedIn && c.publishedIn !== c.revision)) && " · Outside current release"}
              </span>
            </summary>
            {c.inclusion && <div className="my-2 space-y-1 rounded-xl bg-form-soft p-3">
              <p className="font-medium">Release {c.inclusion.previous.slice(0,12)} → {c.inclusion.revision.slice(0,12)}</p>
              <p>{c.inclusion.kind === "restored"
                ? "This release included the commit again."
                : "This release no longer included the commit."}</p>
              <p>First seen in {c.publishedIn?.slice(0,12)} · {new Date(c.at).toLocaleString()}</p>
              <p className="text-form-muted">The checks below describe the original edit. Live behavior needs a separate check.</p>
            </div>}
            <dl className="my-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {!c.inclusion && c.publishedIn && c.publishedIn !== c.revision && (
                <>
                  <dt>Release</dt>
                  <dd>{c.publishedIn.slice(0, 12)}</dd>
                </>
              )}
              <dt>Why</dt>
              <dd>{c.why}</dd>
              <dt>How</dt>
              <dd>{c.how}</dd>
              <dt>{c.thread || c.reviewedEdit || (c.publishedIn && c.publishedIn !== c.revision) ? "Edit checks" : "Checks"}</dt>
              <dd>{c.checks}</dd>
              {c.verification && <>
                <dt>Verification</dt>
                <dd>
                  <span className="block font-medium">
                    {c.verification.outcome === "passed" ? "Passed" :
                      c.verification.outcome === "failed" ? "Failed" : "Reviewer unconfirmed"}
                  </span>
                  <span>{c.verification.checks}</span>
                </dd>
              </>}
            </dl>
            {inspecting && <ReleaseReview change={c} products={products} openProduct={openProduct}/>}
            {c.priorEdits&&c.thread&&<FormButton size="sm" onClick={()=>selectThread(c.thread!)}>Show thread history</FormButton>}
            {earlier.map((previous,i)=><details key={i} className="mb-2 rounded-lg bg-form-soft p-2">
              <summary className="cursor-pointer">{previous.what} · {states[previous.state]} · {previous.revision.slice(0,9)}</summary>
              <p>{new Date(previous.inclusion?.at??previous.at).toLocaleString()} · {previous.why}</p>
              <p>{previous.how}</p><p>{previous.checks}</p>
              {previous.inclusion&&<p>{previous.inclusion.kind==="restored"?"Commit restored":"Commit excluded"}</p>}
              {previous.verification&&<p>Verification {previous.verification.outcome} · {previous.verification.checks}</p>}
            </details>)}
            {c.thread && (
              <FormButton size="sm" disabled={busy || loading} onClick={() => c.thread && open(c)}>
                Open task
              </FormButton>
            )}
          </>}</ChangeDetails>
        ))}
      </div>
      {!loading && !failed && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          {!product&&!selected&&!cursor.index&&groups.length>3&&<FormButton size="sm" onClick={()=>setMore(!more)}>
            {more?"Show latest 3":"Show all "+groups.length+" on this page"}
          </FormButton>}
          {!enabled && partial && (
            <FormButton size="sm" onClick={() => go(0)}>
              Browse history
            </FormButton>
          )}
          {!!history?.index && (
            <FormButton size="sm" onClick={() => go(history.index - 1)}>
              Newer changes
            </FormButton>
          )}
          {history && (history.index > 0 || history.more) && (
            <span role="status">Changes page {history.index + 1}</span>
          )}
          {history?.more && (
            <FormButton size="sm" onClick={() => go(history.index + 1)}>
              Older changes
            </FormButton>
          )}
        </div>
      )}
    </section>
  );
}

function historyNotice(gaps?: ReleaseGaps) {
  if (!gaps) return "Release history is incomplete. Some tasks show only their last confirmed step.";
  const releases = {
    limit: "History covers the latest 128 releases across all editions.",
    timeout: "The history check timed out before it reached older releases.",
    gap: "DearBuild could not verify an earlier release. History stops there.",
    unavailable: "DearBuild could not verify the current release. Tasks show their last confirmed step.",
  };
  const commits = {
    current: "DearBuild could not check which earlier commits are in the current release.",
    earlier: "DearBuild could not verify all commits in earlier releases.",
    limit: "The commit check reached its limit. Some earlier releases may lack task links.",
    timeout: "The commit check timed out. Some earlier releases may lack task links.",
  };
  const tasks = {
    summary: "This summary checks the latest 96 task steps. Browse history to check more.",
    history: "This view checks the latest 512 successful task steps.",
  };
  return [
    gaps.releases && releases[gaps.releases],
    gaps.commits && commits[gaps.commits],
    gaps.tasks && tasks[gaps.tasks],
  ].filter(Boolean).join(" ");
}

function ChangeDetails({children}:{children:(open:boolean)=>ReactNode}) {
  const [open,setOpen]=useState(false);
  return <details onToggle={e=>{if(e.target===e.currentTarget) setOpen(e.currentTarget.open);}}
    className="py-2 text-sm [overflow-wrap:anywhere]">{children(open)}</details>;
}
