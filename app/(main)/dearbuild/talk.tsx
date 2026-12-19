"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { withoutPlan } from "@/lib/build/playbook";
import { jobsOfTalk, talkIdOfJob, talkWords } from "@/lib/build/conversations";
import { workStatus } from "@/lib/build/features";
import type { TalkMessage, TalkPlan } from "@/lib/build/talk";
import type { TalkSubject } from "@/lib/build/talk-subject";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { useDiscussion } from "./use-discussion";
import type { DiscussionView } from "./product-discussions";
import { btn, solid } from "./ui";
import { cp, Dot, stateWord, WorkflowControls, type Job } from "./progress";
import { useBuildRequests } from "./access-boundary";
import { editionName, isSubjectConflict, reviewSubjectText, selectionIsCurrent, type TalkSelection } from "./talk-selection";
import type { ProductMemorySession } from "./product-memory";
import { TalkPreview } from "./talk-preview";

export type Talk = { id: string; title: string; state: string; threadId: string | null; profile: { id?: string; model?: string } | null; messages: TalkMessage[]; plan: TalkPlan | null; error: string | null; updatedAt: string };
export type PastTalk = Pick<Talk, "id" | "title" | "state" | "threadId" | "plan" | "updatedAt">;
export type TalkDraft = { text: string; selection?: TalkSelection; profileId?: string; rejected?: TalkSubject;
  previewRejected?: Pick<TalkSelection, "id" | "revision">;
  position?: { start: number; end: number; direction: HTMLTextAreaElement["selectionDirection"]; scrollTop: number } };
/** What the conversation sheet shows: one conversation, a new one (optionally seeded), or the archived list. */
export type TalkView = DiscussionView | { mode: "talk"; id: string } | { mode: "new"; draft?: TalkDraft; n: number; returning?: boolean } | { mode: "past" } | null;

const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
const live = (t: Pick<Talk, "state">) => ["queued", "thinking"].includes(t.state);
const needsYou = (t: Talk) => t.state === "waiting" || t.state === "error" || (!!t.plan?.items.length && t.plan.started.length < t.plan.items.length);

/**
 * Talk, out of the way: one line to start a conversation, the open ones as chips, and past conversations behind a link.
 * Conversations open in a side sheet so the Product list never moves.
 */
export function TalkEntry({ talks, past, open, subjectReviews }: { talks: Talk[]; past: number; open: (view: TalkView) => void; subjectReviews: ReadonlySet<string> }) {
  return <section aria-label="Talk to DearBuild" className="space-y-2">
    <div className="flex items-center gap-3">
      <button onClick={() => open({ mode: "new", n: Date.now() })} className="flex min-w-0 flex-1 items-center gap-3 rounded-full bg-form-soft px-4 py-2.5 text-left text-sm text-form-muted hover:bg-form-soft-hover focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h7A2.5 2.5 0 0 1 16 5.5v5a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 0 1 4 10.5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
        <span className="truncate">Talk to DearBuild</span>
      </button>
      {past > 0 && <button onClick={() => open({ mode: "past" })} className="shrink-0 text-sm text-muted-foreground underline underline-offset-2">Past conversations · {past}</button>}
    </div>
    {talks.length > 0 && <div className="flex flex-wrap items-center gap-1.5 px-1 text-sm"><span className="mr-1 text-xs text-muted-foreground">Open:</span>
      {talks.map(t => {
        const review = subjectReviews.has(t.id);
        const attention = review || live(t) || needsYou(t);
        return <button key={t.id} onClick={() => open({ mode: "talk", id: t.id })} title={review ? reviewSubjectText : talkWords(t)}
        className="inline-flex max-w-[22rem] items-center gap-1.5 rounded-full bg-form-soft px-3 py-1 hover:bg-form-soft-hover focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
          <Dot status={attention ? "doing" : "idea"} /><span className="truncate">{t.title}</span>
          {attention && <span className="shrink-0 text-xs text-muted-foreground">{review ? "review subject" : t.state === "queued" ? "queued" : t.state === "thinking" ? "replying" : "needs you"}</span>}
        </button>;
      })}
    </div>}
  </section>;
}

type SheetProps = { view: TalkView; setView: (v: TalkView) => void; talks: Talk[]; past: PastTalk[]; jobs: Job[]; paused: boolean; blocker: string | null;
  isCurrentView: (v: TalkView) => boolean; reload: () => Promise<unknown>; models: { id: string; name: string }[]; reveal: (jobId: string) => void;
  nodes: ReadonlyMap<string, WorkspaceNode>; memory: ProductMemorySession; subjectReviews: ReadonlySet<string>; requireSubjectReview: (ids: string[]) => void;
  reviewInProduct: (id: string, draft?: TalkDraft) => void };
/** The conversation sheet: a conversation with its plan linked to Product, a new conversation, or past conversations. */
export function TalkSheet({ view, setView, isCurrentView, talks, past, jobs, paused, blocker, reload, models, reveal, nodes, memory, subjectReviews, requireSubjectReview, reviewInProduct }: SheetProps) {
  const { read, command, isDenied } = useBuildRequests();
  const pending = useRef<TalkView>(null);
  const [busyView, setBusyView] = useState<TalkView>(null);
  const [writeError, setWriteError] = useState<{ view: TalkView; text: string } | null>(null);
  const [readError, setReadError] = useState<{ view: TalkView; text: string } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const productFallbacks = useRef<HTMLElement[]>([]);
  const leavingForProduct = useRef(false);
  const [loaded, setLoaded] = useState<Talk | null>(null);
  const id = view?.mode === "talk" ? view.id : null;
  const listed = talks.find(t => t.id === id);
  const discussion = view?.mode === "discussion" ? view : undefined;
  const scoped = useDiscussion(discussion, talks, past, isCurrentView, setView, requireSubjectReview);
  const talk = discussion ? scoped.talk : listed ?? (id && loaded?.id === id ? loaded : null);
  const inSnapshot = !!listed;
  const subjectReview = !!talk && (talk.plan?.subjectReview === true || subjectReviews.has(talk.id) ||
    !!discussion && (discussion.item.review || discussion.item.subjectRevision !== discussion.target.revision));
  const busy = (view !== null && busyView === view) || (!!discussion && scoped.behind);
  const error = (writeError?.view === view && writeError.text) || (readError?.view === view && readError.text);
  // A task opens a read-only mirror of its execution thread; archived talks load on demand.
  useEffect(() => {
    if (!id || inSnapshot) return;
    let cancelled = false;
    let latest = 0;
    const fetchTalk = async () => {
      if (isDenied()) return;
      const request = ++latest;
      try {
        const value = id.startsWith("job:")
          ? await command<Talk>({ action: "talk-job", id: id.slice(4) })
          : await read<Talk>(`?talk=${encodeURIComponent(id)}`);
        if (cancelled || !isCurrentView(view) || request !== latest || isDenied()) return;
        if (value.plan?.subjectReview) requireSubjectReview([value.id]);
        setLoaded(value);
        setReadError(null);
        if (id.startsWith("job:")) setView({ mode: "talk", id: value.id });
      } catch (e) {
        if (!cancelled && isCurrentView(view) && request === latest && !isDenied())
          setReadError({ view, text: e instanceof Error ? e.message : "Couldn't open it." });
      }
    };
    void fetchTalk();
    const timer = setInterval(() => void fetchTalk(), 4000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [id, inSnapshot, view, setView, isCurrentView, read, command, isDenied, requireSubjectReview]);
  // Poll faster while a reply is on its way; the page's normal refresh is slower.
  const working = talks.some(live);
  useEffect(() => { if (!working) return; const timer = setInterval(() => void reload(), 3000); return () => clearInterval(timer); }, [working, reload]);
  async function post(input: object, rejectSubject?: () => void) {
    const active = () => isCurrentView(view) && !isDenied() && (!discussion || discussion.current());
    if (!view || pending.current === view || !active()) return null;
    if (subjectReview) return null;
    const finishWrite = discussion ? scoped.beginWrite() : undefined;
    if (finishWrite === false) return null;
    pending.current = view;
    setBusyView(view);
    setWriteError(null);
    try {
      const value = await command<Partial<Talk>>(input, !!discussion);
      if (!active()) return null;
      if (discussion) {
        if (!scoped.accept(value)) return null;
        if ("action" in input && input.action === "talk") discussion.saveDraft("");
      } else if (value?.id && Array.isArray(value.messages)) {
        setLoaded(value as Talk);
        if (value.plan?.subjectReview) requireSubjectReview([value.id]);
      }
      await reload();
      return active() ? value : null;
    } catch (e) {
      if (isDenied()) return null;
      if (discussion) {
        if (active() && isSubjectConflict(e)) requireSubjectReview([discussion.item.talkId]);
        scoped.fail();
        return null;
      }
      if (isSubjectConflict(e) && talk) {
        const job = jobs.find(j => j.id === talk.plan?.executionJobId);
        const planningId = job ? talkIdOfJob(job) : talk.id;
        if (planningId) requireSubjectReview([planningId]);
      }
      if (active()) {
        if (rejectSubject && isSubjectConflict(e)) rejectSubject();
        else setWriteError({ view, text: e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e instanceof Error ? e.message : String(e) });
      }
      return null;
    } finally {
      finishWrite?.();
      if (!isDenied() && pending.current === view) {
        pending.current = null;
        setBusyView(null);
      }
    }
  }
  const review = (id: string, draft?: TalkDraft) => {
    leavingForProduct.current = true;
    reviewInProduct(id, draft);
  };
  const discussionStatus = subjectReview ? "Review required" : scoped.behind ? "Checking changes…"
    : talk ? talkWords(talk) : "Checking discussion…";
  const title = view?.mode === "past" ? "Past conversations" : view?.mode === "new" ? "New conversation" : talk?.title ?? "Conversation";
  return <Sheet open={!!view} onOpenChange={o => { if (!o) setView(null); }}>
    <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 focus:outline-none sm:max-w-xl"
      // Reading a conversation shouldn't raise the iPad keyboard or highlight a button; a new one focuses its box.
      onOpenAutoFocus={event => {
        if (view?.mode !== "new" || !view.returning)
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const overview = discussion && returnFocus.current?.closest("section");
        productFallbacks.current = overview ? [
          overview.querySelector("h4"),
          overview.closest('li[id^="item-"]')?.querySelector("button"),
          document.getElementById("product-heading"),
        ].filter((el): el is HTMLElement => !!el) : [];
        event.preventDefault();
        const content = event.currentTarget as HTMLElement;
        const field = view?.mode === "new" && content.querySelector<HTMLElement>("[data-talk-initial-focus]");
        (field || content).focus({ preventScroll: true });
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const product = leavingForProduct.current;
        leavingForProduct.current = false;
        const opener = returnFocus.current?.isConnected ? returnFocus.current
          : productFallbacks.current.find(element => element.isConnected)
          ?? document.querySelector<HTMLElement>('[aria-label="Talk to DearBuild"] button');
        const target = product ? document.querySelector<HTMLElement>("[data-product-destination]")
          ?? document.getElementById("dearbuild-return-to-draft")
          ?? opener : opener;
        target?.focus({ preventScroll: true });
      }}>
      <div className="space-y-1 border-b px-5 pb-3 pr-12 pt-5">
        <SheetTitle className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{title}</SheetTitle>
        <SheetDescription className="text-xs">{view?.mode === "past" ? "Archived when their work was done, or when you closed them. Open one to read it or reopen it."
          : view?.mode === "new" ? "DearBuild asks questions, checks the code, then proposes small tasks you start with one tap."
          : discussion ? `${editionName[discussion.target.app]} · Product revision ${discussion.item.subjectRevision} · ${discussionStatus}`
          : subjectReview ? "The Product record needs review."
          : talk?.state === "execution" ? "Execution conversation · synced from T3 on the Mac." : talk ? talkWords(talk) : "Loading…"}</SheetDescription>
      </div>
      {view?.mode === "past" && <PastList past={past} open={id => setView({ mode: "talk", id })} />}
      {view?.mode === "new" && <Composer key={view.n} draft={view.draft} nodes={nodes} busy={busy} models={models} review={review}
        preview={{ session: memory, isCurrentView: () => isCurrentView(view) }}
        onSend={async (text, profileId, subject, rejectSubject) => {
        const r = await post({ action: "talk", text, ...(profileId ? { profileId } : {}), ...(subject ? { subject } : {}) }, rejectSubject);
        if (isDenied() || !isCurrentView(view)) return false;
        if (r?.id) setView({ mode: "talk", id: r.id });
        return !!r;
      }} />}
      {(view?.mode === "talk" || view?.mode === "discussion") && talk && <Conversation discussion={discussion} key={talk.id} talk={talk} jobs={jobs} busy={busy} paused={paused} blocker={blocker} models={models} post={post} reveal={id => { leavingForProduct.current = true; reveal(id); }} openTalk={id => setView({ mode: "talk", id })}
        subjectReview={subjectReview} review={discussion ? () => setView(null) : review}
        archive={async () => { if (await post({ action: "talk-archive", id: talk.id }) && !isDenied()) setView(null); }}
        reopen={async () => { const r = await post({ action: "talk-reopen", id: talk.id }); if (r && !isDenied()) setLoaded({ ...talk, ...r }); }} />}
      {error && <p role="alert" className="border-t px-5 py-2 text-sm text-form-danger">{error}</p>}
    </SheetContent>
  </Sheet>;
}

function PastList({ past, open }: { past: PastTalk[]; open: (id: string) => void }) {
  if (!past.length) return <p className="p-5 text-sm text-muted-foreground">No past conversations.</p>;
  return <ul className="flex-1 divide-y overflow-y-auto">{past.map(t => <li key={t.id}><button onClick={() => open(t.id)} className="w-full px-5 py-3 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
    <span className="block text-sm font-medium">{t.title}</span>
    <span className="block text-xs text-muted-foreground">{t.plan?.archived ? `${day(t.plan.archived.at)} · ${t.plan.archived.by === "auto" ? t.plan.archived.reason : "Closed by you."}` : `Archived · ${day(t.updatedAt)}`}</span>
  </button></li>)}</ul>;
}

function Composer({ draft, saveDraft, nodes, busy, models, onSend, review, preview, reply, maxLength = 8000, minLength = 1 }: {
  draft?: TalkDraft; saveDraft?: (text: string) => void; nodes?: ReadonlyMap<string, WorkspaceNode>; busy: boolean; models: { id: string; name: string }[];
  onSend: (text: string, profileId?: string, subject?: TalkSubject, rejectSubject?: () => void) => Promise<boolean>;
  review?: (id: string, draft: TalkDraft) => void; reply?: boolean; maxLength?: number; minLength?: number;
  preview?: { session: ProductMemorySession; isCurrentView: () => boolean };
}) {
  const [text, setText] = useState(draft?.text ?? ""), [model, setModel] = useState(draft?.profileId ?? "auto");
  const [selection, setSelection] = useState(draft?.selection);
  const [rejected, setRejected] = useState(draft?.rejected);
  const [previewRejected, setPreviewRejected] = useState(draft?.previewRejected);
  const message = useRef<HTMLTextAreaElement>(null);
  const position = draft?.position;
  useLayoutEffect(() => {
    const field = message.current;
    if (!field || !position) return;
    field.setSelectionRange(position.start, position.end, position.direction);
    field.scrollTop = position.scrollTop;
  }, [position]);
  const subject = selection?.edition && { id: selection.id, revision: selection.revision, app: selection.edition };
  const stale = selection && ((nodes && !selectionIsCurrent(selection, nodes)) ||
    (subject && rejected?.id === subject.id && rejected.revision === subject.revision && rejected.app === subject.app));
  const profileId = model === "auto" ? undefined : model;
  const reviewDraft = (id: string) => {
    const field = message.current;
    const position = field && { start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection, scrollTop: field.scrollTop };
    review?.(id, { text, selection, profileId, rejected, previewRejected, position: position ?? undefined });
  };
  const canSend = !busy && text.trim().length >= minLength && (!selection || (!!subject && !stale));
  const send = async () => {
    if (canSend && await onSend(text.trim(), profileId, subject, subject ? () => setRejected(subject) : undefined)) { setText(""); saveDraft?.(""); }
  };
  return <div className={`min-h-0 space-y-2 overflow-y-auto px-5 py-4 ${reply ? "border-t" : ""}`}>
    {selection && <div role="group" aria-label="Product subject" className="space-y-2 rounded-lg bg-form-soft p-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium">{selection.name}{selection.edition && ` · ${editionName[selection.edition]}`}</p>
          <p className="break-words text-xs text-muted-foreground">Record {selection.id} · Revision {selection.revision}</p>
        </div>
        <button className={btn} disabled={busy} onClick={() => { setSelection(undefined); message.current?.focus(); }}>Remove subject</button>
      </div>
      {selection.availableIn === "both" && <label className="block space-y-1 text-xs">
        <span>Edition</span>
        <select data-talk-initial-focus={!selection.edition ? "" : undefined} value={selection.edition ?? ""} disabled={busy}
          className="fm-field block !min-h-8 !w-auto"
          onChange={event => {
            const edition = event.target.value;
            if (edition === "estio" || edition === "substo") setSelection({ ...selection, edition });
          }}>
          <option value="" disabled>Choose an edition</option>
          <option value="estio">Estio</option>
          <option value="substo">Substo</option>
        </select>
      </label>}
      {stale && <div className="space-y-2">
        <p role="alert" className="text-sm text-form-danger">{reviewSubjectText}</p>
        {review && <button className={btn} disabled={busy} onClick={() => reviewDraft(selection.id)}>Review in Product</button>}
      </div>}
    </div>}
    <div className="flex items-end gap-2">
      <textarea ref={message} data-talk-initial-focus={!reply && (!selection || selection.edition || stale) ? "" : undefined}
        aria-label="Message" rows={reply ? 2 : 4} value={text} readOnly={busy} maxLength={maxLength} onChange={e => { setText(e.target.value); saveDraft?.(e.target.value); }}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }}
        placeholder={reply ? "Reply…" : "What do you want to build or change?"} className="fm-field min-w-0 flex-1" />
      <button disabled={!canSend} onClick={() => void send()} className={solid}>Send</button>
    </div>
    {!reply && models.length > 1 && <select aria-label="Model for this conversation" disabled={busy} className="fm-field !min-h-8 !w-auto text-xs" value={model} onChange={e => setModel(e.target.value)}><option value="auto">Model: Auto</option>{models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
    {preview && <TalkPreview {...preview} text={text} selection={selection} stale={!!stale} sending={busy}
      rejected={!!selection && previewRejected?.id === selection.id && previewRejected.revision === selection.revision}
      reject={({ id, revision }) => setPreviewRejected({ id, revision })} review={reviewDraft} />}
  </div>;
}

function Conversation({ discussion, talk, jobs, busy, paused, blocker, models, post, reveal, openTalk, archive, reopen, subjectReview, review }: { discussion?: DiscussionView; talk: Talk; jobs: Job[]; busy: boolean; paused: boolean; blocker: string | null; models: { id: string; name: string }[];
  post: (command: object) => Promise<unknown>; reveal: (jobId: string) => void; openTalk: (id: string) => void; archive: () => void; reopen: () => void;
  subjectReview: boolean; review: (id: string) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!talk.plan?.historyMore) end.current?.scrollIntoView({ block: "nearest" }); }, [talk.id, talk.messages.length, talk.state, talk.plan?.historyMore]);
  const archived = talk.state === "archived", plan = talk.plan?.items.length ? talk.plan : null;
  const execution = talk.state === "execution", jobId = talk.plan?.executionJobId, job = jobs.find(j => j.id === jobId);
  const planningId = (job?.checkpoint as { talkId?: string } | null)?.talkId;
  const started = jobsOfTalk(talk, jobs), allStarted = !!plan && plan.started.length >= plan.items.length;
  const subject = talk.plan?.subject;
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5 text-xs text-muted-foreground">
      {talk.profile && <span>Talking with {models.find(m => m.id === talk.profile!.id)?.name ?? talk.profile.model}</span>}
      {talk.threadId && !subjectReview && <a className="underline" href={`t3-thread://v1/${talk.threadId}`}>Open in T3</a>}
      {execution && planningId && <button className="underline" onClick={() => openTalk(planningId)}>Planning conversation</button>}
      <span className="ml-auto" />
      {discussion ? <button className={btn} onClick={() => review(discussion.target.id)}>Back to discussions</button>
        : subjectReview ? null : execution ? <span className="font-medium text-foreground">{job ? stateWord(job) : "Task conversation"}</span> : archived ? <button className={btn} disabled={busy} onClick={reopen}>Reopen</button>
        : <button className={btn} disabled={busy} onClick={archive} title="Archive: it moves to Past conversations; you can reopen it">Done with this conversation</button>}
    </div>
    {subjectReview && <div className="space-y-2 border-b px-5 py-3">
      <p role="status" className="text-sm text-form-danger">{reviewSubjectText}</p>
      {subject && !discussion && <button className={btn} onClick={() => review(subject.id)}>Review in Product</button>}
    </div>}
    <div className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
      {execution && job && <WorkflowControls job={job} busy={busy} send={async command => !!await post(command as object)} />}
      {execution && jobId && <button className="text-sm underline" onClick={() => reveal(jobId)}>Back to task</button>}
      {talk.plan?.historyMore && <div className="text-xs text-muted-foreground">
        {(talk.plan.historyLimit ?? 60) < 1000 && !archived && !subjectReview ? <button disabled={busy} className={btn} onClick={() => void post({ action: "talk-history", id: talk.id })}>Load earlier messages</button> : <p>Earlier messages are available in T3.</p>}
      </div>}
      {talk.plan?.historyShortened && <p className="text-xs text-muted-foreground">Very long messages are shortened here. Open in T3 to read them in full.</p>}
      {talk.messages.map(m => { const shown = m.role === "agent" && !execution ? withoutPlan(m.text) : m.text; return shown && <div key={m.id} className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${m.role === "owner" ? "ml-auto bg-form-ink text-form-canvas" : "bg-form-soft"}`}>{shown}</div>; })}
      {!talk.messages.length && <p className="text-sm text-muted-foreground">Waiting for the Mac to sync this conversation…</p>}
      {(plan || started.length > 0) && <div className="space-y-2 rounded-lg bg-form-soft p-3">
        <p className="text-sm font-medium">{plan ? `Plan · ${plan.items.length} task${plan.items.length === 1 ? "" : "s"}` : "Work it started"}</p>
        {started.length > 0 || !plan ? <ul className="space-y-1">{started.map(j => <li key={j.id} className="flex items-start gap-2.5 text-sm">
          <Dot status={workStatus(j) ?? "idea"} className="mt-1.5" />
          <span className="min-w-0 flex-1"><span className="font-medium">{j.spec.title}</span><span className="block text-xs text-muted-foreground">{stateWord(j).replace(/^./, c => c.toUpperCase())}</span></span>
          <button className="shrink-0 text-sm underline underline-offset-2" onClick={() => reveal(j.id)}>Open in Product</button></li>)}
          {plan && started.length < plan.started.length && <li className="text-xs text-muted-foreground">Older tasks are no longer listed on the page.</li>}</ul>
          : <><ol className="space-y-1.5">{plan.items.map((item, i) => { const it = item as { title: string; outcome: string; scope: string[] }; return <li key={i} className="text-sm"><span className="font-medium">{i + 1}. {it.title}</span><span className="block text-xs text-muted-foreground">{it.outcome}</span></li>; })}</ol></>}
            {plan && !allStarted && !archived && !subjectReview && <div className="flex flex-wrap items-center gap-2"><button disabled={busy || !!blocker} className={solid} onClick={() => void post({ action: "talk-start", id: talk.id, runId: plan.runId })}>Start {plan.items.length === 1 ? "it" : `all ${plan.items.length}`}</button>
              <span className="text-xs text-muted-foreground">{blocker ?? (paused ? "Starting also resumes the paused queue." : "Tasks continue in the linked conversation. Merge and deployment need separate approval.")}</span></div>}
        {allStarted && !archived && <p className="text-xs text-muted-foreground">This conversation archives itself when all its tasks are done.</p>}
      </div>}
      <div ref={end} />
    </div>
    {execution && (job && !cp(job).result?.needsAnswer && ["review", "failed"].includes(job.state) ? <div>
      <p className="border-t px-5 pt-3 text-xs text-muted-foreground">Reply to continue this task in the same scope. Sending queues another attempt{paused ? " while the queue is paused" : ""}.</p>
      <Composer key={job.id} minLength={3} maxLength={2000} reply busy={busy} models={models} onSend={async text => text.trim().length >= 3 && !!await post({ action: "redo", id: job.id, revision: job.revision, note: text })} />
    </div> : <p className="border-t px-5 py-3 text-xs text-muted-foreground">{job?.state === "working" ? "Work is running. Reply here when its result is ready, or open T3 to follow the live thread." : "Open in T3 to continue the conversation. Changes to a completed task need a new approved task."}</p>)}
    {!execution && !archived && !subjectReview && <Composer reply draft={discussion && { text: discussion.draft }} saveDraft={discussion?.saveDraft} busy={busy} models={models} onSend={async text => !!await post({ action: "talk", talkId: talk.id, text })} />}
  </>;
}
