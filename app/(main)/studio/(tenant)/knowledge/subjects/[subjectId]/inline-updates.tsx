"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, CircleDashed, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import type { KnowledgeUpdateEdits } from "@/lib/studio/knowledge-base";
import { cascadeStepLabel, levelsText, type CascadeChain, type CascadeStep } from "@/lib/studio/knowledge-cascades-policy";
import { inlineUpdateChangesText, updateTitle, type InlineUpdate } from "@/lib/studio/knowledge-inline-updates-policy";
import { diffWords, hasChanges, type DiffPart } from "@/lib/studio/knowledge-text-diff";
import { preserveReadingBulletCitations, readingBulletLines, readingBulletsFromLines, readingLevels } from "@/lib/studio/knowledge-reading-levels-policy";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import { AuthorityBadge, EvidenceQuote } from "../../screen-ui";
import { boldText, TopicPath } from "../../reading-bullet";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitUpdateCommand } from "../../updates/actions";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { UpdateDiscussion } from "./update-discussion";
import { ConflictChoice } from "../../updates/update-edit";
import { retryCascadeStep, submitReadingLevelCommand } from "../actions";

const buttonClass = "studio-action studio-action-compact";
type View = "changes" | "result";

/**
 * Removed text is struck through on a red tint and added text sits on a green tint. Both stay in the markup: the Result view
 * hides removed text and the tint with CSS, so switching views never re-renders the passage.
 */
/** `marked` reads **bold** in bullets; a paragraph of full text is shown exactly as written. */
export function DiffText({ parts, view, marked = false }: { parts: DiffPart[]; view: View; marked?: boolean }) {
  // Bold markers can sit on either side of a change, so each side keeps its own bold state across the parts.
  const added = { bold: false }, removed = { bold: false };
  return <p className="knowledge-diff whitespace-pre-wrap" data-view={view}>
    {parts.map((part, index) => {
      if (part.type === "same") { const nodes = marked ? boldText(part.text, added) : part.text; removed.bold = added.bold; return <span key={index}>{nodes}</span>; }
      if (part.type === "removed") return <del key={index}><span className="sr-only">Removed: </span>{marked ? boldText(part.text, removed) : part.text}</del>;
      return <ins key={index}><span className="sr-only">Added: </span>{marked ? boldText(part.text, added) : part.text}</ins>;
    })}
  </p>;
}

export function ViewToggle({ view, onChange, label }: { view: View; onChange: (view: View) => void; label: string }) {
  return <div role="group" aria-label={label} className="knowledge-levels">
    {([["changes", "Changes"], ["result", "Result"]] as const).map(([value, name]) =>
      <button key={value} type="button" aria-pressed={view === value} onClick={() => onChange(value)}>{name}</button>)}
  </div>;
}

/**
 * A new takeaway in its section. Changes shows the saved text of the section dimmed, with the new passage inserted
 * and highlighted. Result shows the section as it will read, with nothing marked.
 */
export function AddPreview({ context, added, view }: { context: string[]; added: string; view: View }) {
  return <div className="knowledge-add" data-view={view} data-testid="add-preview">
    <p className="knowledge-add-caption">{view === "changes" ? "Saved text of this section, with the new passage inserted" : "This section as it will read"}</p>
    <p className="knowledge-add-new">
      {view === "changes" && <span className="knowledge-add-label">New passage</span>}
      {view === "changes" ? <ins>{added}</ins> : added}
    </p>
    {context.map((text, index) => <p key={index} className="knowledge-add-existing">{text}</p>)}
  </div>;
}

/**
 * One pending update, shown where it lands: the changed passage in its own text, as it was and as it would read.
 * Keep saves it and starts the cascade. Edit changes the new wording first. Skip dismisses it.
 */
export function InlineUpdateCard({ update, locationId, canDecide, active, position, subjectName = "the subject", onCascadeChanged, mode = "full", onMode, onDecided, path }: {
  /** Where this update lands, from the topic tree. */
  path?: string[];
  update: InlineUpdate; locationId: string; canDecide: boolean; active: boolean; position: string; subjectName?: string; onCascadeChanged?: () => void;
  /** Which reading the owner is reviewing: the bullets and headline, or the full text. Keep, Edit and Skip work in both. */
  mode?: "bullets" | "full"; onMode?: (mode: "bullets" | "full") => void;
  /** Called once the decision is saved and before the page refreshes, so the page can hold its position. */
  onDecided?: (id: string, kind: "kept" | "skipped") => void;
}) {
  const router = useRouter();
  const panel = useOptionalKnowledgeChatPanel();
  const ids = useKnowledgeRequestIds();
  const [view, setView] = useState<View>("changes");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const before = update.before ? presentKnowledgeStatement(update.before) : "";
  const after = update.action === "retire" ? "" : update.after ? presentKnowledgeStatement(update.after) : "";
  const [draft, setDraft] = useState(after);
  const [winner, setWinner] = useState<KnowledgeUpdateEdits["winner"]>();
  const text = editing ? draft.trim() : after;
  const parts = inlineUpdateChangesText(update.action) ? diffWords(before, text) : [];
  const conflict = update.action === "contradict";
  const adding = update.action === "add" && update.operation !== "create_topic";
  const context = update.context.map(presentKnowledgeStatement);
  const levels = update.levels?.state === "ready" ? update.levels : null;
  const levelsView = mode === "bullets" && !editing && !!levels;
  const levelParts = levels ? diffWords(levelsText(levels.before), levelsText(levels.proposed)) : [];
  const comparable = levelsView ? hasChanges(levelParts) || !levels?.before : adding ? !!after : update.action === "retire" || (inlineUpdateChangesText(update.action) && hasChanges(parts) && !!before);

  async function decide(action: "apply" | "dismiss", edits?: KnowledgeUpdateEdits) {
    if (pending) return;
    const key = JSON.stringify([action, update.id, edits ?? {}]);
    setPending(true);
    setError("");
    try {
      const requestId = ids.idFor(key);
      const response = await submitUpdateCommand(locationId, action === "apply" ? { action, requestId, updateId: update.id, edits } : { action, requestId, updateId: update.id });
      const outcome = response.ok ? response.data[0]?.result : null;
      if (!response.ok || !outcome?.ok) {
        setError(response.ok ? (outcome && !outcome.ok ? outcome.error : "The update could not be completed.") : response.error);
        return;
      }
      ids.complete(key);
      const cascade = "cascade" in outcome.data ? outcome.data.cascade : undefined;
      const prepared = "prepared" in outcome.data && outcome.data.prepared === true;
      setDone(action === "dismiss" ? "Skipped." : prepared ? "Saved. Bullets and headline updated. Checking the overviews…"
        : cascade === "started" ? "Saved. Updating bullets…" : cascade === "waiting" ? "Saved. Bullets update when your Mac is ready." : "Saved.");
      setEditing(false);
      if (cascade === "started" || cascade === "waiting") onCascadeChanged?.();
      onDecided?.(update.id, action === "dismiss" ? "skipped" : "kept");
      router.refresh();
    } catch {
      setError("The result could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  function keepEdited(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) void decide("apply", { statement: draft.trim(), ...conflict && winner ? { winner } : {} });
  }

  const title = updateTitle({ ...update, before, after }, subjectName);
  const changesText = inlineUpdateChangesText(update.action);
  return <section id={`knowledge-update-${update.id}`} tabIndex={-1} className="knowledge-update" data-action={update.action} data-active={active || undefined}
    aria-label={`${title}${position ? `, ${position}` : ""}`}>
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0 space-y-1">
        <TopicPath path={path} />
        <h3 className="break-words text-[length:var(--studio-text-control)] font-semibold">{title}</h3>
        {update.summary && <p className="break-words text-[length:var(--studio-text-control)]" data-testid="update-summary">{update.summary}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <AuthorityBadge authority={update.authority} />
          {update.unconfirmed && <span className="studio-status" data-status="Unconfirmed">Unconfirmed</span>}
          {position && <span className="text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">{position}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onMode && !editing && <div role="group" aria-label="Review the bullets or the full text" className="knowledge-levels">
          {([["bullets", "Bullets"], ["full", "Full text"]] as const).map(([value, name]) =>
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => onMode(value)}>{name}</button>)}
        </div>}
        {comparable && !editing && <ViewToggle view={view} onChange={setView} label="Show changes or the resulting text" />}
      </div>
    </div>
    {update.reasoning && <div data-testid="update-why"><p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Why this was proposed</p>
      <p className="whitespace-pre-wrap break-words text-[length:var(--studio-text-compact)]">{update.reasoning}</p></div>}

    {editing ? <form onSubmit={keepEdited} className="grid gap-2">
      <label className="grid gap-1 text-[length:var(--studio-text-control)] font-medium">Edit the new wording
        <Textarea rows={5} value={draft} onChange={event => setDraft(event.target.value)} maxLength={4000} required disabled={pending} />
      </label>
      {before && <div><p className="mb-1 text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">Compared with the saved text</p>
        <DiffText parts={diffWords(before, draft.trim())} view="changes" /></div>}
      {conflict && <ConflictChoice winner={winner} onChange={setWinner} disabled={pending} />}
      <div className="flex flex-wrap gap-1.5">
        <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} type="submit" disabled={pending || !draft.trim() || (conflict && !winner)}>
          {pending ? "Saving…" : "Keep edited"}</Button>
        <Button size={null} variant={null} className={buttonClass} type="button" disabled={pending} onClick={() => { setEditing(false); setDraft(after); }}>Cancel edit</Button>
      </div>
    </form> : levelsView && levels ? <>
      <p className="text-[length:var(--studio-text-label)] text-[color:var(--studio-muted)]">Bullets and headline written with this proposal. Keeping it as written applies them at once.</p>
      <DiffText marked parts={levelParts.length || levels.before ? levelParts : [{ type: "added", text: levelsText(levels.proposed) }]} view={comparable ? view : "result"} />
    </> : <>
      {mode === "bullets" && !levels && !editing && <p className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" data-testid="levels-not-prepared">
        {update.action === "add" || update.action === "revise" ? "No bullets were written with this proposal. They are written after you keep it." : "This update does not change the bullets."}</p>}
      {adding && after ? <AddPreview context={context} added={after} view={comparable ? view : "result"} />
        : changesText ? <DiffText parts={parts} view={comparable ? view : "result"} /> : <p className="knowledge-diff" data-view="result">{before || after}</p>}
      {update.linked && <div className="space-y-1">
        <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Links to</p>
        <p>{presentKnowledgeStatement(update.linked.text)}</p>
      </div>}
      {update.retiring?.length ? <div className="space-y-1">
        <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Takeaways replaced by this merge</p>
        <ul className="list-disc space-y-1 pl-4">{update.retiring.map((text, index) => <li key={index}>{presentKnowledgeStatement(text)}</li>)}</ul>
      </div> : null}
      {update.action === "retire" && comparable && view === "result" && <p className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">The takeaway is removed from the text.</p>}
      {conflict && canDecide && !done && <ConflictChoice winner={winner} onChange={setWinner} disabled={pending} />}
    </>}

    {update.evidence.length ? <section aria-label="Evidence" className="space-y-1.5">
      <ul className="knowledge-evidence space-y-1.5">{update.evidence.map((entry, index) =>
        <EvidenceQuote key={`${entry.id ?? entry.sourceId}:${index}`} evidence={entry} statement={after} />)}</ul>
    </section> : null}

    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
    {done ? <p role="status" className="flex items-center gap-1.5 text-[length:var(--studio-text-control)]"><Check className="size-4" aria-hidden="true" />{done}</p>
      : canDecide && !editing ? <div className="flex flex-wrap gap-1.5">
        <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={pending || (conflict && !winner)}
          onClick={() => void decide("apply", conflict ? { winner } : undefined)}>{pending ? "Saving…" : "Keep"}</Button>
        {update.canEdit && <Button size={null} variant={null} className={buttonClass} disabled={pending} onClick={() => { setDraft(after); setEditing(true); }}>Edit</Button>}
        <Button size={null} variant={null} className={buttonClass} disabled={pending} onClick={() => void decide("dismiss")}>Skip</Button>
        {panel && <Button size={null} variant={null} className={buttonClass} disabled={pending}
          onClick={event => panel.discuss(<UpdateDiscussion locationId={locationId} updateId={update.id} title={title} onClose={() => panel.discuss(null)}
            diff={(was, now) => <DiffText parts={diffWords(was, now)} view="changes" />} />, event.currentTarget)}>Discuss</Button>}
      </div> : !canDecide ? <p className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">An owner or admin can review this update.</p> : null}
  </section>;
}

function StepIcon({ status }: { status: CascadeStep["status"] }) {
  const Icon = status === "applied" || status === "unchanged" ? Check : status === "queued" ? Loader2 : status === "failed" ? TriangleAlert : CircleDashed;
  return <span className="knowledge-cascade-mark" aria-hidden="true"><Icon className="size-3" /></span>;
}

/** The levels a step would save, against the ones saved now. Same diff, same Keep, Edit and Skip. */
function StepProposal({ step, locationId, onChanged }: { step: CascadeStep; locationId: string; onChanged?: () => void }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [view, setView] = useState<View>("changes");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const proposal = step.proposal;
  if (!proposal || !step.jobId) return null;
  const before = levelsText(step.before);
  const parts = diffWords(before, levelsText(proposal));

  async function send(action: "accept" | "skip", output?: Record<string, unknown>) {
    if (pending || !step.jobId) return;
    const key = JSON.stringify([action, step.id, output ?? null]);
    setPending(true);
    setError("");
    try {
      const result = await submitReadingLevelCommand(locationId, {
        requestId: ids.idFor(key), kind: step.targetKind, targetId: step.targetId, action,
        input: output ? { jobId: step.jobId, output } : { jobId: step.jobId },
      });
      if (!result.ok) { setError(result.error); return; }
      ids.complete(key);
      setEditing(false);
      onChanged?.();
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  function keepEdited(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal) return;
    const form = new FormData(event.currentTarget);
    const texts = readingBulletsFromLines(String(form.get("bullets") ?? ""));
    const parsed = readingLevels.safeParse({
      headline: String(form.get("headline") ?? ""),
      bullets: preserveReadingBulletCitations(texts, proposal, typeof proposal.bullets[0] === "object"),
    });
    if (!parsed.success) { setError("Enter a headline and three to six bullets, one per line."); return; }
    void send("accept", { decision: "update", reason: step.reason ?? "Edited by the owner.", levels: parsed.data, parent: null, fullText: null });
  }

  return <div className="grid gap-2" data-testid="cascade-proposal">
    {editing ? <form onSubmit={keepEdited} className="grid gap-2">
      <label className="grid gap-1 text-[length:var(--studio-text-control)] font-medium">Headline
        <Input name="headline" maxLength={100} defaultValue={proposal.headline} required />
      </label>
      <label className="grid gap-1 text-[length:var(--studio-text-control)] font-medium">Bullets, one per line
        <Textarea name="bullets" rows={6} defaultValue={readingBulletLines(proposal.bullets.map(bullet => typeof bullet === "string" ? bullet : bullet.text))} required />
      </label>
      <div className="flex flex-wrap gap-1.5">
        <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} type="submit" disabled={pending}>Keep edited</Button>
        <Button size={null} variant={null} className={buttonClass} type="button" disabled={pending} onClick={() => setEditing(false)}>Cancel edit</Button>
      </div>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ViewToggle view={view} onChange={setView} label={`Show changes or result for ${cascadeStepLabel(step)}`} />
      </div>
      <DiffText marked parts={hasChanges(parts) || before ? parts : [{ type: "added", text: levelsText(proposal) }]} view={view} />
      <div className="flex flex-wrap gap-1.5">
        <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={pending} onClick={() => void send("accept")}>Keep</Button>
        <Button size={null} variant={null} className={buttonClass} disabled={pending} onClick={() => setEditing(true)}>Edit</Button>
        <Button size={null} variant={null} className={buttonClass} disabled={pending} onClick={() => void send("skip")}>Skip</Button>
      </div>
    </>}
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
  </div>;
}

/**
 * The cascade under a changed takeaway: full text, then its bullets, then the overview above it, then the subject overview.
 * A later step starts only after the one before it is kept or unchanged.
 */
export function CascadeSteps({ chain, locationId, canDecide, onChanged }: { chain: CascadeChain; locationId: string; canDecide: boolean; onChanged?: () => void }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");

  async function retry() {
    setRetrying(true);
    setError("");
    try {
      const result = await retryCascadeStep(locationId, chain.id);
      if (!result.ok) setError(result.error);
      else { onChanged?.(); router.refresh(); }
    } catch {
      setError("The retry could not be confirmed. Try again.");
    } finally {
      setRetrying(false);
    }
  }

  return <section className="knowledge-cascade" aria-label="Changes following your edit" data-testid="cascade">
    <h3 className="text-[length:var(--studio-text-control)] font-semibold">Updating from this change</h3>
    <ol aria-live="polite">
      <li data-status="applied"><div className="flex items-center gap-2"><StepIcon status="applied" /><span className="font-medium">Full text saved</span></div></li>
      {chain.steps.map(step => <li key={step.id} data-status={step.status}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StepIcon status={step.status} />
          <span className="font-medium">{cascadeStepLabel(step)}</span>
          {step.reason && step.status !== "waiting" && <span className="min-w-0 break-words text-[color:var(--studio-muted)]">{step.reason}</span>}
          {step.status === "failed" && canDecide && <Button size={null} variant={null} className={buttonClass} disabled={retrying} onClick={() => void retry()}>
            {retrying ? "Retrying…" : "Retry"}</Button>}
        </div>
        {step.status === "review" && canDecide && <div className="pl-7"><StepProposal step={step} locationId={locationId} onChanged={onChanged} /></div>}
        {step.status === "review" && !canDecide && <p className="pl-7 text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">An owner or admin can review this update.</p>}
      </li>)}
    </ol>
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
  </section>;
}

/** Toolbar control: how many updates wait, and Previous/Next through them in the Full text view. */
export function UpdateNav({ total, loaded, index, onGo }: { total: number; loaded: number; index: number; onGo: (step: -1 | 1) => void }) {
  if (total === 0) return <span className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]" data-testid="update-nav-empty">No updates waiting</span>;
  return <div role="group" aria-label="Pending updates" className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="update-nav">
    <span className="inline-flex items-center gap-1.5 text-[length:var(--studio-text-compact)] font-medium">
      <span className="studio-count">{total}</span>{total === 1 ? "update" : "updates"}
    </span>
    <div className="flex items-center gap-1">
      <Button type="button" variant={null} size={null} className="studio-action studio-action-compact" aria-label="Previous update" aria-keyshortcuts="["
        disabled={index <= 0} onClick={() => onGo(-1)}><ChevronLeft className="size-4" aria-hidden="true" /></Button>
      <span role="status" className="min-w-24 text-center text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">
        {index < 0 ? "Review updates" : `Update ${index + 1} of ${loaded}`}</span>
      <Button type="button" variant={null} size={null} className="studio-action studio-action-compact" aria-label="Next update" aria-keyshortcuts="]"
        disabled={index >= loaded - 1} onClick={() => onGo(1)}><ChevronRight className="size-4" aria-hidden="true" /></Button>
    </div>
  </div>;
}
