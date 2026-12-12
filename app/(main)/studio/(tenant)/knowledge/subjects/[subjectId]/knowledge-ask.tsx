"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { lensLabels } from "@/lib/studio/knowledge-screens-presenter";
import { isKnowledgeLens } from "@/lib/studio/knowledge-base-policy";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { boldText } from "../../reading-bullet";
import { askKnowledge, decideKnowledgeSetupProposal, readKnowledgeAnswer, readKnowledgeLearning, type KnowledgeAnswer, type SetupProposal, type SetupState } from "../../_review/discussion-actions";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { useStudioCommand } from "../../../../_components/use-studio-command";
import { useBackoffRefresh } from "../../../../_components/auto-refresh";

type Turn = { from: "owner" | "agent"; text: string; citations?: NonNullable<KnowledgeAnswer["citations"]>; proposed?: number; firstUpdateId?: string | null };
const sentMessages = new WeakSet<object>();
const uuid = /\[?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]?/g;

/** The reply with each cited approved section shown as a numbered link; ids that are not cited sections are removed. */
function Answer({ turn, subjectId }: { turn: Turn; subjectId: string }) {
  const cited = turn.citations ?? [];
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of turn.text.matchAll(uuid)) {
    parts.push(turn.text.slice(last, match.index));
    const index = cited.findIndex(item => item.id === match[1]);
    if (index >= 0) parts.push(<Link key={match.index} href={`/studio/knowledge/${match[1]}`} className="studio-chip knowledge-bullet-citation" aria-label={`Takeaway ${index + 1}`}>{index + 1}</Link>);
    last = (match.index ?? 0) + match[0].length;
  }
  parts.push(turn.text.slice(last));
  return <>{parts.map((part, index) => typeof part === "string" ? <span key={index}>{boldText(part, { bold: false })}</span> : part)}
    {turn.proposed ? <p className="mt-1.5 text-[length:var(--studio-text-label)]" data-testid="ask-proposed">{turn.proposed === 1 ? "1 update proposed." : `${turn.proposed} updates proposed.`}{" "}
      <Link className="underline" href={`/studio/knowledge/subjects/${subjectId}?update=${turn.firstUpdateId}`}>Review</Link></p> : null}
    {cited.length > 0 && <ol className="mt-1.5 space-y-0.5 border-t border-[var(--studio-line)] pt-1.5 text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">
      {cited.map((item, index) => <li key={item.id}><Link href={`/studio/knowledge/${item.id}`} className="underline">{index + 1}. {item.path ? `${item.path}: ` : ""}{item.text}</Link></li>)}
    </ol>}</>;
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

export function KnowledgeAsk({ locationId, subjectId, setup, autoSend }: { locationId: string; subjectId: string; setup: SetupState | null; autoSend?: { id: number; text: string } }) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const paste = useStudioCommand("/studio/knowledge/intake/api");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const [decidedProposal, setDecidedProposal] = useState<string>();
  const setupActive = setup?.status === "queued" || setup?.status === "running";
  useBackoffRefresh(setupActive);
  const [pasteRefreshUntil, setPasteRefreshUntil] = useState(0);
  useBackoffRefresh(pasteRefreshUntil > 0);
  useEffect(() => {
    if (!pasteRefreshUntil) return;
    const timeout = window.setTimeout(() => setPasteRefreshUntil(0), Math.max(0, pasteRefreshUntil - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [pasteRefreshUntil]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    // Each message object is sent once, even if the chat remounts while the panel opens or closes.
    if (autoSend && !sentMessages.has(autoSend) && !busy) { sentMessages.add(autoSend); void submit(autoSend.text); }
  }); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(event: FormEvent) {
    event.preventDefault();
    if (paste.pending || paste.retry) return;
    if (draft.trim().length > 2000) {
      setError("Use Save paste for text over 2,000 characters.");
      return;
    }
    await submit(draft.trim(), true);
  }

  async function savePaste() {
    if (!draft || busy || paste.pending) return;
    setError("");
    const saved = await paste.run({
      action: "paste", requestId: crypto.randomUUID(), subjectId,
      topicId: panel?.knowledgeFocus?.topicId ?? null, text: draft,
    });
    if (!saved?.ok) return;
    setPasteRefreshUntil(Date.now() + 90_000);
    setDraft("");
    setTurns(previous => [...previous, { from: "agent", text: "Paste saved." }]);
  }

  async function submit(question: string, fromDraft = false) {
    if (!question || busy) return;
    if (fromDraft) setDraft("");
    setBusy(true); setError("");
    setTurns(previous => [...previous, { from: "owner", text: question }]);
    try {
      const started = await askKnowledge(locationId, { requestId: crypto.randomUUID(), subjectId, topicId: panel?.knowledgeFocus?.topicId ?? null, question });
      if (!started.ok) { setError(started.error); return; }
      if ("learningRequestId" in started.data) {
        for (let attempt = 0; attempt < 120 && alive.current; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 5000));
          const read = await readKnowledgeLearning(locationId, { requestId: started.data.learningRequestId });
          if (!read.ok) { setError(read.error); return; }
          const status = read.data;
          if (!status || status.state === "preparing") continue;
          const text = status.state === "ready" ? `Read ${started.data.what}. ${status.proposed === 1 ? "1 update" : `${status.proposed} updates`} proposed.`
            : status.state === "none" ? `Read ${started.data.what}. Nothing new to record.`
            : status.state === "missing" ? "I could not find that thread." : status.state === "ambiguous" ? "More than one thread matches. Name it more exactly."
            : "Learning stopped. Try again.";
          setTurns(previous => [...previous, { from: "agent", text, proposed: status.proposed, firstUpdateId: status.href.split("update=")[1] }]);
          if (status.proposed) router.refresh();
          return;
        }
        if (alive.current) setError("Reading is taking longer than expected. Check Updates later.");
        return;
      }
      if (started.data.setup) {
        router.refresh();
        return;
      }
      for (let attempt = 0; attempt < 170 && alive.current; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        const read = await readKnowledgeAnswer(locationId, { jobId: (started.data as { jobId: string }).jobId });
        if (!read.ok) { setError(read.error); return; }
        if (read.data.status === "working") continue;
        if (read.data.status === "failed") { setError("The agent could not answer. Try again."); return; }
        const learn = "learn" in started.data;
        setTurns(previous => [...previous, { from: "agent", text: read.data.reply ?? (learn ? "Project learning finished." : "Approved Knowledge does not cover this."), citations: read.data.citations, proposed: read.data.proposed, firstUpdateId: read.data.firstUpdateId }]);
        if (read.data.proposed) router.refresh();
        return;
      }
      if (alive.current) setError("The agent is taking longer than expected. Try again later.");
    } catch { setError("The answer could not be confirmed. Try again."); } finally { if (alive.current) setBusy(false); }
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="knowledge-ask">
    {setup?.status === "ready" && setup.id !== decidedProposal &&
      <div className="min-h-0 overflow-y-auto"><SetupProposalCard locationId={locationId} subjectId={subjectId} proposal={setup}
        onDone={() => { setDecidedProposal(setup.id); router.refresh(); }} /></div>}
    {setupActive && <p role="status" className="text-sm">{setup.status === "queued" ? "Waiting for your Mac to prepare the outline." : "Preparing the subject outline…"}</p>}
    {setup?.status === "failed" && <p role="alert" className="text-sm">Setup stopped. Select Subject setup to try again.</p>}
    <ul className="space-y-2 overflow-y-auto" aria-live="polite">
      {turns.length === 0 && !setup && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">Ask a question, describe a change, say “learn the project overview”, or say “learn this topic” or “learn thread” and its name. Use Save paste to store text up to 5 MB.</li>}
      {turns.map((turn, index) => <li key={index} className={turn.from === "owner" ? "text-right" : ""}>
        <span className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-md px-2.5 py-1.5 text-left text-[length:var(--studio-text-control)] ${turn.from === "owner" ? "bg-[var(--studio-soft)]" : "border border-[var(--studio-line)]"}`}>
          {turn.from === "agent" ? <Answer turn={turn} subjectId={subjectId} /> : turn.text}</span>
      </li>)}
      {busy && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" role="status">Reading Knowledge on your Mac…</li>}
      {paste.pending && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" role="status">Saving paste…</li>}
    </ul>
    {(error || paste.error) && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error || paste.error}</p>}
    <form onSubmit={send} className="mt-auto flex flex-wrap gap-2">
      <Textarea data-assistant-field rows={2} value={draft} disabled={busy || paste.pending || paste.retry} placeholder="Ask or paste…" onChange={event => setDraft(event.target.value)}
        onPaste={event => {
          const field = event.currentTarget;
          // A textarea normalizes line endings. Keep the original clipboard text when it fills the field.
          if (field.selectionStart === 0 && field.selectionEnd === field.value.length && event.clipboardData.types.includes("text/plain")) {
            event.preventDefault();
            setDraft(event.clipboardData.getData("text/plain"));
          }
        }}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <Button size={null} variant={null} className="studio-action studio-action-compact ml-auto" type="button" disabled={busy || paste.pending || !draft} onClick={() => void savePaste()}>
        {paste.retry && !paste.pending ? "Retry save" : "Save paste"}
      </Button>
      <Button size={null} variant={null} className="studio-action studio-action-compact studio-action-primary" type="submit" disabled={busy || paste.pending || paste.retry || !draft.trim()}>Send</Button>
    </form>
  </div>;
}
