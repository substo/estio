"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { boldText } from "../../reading-bullet";
import { submitUpdateCommand } from "../../_review/actions";
import { readUpdateDiscussion, startUpdateDiscussion, type UpdateDiscussionResult } from "../../_review/discussion-actions";

type Turn = { from: "owner" | "agent"; text: string };
const keepIt = /^\s*(keep|apply|accept)(\s+(it|this))?\s*[.!]*\s*$/i;
const skipIt = /^\s*(skip|dismiss|reject)(\s+(it|this))?\s*[.!]*\s*$/i;
const buttonClass = "studio-action studio-action-compact";

/**
 * A conversation about one pending update, hosted in the Ask AI panel. The Knowledge agent answers on the owner's Mac with its own
 * read tools. If the owner asks for a change, it stages a revised proposal that replaces the pending one, shown as a diff to keep or skip.
 */
export function UpdateDiscussion({ locationId, updateId, title, diff, onClose }: {
  locationId: string; updateId: string; title: string; onClose: () => void;
  diff: (before: string, after: string) => ReactNode;
}) {
  const router = useRouter();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<{ id: string; before: string | null; after: string | null; revised: boolean }>({ id: updateId, before: null, after: null, revised: false });
  const [settled, setSettled] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function decide(action: "apply" | "dismiss") {
    setBusy(true); setError("");
    try {
      const requestId = crypto.randomUUID();
      const response = await submitUpdateCommand(locationId, action === "apply" ? { action, requestId, updateId: current.id } : { action, requestId, updateId: current.id });
      const outcome = response.ok ? response.data[0]?.result : null;
      if (!response.ok || !outcome?.ok) { setError(response.ok ? (outcome && !outcome.ok ? outcome.error : "The update could not be completed.") : response.error); return; }
      setSettled(action === "apply" ? "Kept." : "Skipped.");
      router.refresh();
    } catch { setError("The result could not be confirmed. Try again."); } finally { setBusy(false); }
  }

  async function ask(message: string) {
    setBusy(true); setError("");
    setTurns(previous => [...previous, { from: "owner", text: message }]);
    try {
      const started = await startUpdateDiscussion(locationId, { requestId: crypto.randomUUID(), updateId: current.id, message });
      if (!started.ok) { setError(started.error); return; }
      for (let attempt = 0; attempt < 170 && alive.current; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        const read = await readUpdateDiscussion(locationId, { updateId: current.id, jobId: started.data.jobId });
        if (!read.ok) { setError(read.error); return; }
        const result: UpdateDiscussionResult = read.data;
        if (result.status === "working") continue;
        if (result.status === "failed") { setError("The agent could not answer. Try again."); return; }
        setTurns(previous => [...previous, { from: "agent", text: result.reply ?? result.skipReason ?? "No change is needed." }]);
        const revised = result.revised;
        if (revised) { setCurrent({ id: revised.id, before: revised.before, after: revised.after, revised: true }); router.refresh(); }
        return;
      }
      if (alive.current) setError("The agent is taking longer than expected. Try again later.");
    } catch { setError("The answer could not be confirmed. Try again."); } finally { if (alive.current) setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || busy || settled) return;
    setDraft("");
    if (keepIt.test(message)) { setTurns(previous => [...previous, { from: "owner", text: message }]); void decide("apply"); }
    else if (skipIt.test(message)) { setTurns(previous => [...previous, { from: "owner", text: message }]); void decide("dismiss"); }
    else void ask(message);
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="update-discussion">
    <div className="flex items-center justify-between gap-2">
      <p className="min-w-0 truncate text-[length:var(--studio-text-label)] font-medium" title={title}>Discussing: {title}</p>
      <Button type="button" size={null} variant={null} className={buttonClass} onClick={onClose}>Back to chat</Button>
    </div>
    <ul className="space-y-2 overflow-y-auto" aria-live="polite">
      {turns.length === 0 && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">Ask what this update means, why it was proposed, or ask for a correction. Say “keep it” or “skip it” to decide.</li>}
      {turns.map((turn, index) => <li key={index} className={turn.from === "owner" ? "text-right" : ""}>
        <span className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-md px-2.5 py-1.5 text-left text-[length:var(--studio-text-control)] ${turn.from === "owner" ? "bg-[var(--studio-soft)]" : "border border-[var(--studio-line)]"}`}>{turn.from === "agent" ? boldText(turn.text, { bold: false }) : turn.text}</span>
      </li>)}
      {busy && !settled && <li className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" role="status">Thinking on your Mac…</li>}
    </ul>
    {current.revised && current.after && !settled && <div className="grid gap-2 rounded-md border border-[var(--studio-line)] p-2" data-testid="revised-update">
      <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Revised update</p>
      {diff(current.before ?? "", current.after)}
      <div className="flex flex-wrap gap-1.5">
        <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={busy} onClick={() => void decide("apply")}>Keep revised</Button>
        <Button size={null} variant={null} className={buttonClass} disabled={busy} onClick={() => void decide("dismiss")}>Skip</Button>
      </div>
    </div>}
    {settled && <p role="status" className="text-[length:var(--studio-text-control)]">{settled}</p>}
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
    <form onSubmit={submit} className="mt-auto flex gap-2">
      <Textarea data-assistant-field aria-label="Question about this update" rows={2} value={draft} maxLength={2000} disabled={busy || !!settled} placeholder="Ask about this update…"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !event.repeat) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <Button size={null} variant={null} className={`${buttonClass} studio-action-primary self-end`} type="submit" disabled={busy || !draft.trim() || !!settled}>Send</Button>
    </form>
  </div>;
}
