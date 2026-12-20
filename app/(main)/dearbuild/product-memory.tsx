"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useCommittedCallback } from "./use-committed-callback";
import { FormButton } from "@/components/form";
import { ownerMemoryProse, type OwnerMemoryRequest, type OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import { historyKey, memoryKey, memoryTarget, readMemoryPage, type MemoryPage, type MemoryRow } from "./memory-page";
import { editionName, selectTalkSubject, type TalkSelection } from "./talk-selection";
import { canSend, changeKey, changeRequest, matchChange, recordedChange, resultMessage, signature,
  startChange, validReceipt, type Change, type Choice, type Mode, type Write } from "./memory-review";
import type { PendingDecisionReview } from "./pending-decisions";
import type { DiscussionActions } from "./product-discussions";
import { MemoryReviewForm, SavedChange } from "./memory-review-form";

type FeedbackRequest = Write & { command: Extract<Write["command"], { action: "feedback" }> };
type Draft = { target: OwnerMemoryTarget; text: string; reason: string; intent?: FeedbackRequest; rejected?: { text: string; reason: string } };
type RefreshProduct = () => Promise<WorkspaceNode[] | undefined>;
const edition = { ...editionName, both: "Shared history" };
const editions = ["both", "estio", "substo"] as const;
const unavailable = "Couldn’t load decisions and feedback. Try again.";
const conflict = "Product changed. Review this record and its history before sending changes.";
const unknown = "DearBuild couldn’t confirm whether it recorded your feedback.";
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const blank = (target: OwnerMemoryTarget): Draft => ({ target, text: "", reason: "" });

export function memoryError(error: unknown, status: number, message: string) {
  return error instanceof BuildRequestError && error.status === status && error.message === message;
}

export function useProductMemory(refreshProduct: RefreshProduct, currentProductNode: (id: string) => WorkspaceNode | undefined, discussions: DiscussionActions) {
  const { productMemory, isDenied, filedComments } = useBuildRequests();
  const [active, setActiveState] = useState<symbol | null>(null);
  const activeNow = useRef<symbol | null>(null);
  const setActive = useCallback((key: symbol | null) => {
    activeNow.current = key;
    setActiveState(key);
  }, []);
  const isActive = (key: symbol) => activeNow.current === key;
  const [disabled, setDisabled] = useState(false);
  const disabledNow = useRef(false);
  const drafts = useRef(new Map<string, Draft>()).current;
  const changes = useRef(new Map<string, Change>()).current;
  const conflicts = useRef(new Set<string>()).current;
  const rejectedOverviews = useRef(new Set<string>()).current;
  const rejectedDiscussions = useRef(new Set<string>()).current;
  const replies = useRef(new Map<string, string>()).current;
  const clear = useCallback(() => {
    drafts.clear();
    changes.clear();
    conflicts.clear();
    rejectedOverviews.clear();
    rejectedDiscussions.clear();
    replies.clear();
    filedComments.clear();
  }, [drafts, changes, conflicts, rejectedOverviews, rejectedDiscussions, replies, filedComments]);
  useLayoutEffect(() => clear, [clear]);

  const canRequest = () => !disabledNow.current && !isDenied();
  const targetIsCurrent = (target: OwnerMemoryTarget, expected?: Pick<TalkSelection, "name" | "availableIn"> & { primaryArea?: "Studio" }) => {
    const node = currentProductNode(target.subjectId);
    const current = memoryTarget(node, target.app);
    return !!current && memoryKey(current) === memoryKey(target) &&
      (!expected || (node?.spec.name === expected.name && node.spec.app === expected.availableIn &&
        (!expected.primaryArea || ("primaryArea" in node.spec && node.spec.primaryArea === expected.primaryArea))));
  };
  async function request(input: OwnerMemoryRequest, { disableOn404 = false } = {}) {
    if (!canRequest()) throw new Error("Product memory unavailable");
    try {
      return await productMemory(input);
    } catch (error) {
      // A late disabled response applies to the whole memory surface for this page.
      if (error instanceof BuildRequestError && error.status === 404 &&
          (disableOn404 || error.message === "Product memory disabled")) {
        disabledNow.current = true;
        clear();
        setDisabled(true);
      }
      throw error;
    }
  }

  return { active, setActive, isActive, disabled, drafts, changes, conflicts, rejectedOverviews, rejectedDiscussions, replies, discussions, filedComments, request, canRequest, refreshProduct, targetIsCurrent };
}
export type ProductMemorySession = ReturnType<typeof useProductMemory>;

export function ProductMemory({ node, app, session }: {
  node: WorkspaceNode;
  app?: "estio" | "substo";
  session: ProductMemorySession;
}) {
  const subject = selectTalkSubject(node, app);
  const availableIn = subject?.availableIn;
  const fixedEdition = subject?.edition;
  const key = useMemo(() => Symbol(), [node.id, node.revision, node.spec.kind, availableIn, app]);
  const [choice, setChoiceState] = useState<OwnerMemoryTarget["app"]>();
  const latestChoice = useRef<OwnerMemoryTarget["app"]>(undefined);
  function setChoice(app: OwnerMemoryTarget["app"] | undefined) {
    latestChoice.current = app;
    setChoiceState(app);
  }
  const open = session.active === key;
  const selected = fixedEdition ?? choice;
  const target = selected ? memoryTarget(node, selected) : undefined;
  const controls = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);
  const hasTarget = !!target;
  useLayoutEffect(() => {
    if (open && session.disabled) row.current?.closest("li")?.querySelector("button")?.focus();
    else if (open && !hasTarget) heading.current?.focus();
    else if (!open && wasOpen.current && document.activeElement === document.body) opener.current?.focus();
    wasOpen.current = open;
  }, [open, session.disabled, hasTarget]);

  if (!availableIn || !memoryTarget(node, fixedEdition ?? "both")) return null;
  function close() {
    session.setActive(null);
    opener.current?.focus();
  }

  return <div ref={row} className="min-w-0">
    {session.disabled ? open && <p role="status" className="text-sm text-muted-foreground">Decisions and feedback are unavailable.</p> : <>
      <FormButton ref={opener} size="sm" aria-expanded={open} aria-controls={open ? controls : undefined}
        onClick={() => {
          if (open) close();
          else { setChoice(undefined); session.setActive(key); }
        }}>Decisions and feedback</FormButton>
      {open && <section id={controls} aria-labelledby={controls + "-title"}
        className="mt-2 min-w-0 space-y-3 rounded-lg bg-form-surface p-3 text-sm [overflow-wrap:anywhere]"
        onKeyDown={event => {
          if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); }
        }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 id={controls + "-title"} tabIndex={-1} ref={heading} className="font-semibold">{node.spec.name}</h4>
            <p className="text-muted-foreground">{subject && "primaryArea" in node.spec && node.spec.primaryArea}
              {target && <> · {edition[target.app]}</>}</p>
          </div>
          <FormButton size="sm" variant="ghost" onClick={close}>Close decisions and feedback</FormButton>
        </div>
        {!fixedEdition && <div role="group" aria-label="Feedback and decisions edition" className="space-y-2">
          {!target && <p>Choose an edition or open the shared history.</p>}
          <div className="flex flex-wrap gap-2">{editions.map(option =>
            <button type="button" className="fm-chip" aria-pressed={option === selected} key={option}
              onClick={() => setChoice(option)}>{edition[option]}</button>)}</div>
        </div>}
        {target && <MemoryHistory key={memoryKey(target)} target={target} session={session}
          isSelected={() => session.isActive(key) && (!!fixedEdition || latestChoice.current === selected)} />}
      </section>}
    </>}
  </div>;
}

export function PendingReview({ selection, session }: { selection: PendingDecisionReview; session: ProductMemorySession }) {
  return <MemoryHistory session={session} target={selection.change.target} isSelected={selection.current} selection={selection} />;
}

function MemoryHistory({ target, session, isSelected, selection }: {
  selection?: PendingDecisionReview;
  target: OwnerMemoryTarget;
  session: ProductMemorySession;
  isSelected: () => boolean;
}) {
  const key = memoryKey(target);
  const [draft, setDraft] = useState(() => session.drafts.get(key) ?? blank(target));
  const [page, setPage] = useState<MemoryPage | undefined>(selection?.page);
  const [cursors, setCursors] = useState([selection?.afterPosition ?? 0]);
  const [busy, setBusy] = useState(!selection);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const alive = useRef(false);
  const running = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const editorId = useId();
  const savedChanges = [...session.changes.values()].filter(item => historyKey(item.target) === historyKey(target));
  const pending = savedChanges.find(item => item.intent);
  const heading = useRef<HTMLHeadingElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const limitId = useId();
  const older = [...session.drafts.values()].find(saved =>
    memoryKey(saved.target) !== key && historyKey(saved.target) === historyKey(target));
  const feedbackPending = !!draft.intent || !!older?.intent;
  const current = () => alive.current && isSelected() && session.canRequest() && session.targetIsCurrent(target);
  function restore(page: MemoryPage, initial: Change) {
    const saved = session.changes.get(changeKey(initial));
    return saved ? matchChange(page, saved) : initial;
  }
  // Needs you has already fetched and validated the exact draft page.
  const [editing, setEditing] = useState<Change | undefined>(() => selection && !pending && !feedbackPending
    ? restore(selection.page, selection.change) : undefined);
  useLayoutEffect(() => {
    alive.current = true;
    if (!selection || !editing) heading.current?.focus();
    return () => { alive.current = false; };
  }, []);

  function save(draft: Draft) {
    if (draft.text || draft.reason || draft.intent) session.drafts.set(key, draft);
    else session.drafts.delete(key);
    setDraft(draft);
  }

  async function read(cursors: number[]) {
    const afterPosition = cursors.at(-1)!;
    const value = await session.request({ action: "read", target, afterPosition });
    if (!current()) return;
    const result = readMemoryPage(value, target, afterPosition);
    if (!result) throw new Error("Invalid product memory page");

    for (const saved of session.drafts.values()) {
      if (!saved.intent || historyKey(saved.target) !== historyKey(target)) continue;
      const { recordId, eventId, text, reason } = saved.intent.command;
      if (result.rows.some(row => row.kind === "feedback" && row.recordId === recordId &&
        row.eventId === eventId && row.text === text && row.reason === reason)) {
        const savedKey = memoryKey(saved.target);
        session.drafts.delete(savedKey);
        if (savedKey === key) setDraft(blank(target));
        setError("");
        setNotice("Feedback recorded.");
      }
    }
    for (const [id, change] of session.changes) {
      if (change.intent && historyKey(change.target) === historyKey(target) && recordedChange(result, change)) {
        session.changes.delete(id);
        setNotice(resultMessage(change.intent.command.action));
      }
    }
    setPage(result);
    return result;
  }

  async function refreshConflict(history = cursors) {
    if (selection) return selection.refreshAfterConflict();
    session.conflicts.add(key);
    setEditing(undefined);
    setError(conflict);
    setPage(undefined);
    heading.current?.focus();
    const nodes = await session.refreshProduct();
    if (!current()) return;
    const confirmed = memoryTarget(nodes?.find(node => node.id === target.subjectId), target.app);
    if (!confirmed || memoryKey(confirmed) !== key) return;
    session.conflicts.delete(key);
    try { await read(history); } catch { /* Keep the conflict and offer an explicit history refresh. */ }
  }

  async function load(next: number[], focus = true, review?: Change) {
    if (!current() || running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setEditing(undefined);
    if (!review) setPage(undefined);
    setCursors(next);
    if (focus) heading.current?.focus();
    try {
      if (!selection && session.conflicts.has(key)) return await refreshConflict(next);
      const result = await read(next);
      if (!current() || !result || !review) return;
      const verified = matchChange(result, review);
      if (verified) setEditing(verified);
      else {
        setError("The proposal or its guidance changed. Check the latest version before reviewing.");
        heading.current?.focus();
      }
    } catch (error) {
      if (!current()) return;
      if (memoryError(error, 409, "Product memory conflict")) await refreshConflict(next);
      else {
        setPage(undefined);
        setError(unavailable);
        heading.current?.focus();
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }
  const openHistory = useCommittedCallback(() => void load([0], false));
  useEffect(() => { if (!selection) openHistory(); }, [selection, openHistory]);

  const validWords = ownerMemoryProse.safeParse(draft.text).success;
  const validReason = ownerMemoryProse.safeParse(draft.reason).success;
  const valid = validWords && validReason;
  const rejected = draft.rejected?.text === draft.text && draft.rejected.reason === draft.reason;
  // Every write, including a deliberate retry, goes through the same receipt
  // check. Drop the page before reloading so failed refreshes cannot enable actions.
  async function commit(intent: Write, saved: () => void, refused: (invalid: boolean) => void) {
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await session.request(intent);
      if (!current() || !validReceipt(value, intent.command)) return;
      saved();
      setEditing(undefined);
      setNotice(resultMessage(intent.command.action));
      setPage(undefined);
      heading.current?.focus();
      try {
        await read(cursors);
      } catch (error) {
        if (!current()) return;
        if (memoryError(error, 409, "Product memory conflict")) await refreshConflict();
        else setError(unavailable);
      }
    } catch (error) {
      if (!current()) return;
      if (memoryError(error, 409, "Product memory conflict")) {
        refused(false);
        await refreshConflict();
      } else if (memoryError(error, 400, "Invalid product memory request")) {
        refused(true);
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!current() || running.current || !page || pending || older || !valid || rejected) return;
    const intent = draft.intent ?? { action: "write", target, command: {
      action: "feedback", recordId: crypto.randomUUID(), eventId: crypto.randomUUID(), submissionId: crypto.randomUUID(),
      expectedRevision: 0, text: draft.text, reason: draft.reason,
    } } satisfies FeedbackRequest;
    setEditing(undefined);
    save({ ...draft, intent });
    void commit(intent, () => save(blank(target)), invalid => {
      if (!invalid) {
        if (!draft.intent) save({ ...draft, intent: undefined });
        return;
      }
      save({ ...draft, rejected: { text: draft.text, reason: draft.reason } });
      setError(draft.intent ? "DearBuild rejected the retry. Check the history for your original feedback."
        : "Check your words and reason before sending again.");
    });
  }

  function update(change: Change) {
    if (!current()) return;
    session.changes.set(changeKey(change), change);
    setEditing(change);
  }
  function closeEditor() {
    setEditing(undefined);
    trigger.current?.focus();
  }
  function begin(mode: Mode, row: MemoryRow, button: HTMLButtonElement) {
    if (!current() || running.current || !page || pending || feedbackPending) return;
    const initial = startChange(target, page, mode, row);
    if (!initial) return;
    const selected = restore(page, initial);
    setNotice("");
    setError("");
    if (!selected) {
      setError("The saved version or original feedback changed. Check the history.");
      heading.current?.focus();
      return;
    }
    trigger.current = button;
    if (mode === "review") void load(cursors, false, selected);
    else setEditing(selected);
  }

  function canRetry(change: Change) {
    if (!page || change !== pending || change.rejected || feedbackPending || memoryKey(change.target) !== key) return false;
    // Product can recover any command in this history. A pending row can
    // only retry the exact comparison selected here.
    return !selection || (changeKey(change) === changeKey(selection.change) && !!matchChange(page, change));
  }
  function sendChange(change: Change, choice: Choice | "retry") {
    if (!current() || running.current || !page || feedbackPending || memoryKey(change.target) !== key) return;
    let intent: Write;
    if (choice === "retry") {
      if (!change.intent || !canRetry(change)) return;
      intent = change.intent;
    } else {
      if (pending || !canSend(change, choice) || !matchChange(page, change)) return;
      intent = changeRequest(change, choice);
    }
    const id = changeKey(change);
    session.changes.set(id, { ...change, intent, rejected: undefined });
    setEditing(undefined);
    heading.current?.focus();
    void commit(intent, () => session.changes.delete(id), invalid => {
      // A refused retry does not settle the earlier attempt.
      if (choice === "retry") {
        if (invalid) {
          session.changes.set(id, { ...change, rejected: "retry" });
          setError("DearBuild rejected the retry. Check the history.");
        }
      } else if (invalid) {
        update({ ...change, rejected: signature(change, choice) });
        setError("Check your words and reason before sending again.");
      } else session.changes.set(id, change);
    });
  }

  function controls(row: MemoryRow) {
    if (!row.head || !page) return null;
    const button = (mode: Mode, label: string) => {
      const expanded = editing?.version.row === row && editing.mode === mode;
      return <FormButton size="sm" disabled={busy || !!pending || feedbackPending}
        aria-expanded={expanded} aria-controls={expanded ? editorId : undefined}
        onClick={event => expanded ? closeEditor() : begin(mode, row, event.currentTarget)}>{label}</FormButton>;
    };
    return <>
      <div className="flex flex-wrap gap-2">
        {row.kind === "feedback" ? <>{button("decision", "Propose decision")}{button("goal", "Propose goal")}</>
          : <>{row.status === "draft" && button("review", "Review proposal")}{button("edit", "Propose edit")}</>}
      </div>
      {editing?.version.row === row && editor}
    </>;
  }

  const editor = editing && page && <MemoryReviewForm key={changeKey(editing)} id={selection?.id ?? editorId}
    change={editing} edition={selection?.edition ?? edition[target.app]} originals={page.rows.filter(r => r.kind === "feedback")}
    busy={busy} update={update} close={selection?.close ?? closeEditor} send={choice => sendChange(editing, choice)} />;
  const visibleChanges = selection ? savedChanges.filter(change =>
    change.mode === "review" && change.version.row.recordId === selection.change.version.row.recordId) : savedChanges;
  const messages = <>
    {busy && <p role="status" className="text-muted-foreground">{draft.intent ? "Checking feedback…" : pending ? "Checking your change…" : "Loading history…"}</p>}
    {error && <p role="alert" className="text-form-danger">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {notice && page?.next != null && <p>Check later pages for the latest changes.</p>}
    {!busy && visibleChanges.map(change => editing && changeKey(change) === changeKey(editing) ? null :
      <SavedChange key={changeKey(change)} change={change}
        retry={canRetry(change) ? () => sendChange(change, "retry") : undefined}
        check={page && change.intent ? () => void load(cursors) : undefined} />)}
    {!busy && !page && <FormButton size="sm" onClick={() => void load(cursors)}>Reload history</FormButton>}
  </>;

  if (selection) return <div id={editor ? undefined : selection.id} className="space-y-2">
    <h5 tabIndex={-1} ref={heading} className={editor ? "sr-only" : "font-medium"}>Proposal · {selection.edition}</h5>
    {messages}
    {editor || <>
      {!busy && (feedbackPending || (pending && !canRetry(pending))) &&
        <p>Check the submitted change in Product under Decisions and feedback before continuing.</p>}
      {!busy && page && !pending && !feedbackPending && !notice &&
        <p role="alert">The saved version or original feedback changed. Check the history.</p>}
      {notice && <p>Refresh decisions to check the remaining proposals.</p>}
      <FormButton size="sm" variant="ghost" onClick={selection.close}>Return to proposals</FormButton>
    </>}
  </div>;

  const pageNumber = cursors.length;
  return <div className="space-y-4">
    <h5 tabIndex={-1} ref={heading} className="font-medium">Decisions and feedback · {edition[target.app]}</h5>
    {messages}
    {page && <MemoryRows controls={controls} key={pageNumber} page={page} partial={pageNumber > 1 || page.next !== null} />}
    {(pageNumber > 1 || page?.next != null) && <div role="group" aria-label="History pages" className="flex flex-wrap items-center gap-2">
      <FormButton size="sm" disabled={busy || pageNumber === 1} onClick={() => void load(cursors.slice(0, -1))}>Previous page</FormButton>
      <span>Page {pageNumber}</span>
      <FormButton size="sm" disabled={busy || page?.next == null}
        onClick={() => { if (page?.next != null) void load([...cursors, page.next]); }}>Next page</FormButton>
    </div>}

    {older && <div className="space-y-2">
      {older.intent ? <>
        <p role="status">{unknown} This record has changed. Check the history for your original feedback.</p>
        <details><summary className="cursor-pointer">Show your submitted words and reason</summary>
          <p className={prose}>{older.text}</p><p className={prose}>{older.reason}</p>
        </details>
      </> : <>
        <p role="status">You have unsent feedback for an earlier version of this record.</p>
        <FormButton size="sm" disabled={!page || busy || !!(draft.text || draft.reason)} onClick={() => {
          session.drafts.delete(memoryKey(older.target));
          save({ target, text: older.text, reason: older.reason });
          requestAnimationFrame(() => { if (current()) words.current?.focus(); });
        }}>Restore draft here</FormButton>
      </>}
    </div>}
    {!older && (page || draft.text || draft.reason) && <form onSubmit={submit} className="space-y-2 border-t border-form-line pt-3">
      <h5 className="font-medium">Record original feedback</h5>
      {!busy && draft.intent && <p role="alert">{unknown}{!rejected && " You can retry the same submission."}</p>}
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        <label className="block space-y-1">
          <span>Your exact words</span>
          <textarea ref={words} className="fm-field block" rows={3} required aria-describedby={limitId} value={draft.text} readOnly={!!draft.intent}
            onChange={event => save({ ...draft, text: event.target.value })} />
        </label>
        <label className="block space-y-1">
          <span>Reason</span>
          <textarea className="fm-field block" rows={2} required aria-describedby={limitId} value={draft.reason} readOnly={!!draft.intent}
            onChange={event => save({ ...draft, reason: event.target.value })} />
        </label>
      </fieldset>
      <p id={limitId} className="text-xs text-muted-foreground">Use up to 4,000 characters in each field.</p>
      {((draft.text && !validWords) || (draft.reason && !validReason)) &&
        <p className="text-form-danger">Enter words and a reason within the limit.</p>}
      <FormButton size="sm" type="submit" disabled={busy || !page || !!pending || !valid || rejected}>
        {draft.intent ? "Retry same feedback" : "Record feedback"}
      </FormButton>
      {!busy && page && draft.intent && <FormButton size="sm" variant="ghost" onClick={() => void load(cursors)}>Check history</FormButton>}
    </form>}
  </div>;
}

function MemoryRows({ page, partial, controls }: { page: MemoryPage; partial: boolean; controls: (row: MemoryRow) => ReactNode }) {
  const sources = useRef(new Map<string, HTMLDetailsElement>()).current;
  const active = page.rows.filter(row => row.current);
  const drafts = page.rows.filter(row => row.head && row.status === "draft");
  const originals = page.rows.filter(row => row.kind === "feedback");
  const past = page.rows.filter(row => row.kind !== "feedback" && !row.current && !(row.head && row.status === "draft"));

  function showSource(recordId: string) {
    const source = sources.get(recordId);
    if (!source) return;
    source.open = true;
    source.querySelector("summary")?.focus();
  }
  const entry = (row: MemoryRow) => <li key={row.eventId} className="space-y-1 rounded-md bg-form-soft p-2">
    <p className="text-xs font-medium text-muted-foreground">{row.kind === "goal" ? "Goal" : "Decision"}
      {row.status === "dismissed" ? " · Dismissed" : ""}</p>
    <p className={prose}>{row.text}</p>
    <details><summary className="cursor-pointer">Reason</summary><p className={prose}>{row.reason}</p></details>
    {row.feedback && <FormButton size="sm" variant="link" onClick={() => showSource(row.feedback!.recordId)}>Show original feedback</FormButton>}
    {controls(row)}
  </li>;
  return <div className="space-y-3">
    {partial && <p className="text-muted-foreground">This page shows part of the history. Other pages can contain more decisions and feedback.</p>}
    {!page.rows.length && <p>No decisions or feedback recorded in this history.</p>}
    {!!active.length && <div className="space-y-1"><h5 className="font-medium">Current decisions and goals</h5><ul className="space-y-1">{active.map(entry)}</ul></div>}
    {!!drafts.length && <div className="space-y-1"><h5 className="font-medium">Pending changes</h5><ul className="space-y-1">{drafts.map(entry)}</ul></div>}
    {!!originals.length && <div className="space-y-1">
      <h5 className="font-medium">Original feedback</h5>
      {originals.map(row => <details key={row.eventId} className="rounded-md bg-form-soft p-2" ref={element => {
        if (element) sources.set(row.recordId, element);
        else sources.delete(row.recordId);
      }}>
        <summary className="cursor-pointer">Feedback · <time dateTime={row.at}>{new Date(row.at).toLocaleString()}</time></summary>
        <p className={prose}>{row.text}</p><p className="mt-1 font-medium">Reason</p><p className={prose}>{row.reason}</p>
        {controls(row)}
      </details>)}
    </div>}
    {!!past.length && <details>
      <summary className="cursor-pointer font-medium">Earlier revisions</summary><ul className="mt-1 space-y-1">{past.map(entry)}</ul>
    </details>}
  </div>;
}
