"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import { pendingDecisions, type PendingDecision } from "@/lib/build/pending-decisions-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError } from "./access-boundary";
import { memoryKey, memoryTarget, readMemoryPage, type MemoryPage } from "./memory-page";
import { changeKey, startChange, type Change } from "./memory-review";
import type { ProductMemorySession } from "./product-memory";
import { editionName, selectTalkSubject, type TalkSelection } from "./talk-selection";

const edition = { ...editionName, both: "Shared history" };
const unavailable = "Pending decisions are unavailable. Try refreshing.";
const changed = "Product or the proposal changed. Select a proposal from the refreshed list.";
const invalid = "DearBuild couldn’t check the request. Refresh decisions to try again.";
type Row = { item: PendingDecision; subject: TalkSelection };
type List = "loading" | { message: string } | { rows: Row[]; truncated: boolean; recovered: boolean };
type Review = { row: Row; opener: HTMLButtonElement } & (
  { status: "loading" } | { status: "error"; message: string } |
  { status: "ready"; handoff: PendingDecisionReview }
);

export type PendingDecisionReview = {
  id: string;
  page: MemoryPage;
  change: Change;
  edition: string;
  afterPosition: number;
  current: () => boolean;
  close: () => void;
  refreshAfterConflict: () => void;
};

function resolveSubject(nodes: readonly WorkspaceNode[], { target }: PendingDecision) {
  const [node, duplicate] = nodes.filter(node => node?.id === target.subjectId);
  if (!node?.spec || duplicate) return;
  const current = memoryTarget(node, target.app);
  const subject = selectTalkSubject(node, target.app === "both" ? undefined : target.app);
  if (current && memoryKey(current) === memoryKey(target) && subject &&
      typeof subject.name === "string" && subject.name.trim()) return subject;
}

const statusIs = (error: unknown, status: number) => error instanceof BuildRequestError && error.status === status;

export function PendingDecisions({ session, nodes, failed = false, renderReview }: {
  session: ProductMemorySession;
  failed?: boolean;
  nodes: readonly WorkspaceNode[];
  renderReview: (selection: PendingDecisionReview) => ReactNode;
}) {
  const [list, setList] = useState<List>();
  const [review, setReview] = useState<Review>();
  const [disabled, setDisabled] = useState(false);
  const latest = useRef(nodes);
  const listRequest = useRef<symbol | undefined>(undefined);
  const reviewRequest = useRef<symbol | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const availability = useRef<HTMLParagraphElement>(null);
  const panel = useRef<HTMLElement>(null);
  const restoreAvailabilityFocus = useRef(false);
  const region = useId();
  const editor = useId();

  function clear() {
    listRequest.current = undefined;
    reviewRequest.current = undefined;
    setList(undefined);
    setReview(undefined);
  }

  useLayoutEffect(() => { latest.current = nodes; }, [nodes]);
  // The change store has the lifetime of the shared memory session.
  useLayoutEffect(() => {
    clear();
    setDisabled(false);
    return () => { listRequest.current = reviewRequest.current = undefined; };
  }, [session.changes]);
  useLayoutEffect(() => {
    if (disabled || session.disabled) {
      clear();
      if (restoreAvailabilityFocus.current || document.activeElement === document.body) availability.current?.focus();
      restoreAvailabilityFocus.current = false;
    }
  }, [disabled, session.disabled]);

  function identityMatches(row: Row, currentNodes: readonly WorkspaceNode[]) {
    const subject = resolveSubject(currentNodes, row.item);
    return subject?.name === row.subject.name && subject.availableIn === row.subject.availableIn;
  }

  const rows = list && list !== "loading" && "rows" in list ? list.rows : undefined;
  // Only one memory editor can own the session's drafts and commands.
  useLayoutEffect(() => {
    if (reviewRequest.current && session.active !== reviewRequest.current) {
      reviewRequest.current = undefined;
      setReview(undefined);
    }
  }, [session.active]);
  const stale = !!rows?.length && (failed || rows.some(row => !identityMatches(row, nodes)));
  useLayoutEffect(() => {
    if (stale) {
      reviewRequest.current = undefined;
      setReview(undefined);
      setList({ message: failed ? unavailable : "Product changed. Refresh decisions to check the current proposals." });
      if (document.activeElement === document.body) refresh.current?.focus();
    }
  }, [stale, failed]);

  function close() {
    clear();
    opener.current?.focus();
  }

  function closeReview(button: HTMLButtonElement) {
    reviewRequest.current = undefined;
    setReview(undefined);
    (button.isConnected ? button : refresh.current)?.focus();
  }

  function handleDisabled(error: unknown) {
    if (!statusIs(error, 404)) return false;
    restoreAvailabilityFocus.current = opener.current === document.activeElement ||
      !!panel.current?.contains(document.activeElement);
    clear();
    setDisabled(true);
    return true;
  }

  async function load(recovered = false) {
    if (!session.canRequest() || disabled) return;
    const token = Symbol();
    listRequest.current = token;
    reviewRequest.current = undefined;
    setReview(undefined);
    setList("loading");
    const current = () => listRequest.current === token && session.canRequest();
    try {
      const refreshed = recovered ? await session.refreshProduct() : undefined;
      if (!current()) return;
      if (recovered && !refreshed) {
        setList({ message: unavailable });
        return;
      }
      const result = pendingDecisions.safeParse(await session.request({ action: "pending-decisions" }));
      if (!current()) return;
      if (!result.success || result.data.status === "incomplete") {
        setList({ message: unavailable });
        return;
      }
      const { items, status } = result.data;
      const fresh = items.length ? (recovered ? refreshed : await session.refreshProduct()) : [];
      if (!current()) return;
      const rows: Row[] = [];
      for (const item of items) {
        const subject = fresh && resolveSubject(fresh, item);
        if (!subject || !session.targetIsCurrent(item.target, subject)) {
          setList({ message: "Couldn’t verify these proposals against current Product. Try refreshing." });
          return;
        }
        rows.push({ item, subject });
      }
      setList({ rows, truncated: status === "truncated", recovered });
    } catch (error) {
      if (listRequest.current !== token || handleDisabled(error) || !current()) return;
      if (statusIs(error, 409) && !recovered) void load(true);
      else setList({ message: statusIs(error, 400) ? invalid : unavailable });
    }
  }

  async function select(row: Row, button: HTMLButtonElement) {
    if (!session.canRequest() || disabled) return;
    if (review?.row === row && review.status !== "error") return closeReview(button);
    const token = Symbol();
    reviewRequest.current = token;
    session.setActive(token);
    const { item, subject } = row;
    const active = () => reviewRequest.current === token && session.isActive(token) && session.canRequest();
    const current = () => active() && identityMatches(row, latest.current) && session.targetIsCurrent(item.target, subject);
    function refreshAfterConflict() {
      if (!active()) return;
      refresh.current?.focus();
      void load(true);
    }
    if (!current()) return refreshAfterConflict();
    setReview({ row, opener: button, status: "loading" });
    const afterPosition = item.position - 1;
    try {
      const value = await session.request({ action: "read", target: item.target, afterPosition });
      if (!active()) return;
      const page = readMemoryPage(value, item.target, afterPosition);
      const first = page?.items[0];
      if (!current() || !page || !first || first.position !== item.position || first.recordId !== item.recordId ||
          first.eventId !== item.eventId || first.revision !== item.revision || first.kind !== item.kind ||
          !first.head || first.status !== "draft") return refreshAfterConflict();
      const change = startChange(item.target, page, "review", first);
      if (!change) return refreshAfterConflict();
      setReview({ row, opener: button, status: "ready", handoff: {
        id: editor, page, change, afterPosition, edition: edition[item.target.app], current,
        close: () => { if (active()) closeReview(button); }, refreshAfterConflict,
      } });
    } catch (error) {
      if (reviewRequest.current !== token || handleDisabled(error) || !active()) return;
      if (!current() || statusIs(error, 409)) return refreshAfterConflict();
      if (statusIs(error, 400)) {
        closeReview(button);
        refresh.current?.focus();
        setList({ message: invalid });
        return;
      }
      setReview({ row, opener: button, status: "error",
        message: "Couldn’t load the proposal history. Select the proposal to try again." });
    }
  }

  if (disabled || session.disabled) {
    return <p ref={availability} role="status" tabIndex={-1} className="text-sm text-muted-foreground">Decision review is unavailable.</p>;
  }
  return <div className="min-w-0" onKeyDown={event => {
    if (!list || event.key !== "Escape" || event.defaultPrevented) return;
    event.stopPropagation();
    if (review) closeReview(review.opener);
    else close();
  }}>
    <FormButton ref={opener} size="sm" aria-expanded={!!list} aria-controls={list ? region : undefined}
      onClick={() => list ? close() : void load()}>Review decisions</FormButton>
    {list && <section ref={panel} id={region} aria-label="Review decisions"
      className="mt-2 min-w-0 space-y-3 rounded-lg bg-form-surface p-3 text-sm [overflow-wrap:anywhere]">
      <FormButton ref={refresh} size="sm" onClick={() => void load()}>Refresh decisions</FormButton>
      {list === "loading" ? <p role="status">Checking pending decisions…</p> :
        "message" in list ? <p role="status">{list.message}</p> : !stale && <>
          {list.recovered && <p role="status">{list.rows.length ? changed : "Product or the proposal changed."}</p>}
          {list.truncated && <p role="status">More proposals exist. This list shows the first {list.rows.length}.</p>}
          {!list.rows.length && <p role="status">No decisions or goals need review.</p>}
          {!!list.rows.length && <ul className="divide-y divide-form-line">
            {list.rows.map((row, index) => {
              const { item, subject } = row;
              const version = region + "-version-" + index;
              const selected = review?.row === row ? review : undefined;
              return <li key={item.eventId} className="min-w-0 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{subject.name}</p>
                    <p className="text-xs text-muted-foreground">{edition[item.target.app]} · <span id={version}>Version {item.revision} · #{item.position}</span></p>
                  </div>
                  <FormButton size="sm" aria-describedby={version} aria-expanded={!!selected && selected.status !== "error"}
                    aria-label={`Review ${item.kind} for ${subject.name} · ${edition[item.target.app]}`}
                    aria-controls={selected?.status === "ready" ? editor : undefined}
                    onClick={event => void select(row, event.currentTarget)}>Review {item.kind}</FormButton>
                </div>
                {selected?.status === "loading" && <p role="status">Checking proposal history…</p>}
                {selected?.status === "error" && <p role="alert">{selected.message}</p>}
                {selected?.status === "ready" && <div key={changeKey(selected.handoff.change)}>{renderReview(selected.handoff)}</div>}
              </li>;
            })}
          </ul>}
        </>}
    </section>}
  </div>;
}
