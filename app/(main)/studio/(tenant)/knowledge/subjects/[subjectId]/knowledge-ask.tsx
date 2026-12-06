"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { boldText } from "../../reading-bullet";
import { askKnowledge, readKnowledgeAnswer, type KnowledgeAnswer } from "../../updates/discussion-actions";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";

type Turn = { from: "owner" | "agent"; text: string; citations?: NonNullable<KnowledgeAnswer["citations"]> };
const uuid = /\[?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]?/g;

/** The reply with each cited approved section shown as a numbered link; ids that are not cited sections are removed. */
function Answer({ turn }: { turn: Turn }) {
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
    {cited.length > 0 && <ol className="mt-1.5 space-y-0.5 border-t border-[var(--studio-line)] pt-1.5 text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">
      {cited.map((item, index) => <li key={item.id}><Link href={`/studio/knowledge/${item.id}`} className="underline">{index + 1}. {item.path ? `${item.path}: ` : ""}{item.text}</Link></li>)}
    </ol>}</>;
}

export function KnowledgeAsk({ locationId, subjectId }: { locationId: string; subjectId: string }) {
  const panel = useOptionalKnowledgeChatPanel();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function send(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy) return;
    setDraft(""); setBusy(true); setError("");
    setTurns(previous => [...previous, { from: "owner", text: question }]);
    try {
      const started = await askKnowledge(locationId, { requestId: crypto.randomUUID(), subjectId, topicId: panel?.knowledgeFocus?.topicId ?? null, question });
      if (!started.ok) { setError(started.error); return; }
      for (let attempt = 0; attempt < 170 && alive.current; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        const read = await readKnowledgeAnswer(locationId, { jobId: started.data.jobId });
        if (!read.ok) { setError(read.error); return; }
        if (read.data.status === "working") continue;
        if (read.data.status === "failed") { setError("The agent could not answer. Try again."); return; }
        setTurns(previous => [...previous, { from: "agent", text: read.data.reply ?? "Approved Knowledge does not cover this.", citations: read.data.citations }]);
        return;
      }
      if (alive.current) setError("The agent is taking longer than expected. Try again later.");
    } catch { setError("The answer could not be confirmed. Try again."); } finally { if (alive.current) setBusy(false); }
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="knowledge-ask">
    <ul className="space-y-2 overflow-y-auto" aria-live="polite">
      {turns.length === 0 && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">Ask anything about this subject. Answers come from approved Knowledge, with numbered citations.</li>}
      {turns.map((turn, index) => <li key={index} className={turn.from === "owner" ? "text-right" : ""}>
        <span className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-md px-2.5 py-1.5 text-left text-[length:var(--studio-text-control)] ${turn.from === "owner" ? "bg-[var(--studio-soft)]" : "border border-[var(--studio-line)]"}`}>
          {turn.from === "agent" ? <Answer turn={turn} /> : turn.text}</span>
      </li>)}
      {busy && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" role="status">Reading Knowledge on your Mac…</li>}
    </ul>
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
    <form onSubmit={send} className="mt-auto flex gap-2">
      <Textarea data-assistant-field rows={2} value={draft} maxLength={2000} disabled={busy} placeholder="Ask about this subject…" onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <Button size={null} variant={null} className="studio-action studio-action-compact studio-action-primary self-end" type="submit" disabled={busy || !draft.trim()}>Ask</Button>
    </form>
  </div>;
}
