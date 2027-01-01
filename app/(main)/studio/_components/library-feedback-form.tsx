"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { libraryDraftLabels, type LibraryTargetKey } from "@/lib/build/library-draft";
import { privateFeedbackText, feedbackIntent, feedbackOffer, feedbackPath, type FeedbackDraft, type FeedbackOffer, type FeedbackRequest } from "@/lib/build/library-feedback-api";
import { libraryReviewProseLimit } from "@/lib/build/review-note";

async function post(input: FeedbackRequest, signal?: AbortSignal) {
  const response = await fetch(feedbackPath, {
    method: "POST", credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal,
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

type FormProps = {
  page: string; target: LibraryTargetKey; workspace: ReactNode; back: () => void;
};

export function LibraryFeedbackForm(props: FormProps) {
  return <FeedbackEditor key={props.page + props.target} {...props} />;
}

function FeedbackEditor({ page, target, workspace, back }: FormProps) {
  const [offer, setOffer] = useState<FeedbackOffer>();
  const [file, setFile] = useState(false);
  const [comment, setComment] = useState("");
  const [goal, setGoal] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, retry] = useState(0);
  const [previous, setPrevious] = useState<{
    draft: FeedbackDraft; receipt: "unknown" | "missing" | "confirmed";
  }>();
  const busy = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const done = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    field.current?.focus();
    void post({action: "inspect", page}, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const link = feedbackOffer.parse(result[target] ?? null);
      setOffer(link);
      setFile(link?.verified === true);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Cannot check this Library. Check your connection, Location and sign-in.");
    });
    return () => controller.abort();
  }, [page, target, attempt]);
  useEffect(() => { if (saved) done.current?.focus(); }, [saved]);

  const filing = file && offer ? offer.fingerprint : null;
  const same = previous && previous.draft.comment === comment &&
    previous.draft.goal === (goal.trim() ? goal : undefined) && previous.draft.filing === filing;
  const checkOnly = previous?.receipt === "unknown" && !same;
  const confirmed = previous?.receipt === "confirmed";
  const action = checkOnly ? "Check previous save" : confirmed ? (same ? "View saved feedback" : "Save as new feedback")
    : same ? "Retry save" : "Save feedback";

  async function save() {
    if (busy.current || saved || offer === undefined) return;
    if (confirmed && same) return setSaved(true);
    if (!checkOnly && (!privateFeedbackText(comment) || (goal.trim() && !privateFeedbackText(goal)))) {
      setError("Remove links, contact details, identifiers, markup and secrets before saving.");
      return;
    }
    busy.current = true;
    setSaving(true);
    setError("");
    let submitted: FeedbackDraft | undefined;
    try {
      // Check the original even after a resize. A missing receipt can race a late
      // commit, so keep its unique ID until the server confirms the original.
      const draft: FeedbackDraft = same || checkOnly ? previous.draft : {
        page, target, eventId: previous && !confirmed ? previous.draft.eventId : crypto.randomUUID(),
        viewport: innerWidth < 768 ? "narrow" : "wide", comment, ...(goal.trim() && {goal}), filing,
      };
      const prepared = await post({ action: "prepare", ...draft });
      const intent = prepared?.saved === draft.eventId ? null : feedbackIntent.parse(prepared);
      if (checkOnly) {
        // Discard the original intent. Edits require a separate click and a fresh intent.
        setPrevious({draft, receipt: intent ? "missing" : "confirmed"});
        return;
      }
      if (intent) {
        submitted = draft;
        const receipt = await post({ action: "save", ...draft, intent });
        if (receipt?.saved !== draft.eventId) throw new Error();
      }
      setSaved(true);
    } catch (reason) {
      if (reason instanceof Error && reason.message === "409") {
        if (previous && !confirmed) setPrevious({draft: previous.draft, receipt: "unknown"});
        setError("The feature or comment changed. Check Saved comments before you try again.");
      } else {
        if (submitted) setPrevious({draft: submitted, receipt: "unknown"});
        setError("Save unconfirmed. Check your connection, sign-in and Location. Retry or check Saved comments.");
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <section className="absolute inset-x-3 top-1/2 mx-auto max-h-[90dvh] max-w-lg -translate-y-1/2 space-y-3 overflow-y-auto rounded-2xl bg-form-surface p-4 text-sm shadow-lg">
    <h2 id="plan-target" tabIndex={-1} ref={done} className="text-base font-semibold">{saved ? "Feedback saved" : "Leave feedback"}</h2>
    {workspace}
    <p>{libraryDraftLabels[target]} · Reviewer-reported</p>
    {saved ? <>
      <p role="status">Your comment is private. {file && offer ? "Find it in Product → " + offer.name + " → Filed comments." : "Find it in Saved comments."} No task started.</p>
      <a className="inline-block p-2 underline" href="/dearbuild">Open DearBuild</a>
      <a className="inline-block p-2 underline" href="/studio/library">Return to Library</a>
    </> : <>
      {offer === undefined ? !error && <p role="status">Checking the feature…</p> : offer ?
        <label className="flex items-center gap-2"><input type="checkbox" checked={file} disabled={saving}
          onChange={event => setFile(event.target.checked)}/> Save under {offer.name}
          {offer.differentRelease ? " (the page may have changed)" : !offer.verified && " (owner suggestion)"}</label> :
        <p>You can find this in Saved comments. No feature is selected.</p>}
      <label className="block">Comment<textarea className="mt-1 block w-full rounded-lg border p-2 text-base" ref={field}
        disabled={saving} rows={3} value={comment} autoComplete="off" maxLength={libraryReviewProseLimit}
        onChange={event => setComment(event.target.value)}/></label>
      <label className="block">Goal (optional)<textarea className="mt-1 block w-full rounded-lg border p-2 text-base"
        disabled={saving} rows={2} value={goal} autoComplete="off" maxLength={libraryReviewProseLimit}
        onChange={event => setGoal(event.target.value)}/></label>
      <p className="text-xs text-form-muted">Private to your account in Saved comments. Omit customer details and secrets. Saving starts no work. If you close this tab after pressing Save, the comment may still be saved.</p>
      {error && <p role="alert">{error}</p>}
      {confirmed && <p role="status">Your previous feedback was saved.{!same && " Your edits are separate and have not been saved."}</p>}
      {previous?.receipt === "missing" && <p role="status">No receipt found. Review the fields before saving.</p>}
      <div className="flex flex-wrap gap-2">
        {error && offer === undefined ? <button type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={() => {setError(""); retry(n => n+1);}}>Check again</button> :
        <button type="button" disabled={saving || (!checkOnly && !comment.trim()) || offer === undefined}
          onClick={event => { if (event.detail < 2) void save(); }}
          className="rounded-xl bg-form-accent px-3 py-2 font-medium text-white disabled:opacity-50">
          {saving ? (checkOnly ? "Checking…" : "Saving…") : action}</button>}
        <button type="button" disabled={saving} onClick={back} className="rounded-xl bg-form-soft px-3 py-2">Back to controls</button>
        <a className="px-3 py-2" href="/studio/library">Cancel</a>
      </div>
    </>}
  </section>;
}
