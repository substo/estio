import Link from "next/link";
import { Check, Undo2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { diffWords, hasChanges } from "@/lib/studio/knowledge-text-diff";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import {
  v2KeepDisabledReason, v2StatusLine, v2Title, v2UndoDisabledReason,
  type V2Change, type V2Feedback, type V2Quote,
} from "@/lib/studio/knowledge-v2-review-policy";
import { AuthorityBadge } from "../../screen-ui";
import { TopicPath } from "../../reading-bullet";
import { DiffText, ViewToggle } from "./diff-view";

const buttonClass = "studio-action studio-action-compact";

/** The exact saved quotes of a change, each with where it sits. A quote with a saved excerpt opens that position. */
export function V2Quotes({ quotes, label }: { quotes: V2Quote[]; label: string }) {
  if (!quotes.length) return <p className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">No quote was saved with this change.</p>;
  return <section aria-label={label} className="space-y-1.5">
    <ul className="knowledge-evidence space-y-1.5">{quotes.map(item => <li key={item.id} data-testid="v2-quote"
      className="space-y-1 break-words border-l-2 border-border pl-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 max-w-full break-words font-medium">{item.title}</span>
        <AuthorityBadge authority={item.authority} />
        <span className="text-xs text-muted-foreground">{item.position}{item.anchored ? "" : " · position not verified"}</span>
      </div>
      {item.quote ? <blockquote className="whitespace-pre-wrap leading-relaxed">{item.quote}</blockquote> : null}
      {item.href ? <Link href={item.href} className="inline-flex min-h-8 items-center text-primary underline">Open saved position</Link> : null}
    </li>)}</ul>
  </section>;
}

function ChangeText({ change, view }: { change: V2Change; view: "changes" | "result" }) {
  const before = change.before ? presentKnowledgeStatement(change.before) : "";
  const after = change.after ? presentKnowledgeStatement(change.after) : "";
  if (change.kind === "link") return <div className="space-y-2" data-testid="v2-link">
    {before && <p className="knowledge-diff" data-view="result">{before}</p>}
    <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Links to</p>
    {change.linked && <p className="knowledge-diff" data-view="result">{presentKnowledgeStatement(change.linked)}</p>}
  </div>;
  if (change.kind === "confirm") return <p className="knowledge-diff" data-view="result">{after || before}</p>;
  return <DiffText parts={diffWords(before, after)} view={view} />;
}

/** What the confirmation says before an Undo. */
export function undoConfirmCopy(change: Pick<V2Change, "kind">) {
  return change.kind === "add" ? "The new takeaway leaves the approved text. Nothing is deleted, and its history stays."
    : "The takeaway goes back to its earlier text and quotes. The change stays in the history.";
}

export type Busy = "keep" | "skip" | "undo" | null;

/** The change as it reads on the page. It holds no state, so every state of the review renders the same way everywhere. */
export function V2ChangeView({ change, subjectName, path, canDecide, view, onView, busy = null, feedback = null, error = "", confirmUndo = false, onConfirmUndo, onDecide }: {
  change: V2Change; subjectName: string; path?: string[]; canDecide: boolean;
  view?: "changes" | "result"; onView?: (view: "changes" | "result") => void; busy?: Busy; feedback?: V2Feedback | null; error?: string;
  confirmUndo?: boolean; onConfirmUndo?: (open: boolean) => void; onDecide?: (action: "keep" | "skip" | "undo") => void;
}) {
  const keepReason = v2KeepDisabledReason(change, canDecide);
  const undoReason = v2UndoDisabledReason(change, canDecide);
  const title = v2Title(change, subjectName);
  const comparable = change.kind !== "link" && change.kind !== "confirm" && !!change.before && !!change.after
    && hasChanges(diffWords(change.before, change.after));
  const pending = change.state === "pending";
  const decided = !!feedback && feedback.tone === "done";
  return <section id={`knowledge-update-${change.id}`} tabIndex={-1} className="knowledge-update" data-action={change.kind} data-state={change.state}
    data-active="true" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0 space-y-1">
        <TopicPath path={path} />
        <h3 className="break-words text-[length:var(--studio-text-control)] font-semibold">{title}</h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="studio-status" data-status={v2StatusLine(change)}>{v2StatusLine(change)}</span>
          <AuthorityBadge authority={change.authority} />
        </div>
      </div>
      {comparable && onView && <ViewToggle view={view ?? "changes"} onChange={onView} label="Show changes or the resulting text" />}
    </div>
    {change.why && <div data-testid="update-why"><p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Why this was proposed</p>
      <p className="whitespace-pre-wrap break-words text-[length:var(--studio-text-compact)]">{change.why}</p></div>}

    <ChangeText change={change} view={comparable ? view ?? "changes" : "result"} />
    {change.retiring.length ? <div className="space-y-1">
      <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Takeaways replaced by this merge</p>
      <ul className="list-disc space-y-1 pl-4">{change.retiring.map((text, index) => <li key={index}>{presentKnowledgeStatement(text)}</li>)}</ul>
    </div> : null}

    <V2Quotes quotes={change.quotes} label="Cited quotes" />

    {change.restored && <section aria-label="Restored text" className="space-y-2 border-t pt-3" data-testid="v2-restored">
      <p className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Restored by undo</p>
      <p className="knowledge-diff" data-view="result">{presentKnowledgeStatement(change.restored.text)}</p>
      <V2Quotes quotes={change.restored.quotes} label="Restored quotes" />
    </section>}

    {pending && change.stale && <p role="status" className="text-[length:var(--studio-text-compact)]" data-testid="v2-stale">
      This takeaway changed after the proposal was written. Keep is off so the newer text stays. Skip this proposal.</p>}
    {error && <p role="alert" className="text-[length:var(--studio-text-control)] text-destructive">{error}</p>}
    {feedback && <p role="status" data-tone={feedback.tone} className="flex items-center gap-1.5 text-[length:var(--studio-text-control)]">
      {feedback.tone === "done" && <Check className="size-4" aria-hidden="true" />}{feedback.message}</p>}

    {pending ? !decided && (canDecide ? <div className="flex flex-wrap items-center gap-1.5">
      <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={!!busy || !!keepReason}
        title={keepReason ?? undefined} onClick={() => onDecide?.("keep")}>{busy === "keep" ? "Saving…" : "Keep"}</Button>
      <Button size={null} variant={null} className={buttonClass} disabled={!!busy} onClick={() => onDecide?.("skip")}>{busy === "skip" ? "Skipping…" : "Skip"}</Button>
    </div> : <p className="text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)]">An owner or admin can review this change.</p>)
      : change.automatic && !change.undone ? <div className="flex flex-wrap items-center gap-2">
        <Button size={null} variant={null} className={buttonClass} disabled={!!undoReason || !!busy} onClick={() => onConfirmUndo?.(true)}>
          <Undo2 aria-hidden className="mr-1 size-3.5" />{busy === "undo" ? "Undoing…" : "Undo"}</Button>
        {undoReason && <span className="text-sm" data-testid="v2-undo-reason">{undoReason}</span>}
      </div> : null}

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

