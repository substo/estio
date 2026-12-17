"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { lensLabels } from "@/lib/studio/knowledge-screens-presenter";
import { isKnowledgeLens } from "@/lib/studio/knowledge-base-policy";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { subjectChangeHref } from "@/lib/studio/knowledge-v2-review-policy";
import { evidenceHref } from "@/lib/studio/knowledge-evidence-policy";
import type { KnowledgeAnswerScope, KnowledgeAnswerTurn } from "@/lib/studio/knowledge-agent/answer";
import { EvidenceLink, restoreEvidenceFocus } from "../../evidence/evidence-link";
import { projectLearningDetail } from "@/lib/studio/knowledge-project-learning-status";
import { askKnowledge, decideKnowledgeSetupProposal, readKnowledgeAnswer, readKnowledgeConversation, readKnowledgeLearning, type SetupProposal, type SetupState } from "../../_review/discussion-actions";
import { useOptionalKnowledgeChatPanel, type KnowledgePanelMessage, type KnowledgeProjectSelection } from "../../../../_components/knowledge-chat-panel";
import { AssistantOptions } from "../../../../_components/assistant-options";
import { useKnowledgeDraftsReady } from "../../../../_components/knowledge-erasure-browser";
import { useStudioCommand } from "../../../../_components/use-studio-command";
import { useAdaptiveRefresh, useBackoffRefresh } from "../../../../_components/auto-refresh";

const sentMessages = new WeakSet<object>();
const scopeLabel = { topic: "This topic", subject: "This subject", all: "All subjects" };
const outcomeLabel = { known: "Known", uncertain: "Uncertain", unknown: "Unknown" };

export function KnowledgeAnswerCard({ turn, learn, subjectId }: { turn: KnowledgeAnswerTurn; learn?: () => void; subjectId?: string }) {
  if (turn.erased) return <p role="status">A privacy erasure removed this saved answer.</p>;
  return <article className="space-y-2 break-words rounded-md border border-[var(--studio-line)] px-2.5 py-1.5">
    {turn.status === "queued" && <p role="status">Waiting for your paired Mac. Your question is saved.</p>}
    {turn.status === "running" && <p role="status">Reading Knowledge on your Mac…</p>}
    {turn.status === "failed" && <p role="status">Ask AI stopped. Send the question again to retry.</p>}
    {turn.outcome && <p className="studio-status" data-status={outcomeLabel[turn.outcome]}>{outcomeLabel[turn.outcome]}</p>}
    {turn.decision && <p role="status">{turn.decision.status === "applied" ? "Decision saved to Knowledge."
      : turn.decision.status === "pending" ? "Decision saved for review."
      : turn.decision.status === "authority_required" ? "A decision-maker must submit this decision."
      : turn.decision.status === "stale" ? "Knowledge changed during this turn. Review the current takeaway and send the decision again."
      : "Decision recording is unavailable."}
      {turn.decision.receiptId && subjectId && ["applied", "pending"].includes(turn.decision.status) && <>{" "}
        <Link className="underline" href={subjectChangeHref(subjectId, turn.decision.receiptId)}>Open change</Link></>}
    </p>}
    {turn.outcome === "uncertain" && turn.missing && <p>Missing evidence for <q>{turn.missing}</q>.</p>}
    {turn.outcome === "uncertain" && !turn.missing && !turn.disputes?.length && <p>Available evidence is incomplete or conflicts.</p>}
    {turn.outcome === "unknown" && <p>I could not find a supported answer in the selected Knowledge.</p>}
    {turn.claims.length > 0 && !!(turn.disputes?.length || turn.discussionQuotes?.length) && <h3 className="font-medium">Accepted evidence</h3>}
    {turn.claims.length > 0 && <ul className="space-y-2">
      {turn.claims.map((claim, index) => <li key={`${claim.evidenceId}:${claim.revision}:${claim.asOf ?? ""}`}>
        <span className="whitespace-pre-wrap">{claim.text}</span>{" "}
        {claim.asOf && <span className="text-sm text-muted-foreground">As of <time dateTime={claim.asOf}>{claim.asOf}</time>{" "}</span>}
        <EvidenceLink className="studio-chip knowledge-bullet-citation" openerId={`ask-evidence-${turn.id}-${index}`}
          aria-label={`Open saved evidence ${index + 1}`} href={evidenceHref(claim.statementId, claim.revision, claim.evidenceId)}>
          {index + 1}
        </EvidenceLink>
      </li>)}
    </ul>}
    {!!turn.disputes?.length && <section aria-label="Disputed evidence">
      <h3 className="font-medium">Disputed evidence</h3>
      <ul className="space-y-2">{turn.disputes.map(dispute => <li key={dispute.id} className="border-l-2 border-[var(--studio-line)] pl-2">
        {dispute.quotes.map((quote, index) => <blockquote key={index} className="whitespace-pre-wrap">{quote}</blockquote>)}
        {dispute.statementId && dispute.revision && <EvidenceLink className="studio-chip"
          openerId={`ask-dispute-${turn.id}-${dispute.id}`} href={evidenceHref(dispute.statementId, dispute.revision, dispute.id)}>Open disputed citation</EvidenceLink>}
      </li>)}</ul>
    </section>}
    {!!turn.discussionQuotes?.length && <section aria-label="Proposal evidence">
      <h3 className="font-medium">Proposal evidence</h3>
      {turn.discussionQuotes.map((quote, index) => <blockquote key={index} className="whitespace-pre-wrap">{quote}</blockquote>)}
    </section>}
    {learn && (turn.outcome === "unknown" || turn.outcome === "uncertain") &&
      <Button type="button" className="studio-action studio-action-compact" size={null} variant={null} onClick={learn}>Learn from a source</Button>}
  </article>;
}

export function SetupProposalCard({ locationId, subjectId, proposal, onDone }: { locationId: string; subjectId: string; proposal: SetupProposal; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = useKnowledgeRequestIds();
  async function decide(decision: "keep" | "skip") {
    const key = `${proposal.id}:${decision}`;
    setBusy(true);
    setError("");
    try {
      const result = await decideKnowledgeSetupProposal(locationId, { requestId: ids.idFor(key), subjectId, proposalId: proposal.id, decision });
      if (!result.ok) { setError(result.error); return; }
      ids.complete(key);
      onDone();
    } catch {
      setError("The decision could not be confirmed. Retry to check the same request.");
    } finally {
      setBusy(false);
    }
  }

  function topics(parentIndex: number | null): ReactNode {
    const children = proposal.outline.flatMap((topic, index) => topic.parentIndex === parentIndex
      ? [<li key={index}>{topic.name}{topics(index)}</li>] : []);
    return children.length ? <ul className="list-disc space-y-0.5 pl-5">{children}</ul> : null;
  }

  return <section aria-label="Proposed subject setup" className="space-y-2 rounded-md border border-[var(--studio-line)] p-2.5 text-[length:var(--studio-text-control)]">
    <h3 className="font-medium">Proposed setup</h3>
    <p className="break-words">{proposal.goal}</p>
    <p className="break-words text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">Lenses: {proposal.lenses.map(lens => isKnowledgeLens(lens) ? lensLabels[lens] : lens).join(", ")}</p>
    <p className="break-words text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">{proposal.reason}</p>
    {proposal.outline.length > 0 && <div className="break-words"><h4 className="font-medium">Starting topics</h4>{topics(null)}</div>}
    <Link className="underline" href={`/studio/knowledge/subjects/${subjectId}/settings`}>Review suggested sources</Link>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex gap-2">
      <Button type="button" size={null} variant={null} className="studio-action studio-action-compact studio-action-primary" disabled={busy} onClick={() => void decide("keep")}>Accept setup</Button>
      <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" disabled={busy} onClick={() => void decide("skip")}>Skip</Button>
    </div>
  </section>;
}

type Learning = { learningRequestId: string; what: string } | { jobId: string };

export function KnowledgeAsk({ locationId, subjectId, setup, autoSend, setupAction, discussionId, turnId, draftScope, canLearn = true, onReturn }: {
  locationId: string; subjectId: string; setup: SetupState | null; autoSend?: KnowledgePanelMessage; setupAction?: ReactNode;
  discussionId?: string; turnId?: string; draftScope?: string; canLearn?: boolean; onReturn?: () => void;
}) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const focusTopic = panel?.knowledgeFocus?.topicId;
  const paste = useStudioCommand("/studio/knowledge/intake/api");
  const ids = useKnowledgeRequestIds();
  const field = useRef<HTMLTextAreaElement>(null);
  const scopeId = useId();
  const settings = useRef<HTMLDetailsElement>(null);
  const fieldId = useId();
  const [pickedScope, setPickedScope] = useState<KnowledgeAnswerScope>();
  const scope = discussionId ? "subject" : pickedScope === "topic" && (!focusTopic || focusTopic === subjectId) ? "subject" : pickedScope ?? (focusTopic && focusTopic !== subjectId ? "topic" : "subject");
  const [turns, setTurns] = useState<KnowledgeAnswerTurn[]>([]);
  const [checked, setChecked] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [draft, setDraft] = useState("");
  const draftsReady = useKnowledgeDraftsReady();
  const draftKey = draftScope ? `studio:ask-draft:v1:${draftScope}:${locationId}:${subjectId}:${discussionId ?? "subject"}` : undefined;
  useEffect(() => {
    if (!draftKey || !draftsReady) return;
    try { setDraft(sessionStorage.getItem(draftKey) ?? ""); } catch { /* Optional draft restoration. */ }
  }, [draftKey, draftsReady]);

  function updateDraft(text: string) {
    setDraft(text);
    if (!draftKey || !draftsReady) return;
    try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* Optional draft restoration. */ }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pasteMode, setPasteMode] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [notice, setNotice] = useState("");
  const [learning, setLearning] = useState<Learning>();
  const [learningUpdate, setLearningUpdate] = useState<string>();
  const [decidedProposal, setDecidedProposal] = useState<string>();
  const reading = useRef(false);
  const pendingDecisions = useRef(new Set<string>());
  const newlySaved = useRef(new Map<string, KnowledgeAnswerTurn>());
  const setupActive = setup?.status === "queued" || setup?.status === "running";
  const [pasteRefreshUntil, setPasteRefreshUntil] = useState(0);
  useBackoffRefresh(setupActive || pasteRefreshUntil > 0);

  useEffect(() => {
    if (!pasteRefreshUntil) return;
    const timeout = window.setTimeout(() => setPasteRefreshUntil(0), Math.max(0, pasteRefreshUntil - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [pasteRefreshUntil]);

  async function loadTurns() {
    if (reading.current) return;
    reading.current = true;
    try {
      const result = await readKnowledgeConversation(locationId, subjectId, turnId, discussionId);
      if (result.ok) {
        for (const turn of result.data) newlySaved.current.delete(turn.id);
        setTurns([...result.data, ...newlySaved.current.values()]);
        let changed = false;
        for (const turn of result.data) {
          if (turn.status !== "done" && turn.status !== "failed") continue;
          if (pendingDecisions.current.delete(turn.id) && (turn.decision?.status === "pending" || turn.decision?.status === "applied")) changed = true;
        }
        if (changed) router.refresh();
        setChecked(true);
        setDisconnected(false);
      } else if (result.status === 403 || result.status === 404 || result.status === 409) {
        newlySaved.current.clear();
        setTurns([]);
        setChecked(true);
        setDisconnected(false);
        setError(result.error);
      } else setDisconnected(true);
    } catch { setDisconnected(true); }
    finally { reading.current = false; }
  }

  useEffect(() => { if (!panel || panel.open) void loadTurns(); }, [locationId, subjectId, turnId, discussionId, panel?.open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!panel || panel.open) restoreEvidenceFocus(id => {
      const target = document.getElementById(id);
      return target?.getClientRects().length ? target : null;
    });
  }, [turns, panel?.open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!turnId || !panel?.open || !turns.some(turn => turn.id === turnId)) return;
    const message = document.getElementById(`ask-turn-${turnId}`);
    message?.focus({ preventScroll: true });
    message?.scrollIntoView({ block: "nearest" });
  }, [turnId, checked, panel?.open]); // eslint-disable-line react-hooks/exhaustive-deps
  const working = turns.some(turn => turn.status === "queued" || turn.status === "running");
  useAdaptiveRefresh((!panel || panel.open) && (working || disconnected || !checked), loadTurns);

  useAdaptiveRefresh(Boolean(learning), async () => {
    if (!learning) return;
    try {
      if ("learningRequestId" in learning) {
        const read = await readKnowledgeLearning(locationId, { requestId: learning.learningRequestId });
        if (!read.ok) {
          if (read.status < 500) { setError(read.error); setLearning(undefined); }
          return;
        }
        const status = read.data;
        if (!status || status.state === "preparing") return;
        setNotice(status.state === "ready" ? `Read ${learning.what}. Updates proposed.`
          : status.state === "none" ? `Read ${learning.what}. Nothing new to record.`
          : status.state === "missing" ? "The thread is unavailable."
          : status.state === "ambiguous" ? "Several threads match. Use a more specific name." : "Learning stopped. Try again.");
        setLearningUpdate(status.proposed ? status.href.split("update=")[1] : undefined);
        if (status.proposed) router.refresh();
      } else {
        const read = await readKnowledgeAnswer(locationId, { jobId: learning.jobId });
        if (!read.ok) {
          if (read.status < 500) { setError(read.error); setLearning(undefined); }
          return;
        }
        if (read.data.status === "working") return;
        const completed = [read.data.reply, projectLearningDetail(read.data.reason),
          read.data.applied ? `Applied ${read.data.applied} changes.` : undefined].filter(Boolean).join(" ") || "Project learning finished.";
        const provider = read.data.provider === "codex" ? "Codex" : read.data.provider === "claude" ? "Claude" : null;
        setNotice(read.data.status === "failed" ? projectLearningDetail(read.data.reason) ?? "Learning stopped. Check Studio Jobs for the reason." :
          provider ? `Used ${provider}. ${completed}` : completed);
        setLearningUpdate(read.data.firstUpdateId ?? undefined);
        router.refresh();
      }
      setLearning(undefined);
    } catch { /* Retry on the next active refresh or reconnect. */ }
  });

  useEffect(() => {
    if (autoSend && !sentMessages.has(autoSend) && !busy) {
      sentMessages.add(autoSend);
      void submit(autoSend.text, true, autoSend.project);
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(question: string, command = false, project?: KnowledgeProjectSelection) {
    if (!question || busy || paste.pending || paste.retry) return;
    if (question.length > 2000) { setError("Enter a question of 2,000 characters or fewer."); return; }
    const key = JSON.stringify([subjectId, scope, focusTopic, question, command, discussionId, project]);
    const requestId = ids.idFor(key);
    setBusy(true);
    setError("");
    try {
      const started = await askKnowledge(locationId, { requestId, subjectId, topicId: focusTopic ?? null, scope, question, ...(command && { command: true }), ...(project && { project }), ...(discussionId && { discussionId }) });
      if (!started.ok) { setError(started.error); return; }
      ids.complete(key);
      if ("projectSaved" in started.data) {
        setNotice("Local-only scope saved. Update the Studio companion on the registered Mac to start learning.");
        router.refresh();
      } else if ("learningRequestId" in started.data || "learn" in started.data) {
        setNotice("");
        setLearningUpdate(undefined);
        setLearning(started.data);
        if ("learn" in started.data) router.refresh();
      } else if (started.data.setup) router.refresh();
      else {
        if (!command) updateDraft("");
        if (!discussionId) pendingDecisions.current.add(requestId);
        const turn: KnowledgeAnswerTurn = {
          id: requestId, question, scope, topicId: scope === "topic" ? focusTopic ?? null : null, status: "queued", outcome: null, claims: [],
        };
        newlySaved.current.set(requestId, turn);
        setTurns(previous => previous.some(item => item.id === requestId) ? previous : [...previous, turn]);
      }
    } catch { setError("The question could not be confirmed. Send it again to check the same request."); }
    finally { setBusy(false); }
  }

  async function savePaste() {
    if (!draft.trim() || busy || paste.pending) return;
    setError("");
    const saved = await paste.run({
      action: "paste", requestId: crypto.randomUUID(), subjectId, topicId: focusTopic ?? null, text: draft, ...(localOnly ? { localOnly } : {}),
    });
    if (!saved?.ok) return;
    setPasteRefreshUntil(Date.now() + 90_000);
    updateDraft("");
    setPasteMode(false);
    setLocalOnly(false);
    setNotice(typeof saved.data.waitingReason === "string" ? `Paste saved. Waiting for an AI connection. ${saved.data.waitingReason}` : "Paste saved.");
  }

  function learn() {
    if (settings.current) settings.current.open = false;
    setPasteMode(true);
    field.current?.focus();
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (settings.current) settings.current.open = false;
    if (pasteMode) void savePaste();
    else void submit(draft.trim());
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="knowledge-ask">
    {discussionId && <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Discuss this proposal</h3>
      <Button type="button" className="studio-action studio-action-compact" size={null} variant={null} onClick={() => { if (panel && onReturn) panel.reveal(onReturn); else onReturn?.(); }}>Back to review</Button>
    </div>}
    {setup?.status === "ready" && setup.id !== decidedProposal &&
      <div className="min-h-0 overflow-y-auto"><SetupProposalCard locationId={locationId} subjectId={subjectId} proposal={setup}
        onDone={() => { setDecidedProposal(setup.id); router.refresh(); }} /></div>}
    {setupActive && <p role="status">{setup.status === "queued" ? "Waiting for your Mac to prepare the outline." : "Preparing the subject outline…"}</p>}
    {setup?.status === "failed" && <p role="alert">Setup stopped. Open Assistant settings and select Subject setup to try again.</p>}
    <ul className="min-h-24 flex-1 space-y-3 overflow-y-auto" aria-label="Conversation" aria-live="polite">
      {!turns.length && !setup && !disconnected && <li className="text-muted-foreground">{checked ? discussionId ? "Ask about the proposal and its evidence." : "Answers use only the selected Knowledge." : "Loading questions…"}</li>}
      {turns.map(turn => <li key={turn.id} id={`ask-turn-${turn.id}`} tabIndex={turn.id === turnId ? -1 : undefined} className="space-y-1">
        {!turn.erased && <p className="ml-auto w-fit max-w-full whitespace-pre-wrap break-words rounded-md bg-[var(--studio-soft)] px-2.5 py-1.5">{turn.question}</p>}
        {!turn.erased && !discussionId && <p className="text-right text-xs text-muted-foreground">{turn.scopeLabel ?? scopeLabel[turn.scope]}</p>}
        <KnowledgeAnswerCard turn={turn} subjectId={subjectId} learn={canLearn && !discussionId ? learn : undefined} />
      </li>)}
      {learning && <li role="status">Waiting for learning to finish on your Mac…</li>}
      {notice && <li role="status">{notice}{learningUpdate && <> <Link className="underline" href={`/studio/knowledge/subjects/${subjectId}?update=${learningUpdate}`}>Review update</Link></>}</li>}
      {disconnected && <li role="status">Connection unavailable. Ask AI will check again when it reconnects.</li>}
    </ul>
    {(error || paste.error) && <p role="alert" className="text-destructive">{error || paste.error}</p>}
    <form onSubmit={send} className="mt-auto flex shrink-0 flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={fieldId}>{pasteMode ? "Source text" : "Question for Ask AI"}</label>
      <Textarea id={fieldId} ref={field} data-assistant-field rows={2} className="min-h-0 text-base sm:text-sm" value={draft} disabled={busy || paste.pending || paste.retry}
        placeholder={pasteMode ? "Paste source text…" : "Ask a question…"} onChange={event => updateDraft(event.target.value)}
        onPaste={event => {
          const field = event.currentTarget;
          if (field.selectionStart === 0 && field.selectionEnd === field.value.length && event.clipboardData.types.includes("text/plain")) {
            event.preventDefault();
            updateDraft(event.clipboardData.getData("text/plain"));
          }
        }}
        onKeyDown={event => {
          if (!pasteMode && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !event.repeat) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }} />
      {pasteMode && <label className="flex w-full items-start gap-2 text-sm">
        <input className="mt-1" type="checkbox" checked={localOnly} disabled={busy || paste.pending || paste.retry}
          onChange={event => setLocalOnly(event.target.checked)} />
        <span>Use an installed model on my Mac for this paste
          <span className="block text-xs text-muted-foreground">Studio saves the paste. Processing waits for Ollama on your Mac and excludes subscriptions and hosted AI.</span>
        </span>
      </label>}
      {pasteMode && <Button size={null} variant={null} className="studio-action studio-action-compact" type="button"
        disabled={busy || paste.pending || paste.retry} onClick={() => setPasteMode(false)}>Back to Ask AI</Button>}
      <Button size={null} variant={null} className="studio-action studio-action-compact studio-action-primary" type="submit"
        disabled={busy || paste.pending || !draft.trim()}>
        {pasteMode ? (paste.pending ? "Saving…" : paste.retry ? "Retry save" : "Save paste") : busy ? "Sending…" : "Send"}
      </Button>
      {!pasteMode && !discussionId && <AssistantOptions menuRef={settings} label={scopeLabel[scope]}>
        <div className="flex w-full flex-wrap items-center gap-2">
          <label htmlFor={scopeId}>Search scope</label>
          <select id={scopeId} value={scope} onChange={event => setPickedScope(event.target.value as KnowledgeAnswerScope)}
            className="min-h-9 min-w-0 max-w-full rounded-md border bg-background px-2" disabled={busy}>
            {focusTopic && focusTopic !== subjectId && <option value="topic">This topic</option>}
            <option value="subject">This subject</option>
            <option value="all">All subjects</option>
          </select>
        </div>
        {canLearn && <Button size={null} variant={null} className="studio-action studio-action-compact" type="button"
          disabled={busy || paste.pending || paste.retry} onClick={learn}>Learn from a source</Button>}
        {canLearn && setupAction}
      </AssistantOptions>}
    </form>
  </div>;
}
