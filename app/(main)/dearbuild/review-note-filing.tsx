"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import { libraryReviewProseLimit } from "@/lib/build/review-note";
import { associationCommandFor, type LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import { FiledFeatureContext, type ContextSession } from "./filed-feature-context";
import { useCommentFiling, type FilingIntent, type FilingItem, type FilingProps } from "./use-comment-filing";

type Review = LibraryAssociationReview;
type Feature = Review["choices"]["candidates"][number];
type Editor = ReturnType<typeof useCommentFiling>;
const labels = { idea: "Idea", request: "Request", undecided: "Undecided" };
const meanings = { idea: "Keep for later", request: "Ask for a change", undecided: "Decide later" };
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function needsReference(feature: Feature, review: Review) {
  return review.choices.candidates.some(other => other.name === feature.name && other.id !== feature.id);
}

function FeatureName({ feature, reference }: { feature: Feature; reference?: boolean }) {
  return <span className="block min-w-0">
    <strong className="block font-medium">{feature.name}</strong>
    <span className="block whitespace-pre-wrap">{feature.purpose}</span>
    <span className="fm-meta">{feature.app === "both" ? "Estio and Substo" : "Estio"} · Product revision {feature.revision}</span>
    {reference && <span className="fm-meta block">{feature.id}</span>}
  </span>;
}

function Details({ data }: { data: FilingItem | FilingIntent["command"] }) {
  return <>
    <p>{labels[data.disposition]}</p>
    {data.reason && <p className="whitespace-pre-wrap"><span className="fm-meta">Why · </span>{data.reason}</p>}
    {data.outcome && <p className="whitespace-pre-wrap"><span className="fm-meta">Intended result · </span>{data.outcome}</p>}
  </>;
}

function Change({ item, review }: { item: FilingItem; review: Review }) {
  const { target } = item;
  const exact = target && review.choices.candidates.find(f => f.id === target.id && f.revision === target.revision);
  return <div className="space-y-1 rounded-lg bg-form-soft p-3">
    <p className="fm-meta">Change {item.revision} · <time dateTime={item.recordedAt}>{time.format(new Date(item.recordedAt))}</time></p>
    {target ? <>
      <p className="font-medium">{exact?.name ?? "Previously recorded feature"} · Product revision {target.revision}</p>
      {(!exact || needsReference(exact, review)) && <p className="fm-meta">{target.id}</p>}
    </> : <p className="font-medium">Unfiled · Assignment removed</p>}
    <Details data={item} />
  </div>;
}

function Choices({ review, editor }: { review: Review; editor: Editor }) {
  const group = useId();
  const previousChoice = useRef<HTMLInputElement>(null);
  const [option, choose] = useState<Review["options"][number]>();
  const [disposition, classify] = useState<FilingItem["disposition"]>();
  const { reason, outcome } = editor.record.draft;
  const { candidates } = review.choices;
  const remove = review.options.at(-1);
  const feature = candidates.find(f => f.id === option?.target?.id);
  const command = option && disposition && associationCommandFor(review).safeParse({
    ...option, eventId: review.eventId, disposition, ...(reason.trim() && { reason }), ...(outcome.trim() && { outcome }),
  });
  const canRemove = review.current?.target && remove?.action === "unfile";
  const saved = review.current;
  const previous = review.comparison === "stale" && saved?.target ? review.options.find(o =>
    o.target?.id === saved.target?.id && o.target?.revision === saved.target?.revision) : undefined;
  if (!review.options.length || (!candidates.length && !canRemove)) {
    return <p role="status">{review.choices.partial ? "The feature list is incomplete." : "No verified choices are available."} You can’t change the filing now.</p>;
  }
  return <div className="space-y-3">
    {previous && saved && !option && !disposition && !reason && !outcome &&
      <FormButton size="sm" onClick={() => {
        choose(previous);
        classify(saved.disposition);
        editor.edit({ reason: saved.reason ?? "", outcome: saved.outcome ?? "" });
        previousChoice.current?.focus();
      }}>Use previous details</FormButton>}
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium">Where does this Estio comment belong?</legend>
      {candidates.map((candidate, i) => <label key={candidate.id} className="fm-check">
        <input type="radio" name={group} ref={previous === review.options[i] ? previousChoice : undefined}
          checked={option === review.options[i]} onChange={() => choose(review.options[i])} />
        <FeatureName feature={candidate} reference={needsReference(candidate, review)} />
      </label>)}
      {canRemove && <label className="fm-check">
        <input type="radio" name={group} checked={option === remove} onChange={() => choose(remove)} />
        Remove assignment
      </label>}
    </fieldset>
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium">How do you see it?</legend>
      {(["idea", "request", "undecided"] as const).map(value => <label key={value} className="fm-check">
        <input type="radio" name={group + "-type"} checked={disposition === value} onChange={() => classify(value)} />
        {labels[value]} · {meanings[value]}
      </label>)}
    </fieldset>
    <label className="fm-label">Why (optional)
      <textarea className="fm-field" autoComplete="off" rows={2} maxLength={libraryReviewProseLimit} value={reason}
        onChange={event => editor.edit({ reason: event.target.value, outcome })} />
    </label>
    <label className="fm-label">Intended result (optional)
      <textarea className="fm-field" autoComplete="off" rows={2} maxLength={libraryReviewProseLimit} value={outcome}
        onChange={event => editor.edit({ reason, outcome: event.target.value })} />
    </label>
    {command && !command.success && <p role="alert">Check your text. Use up to 4,000 characters in each field.</p>}
    {option && <div className="rounded-lg bg-form-soft p-3">
      {feature ? <FeatureName feature={feature} reference={needsReference(feature, review)} /> : <p>Remove the assignment and keep the original comment and history.</p>}
      {disposition && <p>{labels[disposition]} · Estio</p>}
    </div>}
    <p className="fm-meta">Saving keeps the original comment and goal. It starts no work and gives no approval.</p>
    <FormButton variant="primary" size="sm" disabled={!command || !command.success}
      onClick={() => { if (command && command.success) editor.save({ command: command.data, feature }); }}>
      {option?.action === "unfile" ? "Confirm removal" : "Confirm filing"}
    </FormButton>
  </div>;
}

type FilingContext = Pick<FilingProps, "filing" | "missing"> & { session?: ContextSession };
function FilingPanel({ editor, session, filing, missing }: { editor: Editor } & FilingContext) {
  const { busy, review, record, history, notice, problem } = editor;
  const pending = record.pending;
  const firstNew = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (history) {
      if (!history.start) editor.historyTitle.current?.focus();
      else firstNew.current?.focus();
    }
  }, [history, editor.historyTitle]);

  return <section aria-label="Comment filing" className="space-y-3 text-sm [overflow-wrap:anywhere]">
    <h3 ref={editor.heading} tabIndex={-1} className="font-medium">Comment filing · Estio</h3>
    <div className="flex flex-wrap gap-2">
      <FormButton size="sm" onClick={editor.close}>Back to features</FormButton>
      <FormButton size="sm" onClick={editor.refresh} disabled={busy === "save"}>Refresh filing</FormButton>
    </div>
    {notice && <p role="status">{notice}</p>}
    {busy === "review" && <p role="status">Checking the current filing…</p>}
    {busy === "save" && <p role="status">Saving your change…</p>}
    {problem && <p role="alert">{problem}</p>}
    {pending && !busy && <>
      <p role="alert">We couldn’t confirm this change. Retrying sends the same details and can save the change if it didn’t go through.</p>
      <div className="space-y-1 rounded-lg bg-form-soft p-3">
        {pending.feature ? <FeatureName feature={pending.feature} reference /> : <p>Remove assignment</p>}
        <Details data={pending.command} />
      </div>
      <FormButton size="sm" onClick={() => editor.save(pending)}>Retry same change</FormButton>
    </>}
    {review && <>
      <h4 className="font-medium">Current filing</h4>
      {review.current ? <Change item={review.current} review={review} /> : <p>Unfiled · No changes yet</p>}
      {review.current?.target && review.comparison !== "matched" && <p role="status">
        {review.comparison !== "stale" ? "We couldn’t verify the Library link. Refresh filing to check again."
          : !review.choices.candidates.length ? "No features are linked. Keep the saved filing or remove the assignment below."
          : "Library details changed. Check the choices below and confirm the filing again before using it for guidance or work."}
      </p>}
      {session && !busy && !pending && !history && <FiledFeatureContext
        review={review} session={session} filing={filing} missing={missing} />}
      {review.current && <FormButton ref={editor.historyButton} size="sm" aria-expanded={!!history}
        aria-disabled={!!busy} onClick={busy ? undefined : history ? editor.hideHistory : editor.loadHistory}>
        {history ? "Hide history" : "View correction history"}
      </FormButton>}
      {history && <>
        <h4 tabIndex={-1} ref={editor.historyTitle} className="font-medium">Correction history · Newest first</h4>
        <ol className="space-y-2">
          {history.items.map((item, index) => <li key={item.revision} tabIndex={-1} ref={index === history.start ? firstNew : null}>
            <Change item={item} review={review} />
          </li>)}
        </ol>
        {history.beforeRevision !== null && <FormButton size="sm" aria-disabled={!!busy} onClick={editor.loadHistory}>Older changes</FormButton>}
      </>}
      {busy === "history" && <p role="status">Checking correction history…</p>}
      {!pending && <div hidden={!!history || !!busy}><Choices review={review} editor={editor} /></div>}
    </>}
  </section>;
}

export function CommentFiling({ children, delivery, onReview, session, ...props }: FilingProps & FilingContext & {
  children: ReactNode;
  delivery: ReactNode;
  onReview: () => void;
}) {
  const editor = useCommentFiling(props);
  const open = editor.open && !props.filing.disabled;
  const returning = useRef(false);
  const disabled = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!open && returning.current) (editor.trigger.current ?? disabled.current)?.focus();
    returning.current = open;
  }, [open, editor.trigger]);
  return <div className="min-w-0 space-y-3 border-t border-form-line pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
    <div hidden={open} className="space-y-3">
      {children}
      {props.filing.disabled
        ? <p role="status" tabIndex={-1} ref={disabled}>Filing and correction history are disabled.</p>
        : <FormButton ref={editor.trigger} size="sm" onClick={() => { onReview(); editor.refresh(); }}>Review filing</FormButton>}
      {delivery}
    </div>
    {open && <FilingPanel editor={editor} filing={props.filing} missing={props.missing} session={session} />}
  </div>;
}
