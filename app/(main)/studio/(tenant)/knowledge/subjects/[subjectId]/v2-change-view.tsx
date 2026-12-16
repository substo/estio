import { Check, Undo2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { diffWords, hasChanges, type DiffPart } from "@/lib/studio/knowledge-text-diff";
import { readingBulletText } from "@/lib/studio/knowledge-reading-levels-policy";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import {
  v2ContextLine, v2Headline, v2KeepDisabledReason, v2StatusLine, v2Title, v2UndoDisabledReason,
  type V2Change, type V2Feedback, type V2Quote,
} from "@/lib/studio/knowledge-v2-review-policy";
import { AuthorityBadge } from "../../screen-ui";
import { EvidenceLink } from "../../evidence/evidence-link";

const buttonClass = "studio-action";
const historyDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/** The exact saved quotes of a change, each with where it sits. A quote with a saved excerpt opens that position. */
export function V2Quotes({ quotes, label, heading = "Saved evidence" }: { quotes: V2Quote[]; label: string; heading?: string }) {
  if (!quotes.length) return <p className="kf-reason">No quote was saved with this change.</p>;
  const single = quotes.length === 1 && quotes[0].href ? quotes[0] : null;
  return <section aria-label={label} className="grid gap-1">
    <div className="kf-evidence-head">
      <h3>{heading}</h3>
      {single?.href ? <EvidenceLink openerId={`evidence-open-${single.id}`} href={single.href} className="kf-evidence-link">Open saved position <span aria-hidden="true">↗</span></EvidenceLink> : null}
    </div>
    <ul className="kf-evidence-list">{quotes.map(item => <li key={item.id} data-testid="v2-quote" className="kf-quote">
      {item.quote ? <blockquote>{item.quote}</blockquote> : null}
      <div className="kf-quote-meta flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 max-w-full break-words">{item.title}</span>
        <span>· {item.position}{item.anchored ? "" : " · position not verified"}</span>
        <AuthorityBadge authority={item.authority} />
      </div>
      {item.href && item !== single ? <EvidenceLink openerId={`evidence-open-${item.id}`} href={item.href} className="kf-evidence-link mt-1 inline-flex min-h-8 items-center">Open saved position <span aria-hidden="true">↗</span></EvidenceLink> : null}
    </li>)}</ul>
  </section>;
}

/** Word changes inside one side: the Before block marks removed words, the After block marks added words. */
function Marked({ parts, side }: { parts: DiffPart[]; side: "removed" | "added" }) {
  const hide = side === "removed" ? "added" : "removed";
  return <p>{parts.filter(part => part.type !== hide).map((part, index) => part.type === "same" ? <span key={index}>{part.text}</span>
    : side === "removed" ? <del key={index}><span className="sr-only">Removed: </span>{part.text}</del>
      : <ins key={index}><span className="sr-only">Added: </span>{part.text}</ins>)}</p>;
}

function ChangeBlocks({ change }: { change: V2Change }) {
  const before = change.before ? presentKnowledgeStatement(change.before) : "";
  const after = change.after ? (change.videoConcept ? change.after : presentKnowledgeStatement(change.after)) : "";
  if (change.kind === "link") return <div className="kf-blocks" data-testid="v2-link">
    {before && <div className="kf-block" data-tone="plain"><span className="kf-block-label">Takeaway</span><p>{before}</p></div>}
    <p className="kf-block-label">Links to</p>
    {change.linked && <div className="kf-block" data-tone="plain"><p>{presentKnowledgeStatement(change.linked)}</p></div>}
  </div>;
  if (change.kind === "confirm") return <div className="kf-blocks"><div className="kf-block" data-tone="plain"><p>{after || before}</p></div></div>;
  const parts = before && after ? diffWords(before, after) : null;
  const retiring = change.retiring;
  return <div className="kf-blocks">
    {(before || retiring.length > 0) && <div className="kf-block" data-tone="before" data-testid="v2-before">
      <span className="kf-block-label">– Before</span>
      {before && (parts ? <Marked parts={parts} side="removed" /> : <p>{before}</p>)}
      {retiring.length > 0 && <>
        <p className="kf-block-label mt-2">Takeaways replaced by this merge</p>
        <ul>{retiring.map((text, index) => <li key={index}>{presentKnowledgeStatement(text)}</li>)}</ul>
      </>}
    </div>}
    <div className="kf-block" data-tone="after" data-testid="v2-after">
      <span className="kf-block-label">+ After</span>
      {parts ? <Marked parts={parts} side="added" /> : <p>{after}</p>}
    </div>
  </div>;
}

/** What the confirmation says before an Undo. */
export function undoConfirmCopy(change: Pick<V2Change, "kind">) {
  return change.kind === "add" ? "The new takeaway leaves the approved text. Nothing is deleted, and its history stays."
    : "The takeaway goes back to its earlier text and quotes. The change stays in the history.";
}

export type Busy = "keep" | "edit" | "skip" | "undo" | null;

/** The change as it reads on the page (Form). It holds no state, so every state of the review renders the same way everywhere. */
export function V2ChangeView({ change, subjectName, path, canDecide, busy = null, feedback = null, error = "", confirmUndo = false, onConfirmUndo, onDecide, onEdit, onDiscuss }: {
  change: V2Change; subjectName: string; path?: string[]; canDecide: boolean;
  busy?: Busy; feedback?: V2Feedback | null; error?: string;
  confirmUndo?: boolean; onConfirmUndo?: (open: boolean) => void; onDecide?: (action: "keep" | "skip" | "undo") => void;
  onEdit?: (origin: HTMLElement) => void; onDiscuss?: (origin: HTMLElement) => void;
}) {
  const keepReason = v2KeepDisabledReason(change, canDecide);
  const undoReason = v2UndoDisabledReason(change, canDecide);
  const title = v2Title(change, subjectName);
  const pending = change.state === "pending";
  const conflict = change.reason === "conflict";
  const decided = !!feedback && feedback.tone === "done";
  const changed = change.kind === "link" || change.kind === "confirm" || !change.before || !change.after || hasChanges(diffWords(change.before, change.after));
  return <section id={`knowledge-update-${change.id}`} tabIndex={-1} className="kf-change" data-action={change.kind} data-state={change.state}
    data-active="true" aria-label={title}>
    <div className="grid gap-1.5">
      <p className="kf-context" data-testid="v2-context">{v2ContextLine(change, subjectName, path)}</p>
      <h2 className="kf-change-title">{v2Headline(change)}</h2>
      {change.decidedAt && change.attribution && <p className="kf-reason">
        {change.attribution} · {change.route} · <time dateTime={change.decidedAt}>{historyDate.format(new Date(change.decidedAt))} UTC</time>
      </p>}
      {change.why && <p className="kf-reason" data-testid="update-why"><span className="sr-only">Why this was proposed: </span>{change.why}</p>}
      <div className="kf-status-row">
        <span className="studio-status" data-status={v2StatusLine(change)}>{v2StatusLine(change)}</span>
        <AuthorityBadge authority={change.authority} />
      </div>
    </div>

    {changed ? <ChangeBlocks change={change} /> : <div className="kf-blocks"><div className="kf-block" data-tone="plain"><p>{change.videoConcept ? change.after : presentKnowledgeStatement(change.after ?? change.before ?? "")}</p></div></div>}

    {change.levels && <details className="kf-block min-w-0" data-tone="plain">
      <summary className="cursor-pointer text-sm font-medium">Reading levels</summary>
      <p className="my-1 break-words font-medium">{change.levels.headline}</p>
      <ul>{change.levels.bullets.map((bullet, index) => <li key={index}>{change.videoConcept ? readingBulletText(bullet) : presentKnowledgeStatement(readingBulletText(bullet))}</li>)}</ul>
    </details>}
    {(change.effectiveFrom || change.effectiveUntil) && <p className="kf-reason">
      {change.effectiveFrom && <>Effective from <time dateTime={change.effectiveFrom}>{change.effectiveFrom}</time>. </>}
      {change.effectiveUntil && <>Ends <time dateTime={change.effectiveUntil}>{change.effectiveUntil}</time>.</>}
    </p>}
    {!!change.priorQuotes?.length && <V2Quotes quotes={change.priorQuotes} label="Current evidence" heading="Current evidence" />}
    <V2Quotes quotes={change.quotes} label="Cited quotes" heading={conflict ? "Proposed evidence" : "Saved evidence"} />

    {change.restored && <section aria-label="Restored text" className="kf-restored" data-testid="v2-restored">
      <p className="kf-block-label">Restored by undo</p>
      <div className="kf-block" data-tone="plain"><p>{presentKnowledgeStatement(change.restored.text)}</p></div>
      <V2Quotes quotes={change.restored.quotes} label="Restored quotes" heading="Restored quotes" />
    </section>}

    {pending && change.localPaste && <p className="kf-note">
      This paste was processed on your Mac. Keeping a proposal adds it and its cited evidence to shared Knowledge, which approved AI connections can use.
    </p>}
    {pending && change.stale && <p role="status" className="kf-note" data-testid="v2-stale">
      This takeaway changed after the proposal was written. Keep is off so the newer text stays. Skip this proposal.</p>}
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
    {feedback && <p role="status" data-tone={feedback.tone} className="kf-feedback">
      {feedback.tone === "done" && <Check className="size-4" aria-hidden="true" />}{feedback.message}</p>}

    {pending ? !decided && (canDecide ? <div className="kf-actions">
      <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={!!busy || !!keepReason} aria-keyshortcuts="K"
        title={keepReason ?? undefined} onClick={() => onDecide?.("keep")}>{busy === "keep" ? "Saving…" : <>{change.localPaste ? "Keep in shared Knowledge" : conflict ? "Keep proposed fact" : "Keep"} <kbd aria-hidden="true">K</kbd></>}</Button>
      {onEdit && <Button id={`edit-change-${change.id}`} size={null} variant={null} className={buttonClass} disabled={!!busy} aria-keyshortcuts="E"
        onClick={event => onEdit(event.currentTarget)}>Edit <kbd aria-hidden="true">E</kbd></Button>}
      <Button size={null} variant={null} className={buttonClass} disabled={!!busy} aria-keyshortcuts="S"
        onClick={() => onDecide?.("skip")}>{busy === "skip" ? "Skipping…" : <>{conflict ? "Keep current fact" : "Skip"} <kbd aria-hidden="true">S</kbd></>}</Button>
    </div> : <p className="kf-reason">{conflict ? "A decision-maker can resolve this conflict." : "An owner or admin can review this change."}</p>)
      : change.state === "applied" && !change.undone && canDecide ? <div className="kf-actions">
        <Button size={null} variant={null} className={buttonClass} disabled={!!undoReason || !!busy} onClick={() => onConfirmUndo?.(true)}>
          <Undo2 aria-hidden className="mr-1 size-3.5" />{busy === "undo" ? "Undoing…" : "Undo"}</Button>
        {undoReason && <span className="kf-reason" data-testid="v2-undo-reason">{undoReason}</span>}
      </div> : null}

    {pending && !change.localPaste && !change.localProject && !decided && onDiscuss && <Button size={null} variant={null} className={`${buttonClass} w-fit`} disabled={!!busy}
      onClick={event => onDiscuss(event.currentTarget)}>Discuss with AI</Button>}

    <AlertDialog open={confirmUndo} onOpenChange={open => onConfirmUndo?.(open)}>
      <AlertDialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>Undo this change?</AlertDialogTitle>
          <AlertDialogDescription>{undoConfirmCopy(change)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
          <Button type="button" className="min-h-11" onClick={() => onDecide?.("undo")}>Undo change</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
