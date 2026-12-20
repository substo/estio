"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import type { Proposal, ReviewRequest, ShareRequest } from "@/lib/build/review-guidance-api";
import { isLibraryReviewProse, libraryReviewProseLimit } from "@/lib/build/review-note";
import { useCommentGuidance, type GuidanceEditor, type GuidanceSession } from "./use-comment-guidance";

export type GuidanceCapability = { authority: "owner" };
type ShareCopy = Extract<ShareRequest, { action: "confirm" }>["reviewed"];
type ReviewCopy = Extract<ReviewRequest, { action: "confirm" }>["reviewed"];
type Message = Pick<ShareCopy["feedback"], "text" | "reason">;
const classification = { idea: "Idea", request: "Request", undecided: "Undecided" };
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const actions = "flex flex-wrap gap-2";
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

export function ReviewNoteGuidance({ eventId, session, authorize, missing, restoreFocus, children }: {
  eventId: string;
  session: GuidanceSession;
  authorize: () => Promise<boolean>;
  missing: () => void;
  restoreFocus: () => void;
  children: (visible: boolean) => ReactNode;
}) {
  const editor = useCommentGuidance({ eventId, session, authorize, missing });
  const { open, step, busy } = editor;
  const pending = editor.record.recovery;
  const title = step.kind === "browse" ? "Project guidance" : step.kind === "share"
    ? step.preview ? "Preview project submission" : "Write project submission"
    : step.preview ? "Preview proposal review" : "Review proposal";
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const lookupUnavailable = editor.disabled.has("review");
  useLayoutEffect(() => {
    if (open) {
      if (step.kind === "browse" && opener.current?.isConnected && !opener.current.disabled && !pending && !busy) {
        opener.current.focus();
        opener.current = null;
      } else {
        heading.current?.focus();
      }
    } else if (wasOpen.current) {
      if (trigger.current) trigger.current.focus();
      else restoreFocus();
    }
    wasOpen.current = open;
    // Loading or completing a request must not pull focus away from an active control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, title]);
  useLayoutEffect(() => {
    if (open && (editor.problem || lookupUnavailable) && document.activeElement === document.body) heading.current?.focus();
  }, [open, editor.problem, lookupUnavailable]);

  function backToComment() {
    opener.current = null;
    editor.close();
  }
  function preview() {
    heading.current?.focus();
    editor.preview();
  }

  return <>
    <div hidden={open} className="space-y-3">
      {children(!open)}
      {(!lookupUnavailable || (pending && !editor.disabled.has(pending.confirmation.kind))) &&
        <FormButton ref={trigger} size="sm" onClick={editor.show}>Project guidance</FormButton>}
    </div>
    {open && <section aria-labelledby={id} className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
      <h3 ref={heading} id={id} tabIndex={-1} className="font-medium">{title}</h3>
      <div className={actions}>
        <FormButton size="sm" onClick={backToComment}>Back to original comment</FormButton>
        {step.kind !== "browse" && <FormButton size="sm" onClick={editor.back}>Back to proposals</FormButton>}
        {step.kind === "browse" && !lookupUnavailable &&
          <FormButton size="sm" aria-disabled={editor.filingPending || busy === "confirm" || busy === "recover"}
            onClick={editor.refresh}>Refresh proposals</FormButton>}
      </div>
      {busy && <p role="status">{{
        lookup: "Checking the filing and proposals…", older: "Checking older proposals…", preview: "Checking the project preview…",
        confirm: "Saving your confirmation…", recover: "Checking the receipt…",
      }[busy]}</p>}
      {editor.notice && <p role="status">{editor.notice}</p>}
      {editor.problem && <p role="alert">{editor.problem}</p>}
      {editor.filingPending && <p role="status">Wait for the filing change to finish, then refresh proposals.</p>}
      {lookupUnavailable && <p role="status">Project proposal lookup is unavailable.</p>}
      {pending && !busy && <div className="space-y-2 rounded-lg bg-form-soft p-3">
        {pending.sending ? <p role="status">Waiting for the previous request to finish.</p>
          : !editor.problem && <p role="status">Check the receipt to verify the earlier confirmation.</p>}
        <details>
          <summary className="cursor-pointer">View the confirmation</summary>
          {pending.confirmation.kind === "share" ? <Submission copy={pending.confirmation.input.reviewed} />
            : <Decision copy={pending.confirmation.input.reviewed} />}
        </details>
        {editor.disabled.has(pending.confirmation.kind) ? <p>Receipt checking is unavailable.</p>
          : !pending.sending && <FormButton size="sm" onClick={editor.recover}>Check receipt</FormButton>}
      </div>}
      <div hidden={step.kind !== "browse"} className="space-y-3">
        <ProposalList editor={editor} choose={(item, button) => {
          opener.current = button;
          editor.startReview(item);
        }} create={button => {
          opener.current = button;
          editor.startShare();
        }} />
      </div>
      {editor.pages && step.kind === "share" && !editor.disabled.has("share") &&
        (step.preview ? <>
          <Submission copy={step.preview.reviewed} />
          <PreviewActions edit={editor.edit} confirm={editor.confirm}>Share with project</PreviewActions>
        </> : <ShareFields editor={editor} preview={preview} />)}
      {editor.pages && step.kind === "review" && !editor.disabled.has("review") &&
        (step.preview ? <>
          <Decision copy={step.preview.reviewed} />
          <PreviewActions edit={editor.edit} confirm={editor.confirm}>
            {step.preview.reviewed.outcome === "accept" ? "Confirm acceptance" : "Confirm dismissal"}
          </PreviewActions>
        </> : <ReviewFields editor={editor} item={step.item} preview={preview} />)}
    </section>}
  </>;
}

function ProposalList({ editor, choose, create }: {
  editor: GuidanceEditor;
  choose: (item: Proposal, button: HTMLButtonElement) => void;
  create: (button: HTMLButtonElement) => void;
}) {
  const { pages, busy, disabled, record } = editor;
  const start = useRef<HTMLDetailsElement>(null);
  const olderButton = useRef<HTMLButtonElement>(null);
  const afterPage = useRef<HTMLParagraphElement>(null);
  const previous = useRef<typeof pages>(undefined);
  useLayoutEffect(() => {
    if (pages && previous.current && pages.cursors.length > previous.current.cursors.length) {
      if (pages.items.length > previous.current.items.length) start.current?.querySelector("summary")?.focus();
      else if (pages.before) olderButton.current?.focus();
      else afterPage.current?.focus();
    }
    previous.current = pages;
  }, [pages]);
  if (!pages || disabled.has("review")) return null;
  const { current } = pages.first;
  const earlier = pages.items.filter(item => item.classificationRevision !== current?.revision);
  const recent = pages.items.filter(item => item.classificationRevision === current?.revision);
  const nextItem = previous.current && pages.cursors.length > previous.current.cursors.length
    ? pages.items[previous.current.items.length] : undefined;
  const blocked = !!busy || !!record.recovery;
  function rows(items: Proposal[]) {
    return items.map(item => <li key={item.draftEventId} className="rounded-lg bg-form-soft p-3">
      <details ref={item === nextItem ? start : undefined}>
        <summary className="cursor-pointer font-medium">{item.feature.name} · Pending · <time dateTime={item.recordedAt}>
          {time.format(new Date(item.recordedAt))}
        </time></summary>
        <div className="mt-2 space-y-2">
          <ProposalCopy item={item} />
          {item.eligible ? <FormButton size="sm" onClick={event => choose(item, event.currentTarget)}
            disabled={blocked}>Review proposal</FormButton>
            : <p className="fm-meta">This proposal is unavailable for review under the current filing and Product revision.</p>}
        </div>
      </details>
    </li>);
  }
  return <>
    <section className="space-y-2 rounded-lg bg-form-soft p-3" aria-label="Current filing">
      <h4 className="font-medium">Current filing</h4>
      {current ? <>
        <p>{classification[current.disposition]} · Filing revision {current.revision}</p>
        {current.shareFeature ? <Feature feature={current.shareFeature} /> : current.target ?
          <p>Filed feature · Product revision {current.target.revision}<br /><span className="fm-meta">{current.target.id}</span></p>
          : <p>Assignment removed.</p>}
        {current.shareFeature && !disabled.has("share") && <FormButton size="sm" disabled={blocked}
          onClick={event => create(event.currentTarget)}>Write project submission</FormButton>}
      </> : <p>No filing yet.</p>}
      {disabled.has("share") && <p>Project submissions are unavailable.</p>}
    </section>
    <section className="space-y-2" aria-label="Pending proposals">
      <h4 className="font-medium">Pending proposals</h4>
      {recent.length > 0 && <ul className="space-y-2">{rows(recent)}</ul>}
      {earlier.length > 0 && <>
        <h5 className="font-medium">From earlier filings</h5>
        <ul className="space-y-2">{rows(earlier)}</ul>
      </>}
      {!pages.items.length && <p>{pages.before ? "No pending proposals on this page." : "No pending proposals found."}</p>}
      {pages.before ? <FormButton ref={olderButton} size="sm" onClick={editor.older}
        aria-disabled={!!busy}>Older proposals</FormButton> :
        <p ref={afterPage} tabIndex={-1} className={pages.cursors.length ? "fm-meta" : "sr-only"}>End of proposals.</p>}
    </section>
  </>;
}

function Feature({ feature }: { feature: ShareCopy["feature"] }) {
  return <div>
    <p className={prose}><strong>{feature.name}</strong></p>
    <p className={prose}>{feature.purpose}</p>
    <p className="fm-meta">{feature.app === "both" ? "Available in Estio and Substo" : "Available in Estio"} · Product revision {feature.revision}</p>
  </div>;
}

function ProjectCopy({ feedback, decision }: { feedback: Message; decision: Message }) {
  return <dl className="space-y-2">
    {[
      ["Project feedback", feedback.text],
      ["Feedback reason", feedback.reason],
      ["Proposed decision", decision.text],
      ["Decision reason", decision.reason],
    ].map(([label, text]) => <div key={label}>
      <dt className="font-medium">{label}</dt><dd className={prose}>{text}</dd>
    </div>)}
  </dl>;
}

function ProposalCopy({ item }: { item: Proposal | ReviewCopy }) {
  return <>
    <p className="fm-meta">Project audience · Estio guidance · Request · Filing revision {item.classificationRevision}</p>
    <Feature feature={item.feature} />
    <ProjectCopy feedback={item.feedback} decision={item.decision} />
    <p className="fm-meta">Feedback citation · Revision {item.decision.citation.revision} · {item.decision.citation.recordId}</p>
    <p className="fm-meta">Pending decision · Revision {item.decision.revision} · No active predecessor</p>
  </>;
}

function Submission({ copy }: { copy: ShareCopy }) {
  return <div className="space-y-2 rounded-lg bg-form-soft p-3">
    <p className="fm-meta">Project audience · Estio guidance · Filing revision {copy.classificationRevision}</p>
    <Feature feature={copy.feature} />
    <ProjectCopy feedback={copy.feedback} decision={copy.decision} />
    <p>Sharing makes all four fields visible to the project and leaves the proposal pending.</p>
  </div>;
}

function Decision({ copy }: { copy: ReviewCopy }) {
  return <div className="space-y-2 rounded-lg bg-form-soft p-3">
    <ProposalCopy item={copy} />
    <p className="font-medium">{copy.outcome === "accept" ? "Accept proposal" : "Dismiss proposal"}</p>
    <div><p className="font-medium">Project review reason</p><p className={prose}>{copy.reason}</p></div>
    <p>{copy.outcome === "accept" ? "Acceptance records this rule for Estio guidance." : "Dismissal closes this pending proposal."}
      {" The project can read your review reason."}</p>
  </div>;
}

function TextField({ label, value, edit }: { label: string; value: string; edit: (value: string) => void }) {
  return <label className="fm-label">{label}
    <textarea className="fm-field" autoComplete="off" rows={2} maxLength={libraryReviewProseLimit} value={value}
      onChange={event => edit(event.target.value)} />
  </label>;
}

function ShareFields({ editor, preview }: { editor: GuidanceEditor; preview: () => void }) {
  const { feedback, decision } = editor.record.share;
  const valid = [feedback.text, feedback.reason, decision.text, decision.reason].every(isLibraryReviewProse);
  return <fieldset className="min-w-0 space-y-3" disabled={!!editor.busy}>
    <legend className="sr-only">Project submission fields</legend>
    <p>Write new text for the project. The project can read all four fields after you share. This rule would apply to Estio only.</p>
    <TextField label="Project feedback" value={feedback.text}
      edit={text => editor.editShare({ feedback: { ...feedback, text }, decision })} />
    <TextField label="Feedback reason" value={feedback.reason}
      edit={reason => editor.editShare({ feedback: { ...feedback, reason }, decision })} />
    <TextField label="Proposed decision" value={decision.text}
      edit={text => editor.editShare({ feedback, decision: { ...decision, text } })} />
    <TextField label="Decision reason" value={decision.reason}
      edit={reason => editor.editShare({ feedback, decision: { ...decision, reason } })} />
    <FormButton size="sm" variant="primary" onClick={preview} disabled={!valid}>Preview submission</FormButton>
  </fieldset>;
}

function ReviewFields({ editor, item, preview }: { editor: GuidanceEditor; item: Proposal; preview: () => void }) {
  const group = useId();
  const { outcome, reason } = editor.reviewDraft;
  return <div className="space-y-3">
    <p className={prose}>{item.feature.name} · {item.decision.text}</p>
    <p>Choose an outcome. The project can read your review reason after you confirm.</p>
    <fieldset className="min-w-0 space-y-2" disabled={!!editor.busy}>
      <legend className="font-medium">Outcome</legend>
      {(["accept", "dismiss"] as const).map(value => <label key={value} className="fm-check">
        <input type="radio" name={group} checked={outcome === value} onChange={() => editor.editReview({ outcome: value, reason })} />
        {value === "accept" ? "Accept proposal" : "Dismiss proposal"}
      </label>)}
      <TextField label="Project review reason" value={reason} edit={text => editor.editReview({ outcome, reason: text })} />
      <FormButton size="sm" variant="primary" onClick={preview}
        disabled={!outcome || !isLibraryReviewProse(reason)}>Preview review</FormButton>
    </fieldset>
  </div>;
}

function PreviewActions({ edit, confirm, children }: { edit: () => void; confirm: () => void; children: ReactNode }) {
  return <div className={actions}>
    <FormButton size="sm" onClick={edit}>Edit draft</FormButton>
    <FormButton size="sm" variant="primary" onClick={confirm}>{children}</FormButton>
  </div>;
}
