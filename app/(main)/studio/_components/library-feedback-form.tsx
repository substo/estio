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

export function LibraryFeedbackForm({ page, target, workspace, back }: {
  page: string; target: LibraryTargetKey; workspace: ReactNode; back: () => void;
}) {
  const [offer, setOffer] = useState<FeedbackOffer>();
  const [file, setFile] = useState(false);
  const [comment, setComment] = useState("");
  const [goal, setGoal] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, retry] = useState(0);
  const snapshot = useRef<FeedbackDraft | null>(null);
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

  async function save() {
    if (busy.current || saved || !comment.trim() || offer === undefined) return;
    if (!privateFeedbackText(comment) || (goal.trim() && !privateFeedbackText(goal))) {
      setError("Remove links, contact details, identifiers, markup and secrets before saving.");
      return;
    }
    busy.current = true;
    setSaving(true);
    setError("");
    const draft = snapshot.current ??= {
      page, target, eventId: crypto.randomUUID(), viewport: innerWidth < 768 ? "narrow" : "wide",
      comment, ...(goal.trim() && {goal}), filing: file && offer ? offer.fingerprint : null,
    };
    try {
      // A retry first checks for the original receipt. Never send a new event
      // merely because the response was lost or the short intent expired.
      const prepared = await post({ action: "prepare", ...draft });
      const receipt = prepared?.saved === draft.eventId ? prepared :
        await post({ action: "save", ...draft, intent: feedbackIntent.parse(prepared) });
      if (receipt?.saved !== draft.eventId) throw new Error();
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error && reason.message === "409"
        ? "The feature changed. Check Saved comments before you edit or save without a feature."
        : "Save unconfirmed. Check your connection, sign-in and Location. Retry with the same text or check Saved comments.");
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
      <p role="status">Your comment is private. {file && offer ? "Filed under " + offer.name + "." : "Saved without a feature."} No task started.</p>
      <a className="inline-block p-2 underline" href="/dearbuild">Open DearBuild</a>
      <a className="inline-block p-2 underline" href="/studio/library">Return to Library</a>
    </> : <>
      {offer === undefined ? !error && <p role="status">Checking the feature…</p> : offer ?
        <label className="flex items-center gap-2"><input type="checkbox" checked={file} disabled={saving}
          onChange={event => { snapshot.current = null; setFile(event.target.checked); }}/> File under {offer.name}{!offer.verified && " (owner-described link)"}</label> :
        <p>No clear feature. You can file this later in Saved comments.</p>}
      <label className="block">Comment<textarea className="mt-1 block w-full rounded-lg border p-2 text-base" ref={field}
        disabled={saving} rows={3} value={comment} autoComplete="off" maxLength={libraryReviewProseLimit}
        onChange={event => { snapshot.current = null; setComment(event.target.value); }}/></label>
      <label className="block">Goal (optional)<textarea className="mt-1 block w-full rounded-lg border p-2 text-base"
        disabled={saving} rows={2} value={goal} autoComplete="off" maxLength={libraryReviewProseLimit}
        onChange={event => { snapshot.current = null; setGoal(event.target.value); }}/></label>
      <p className="text-xs text-form-muted">Private to your account in Saved comments. Omit customer details and secrets. Saving starts no work. If you close this tab after pressing Save, the comment may still be saved.</p>
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {error && offer === undefined ? <button type="button" className="rounded-xl bg-form-soft px-3 py-2"
          onClick={() => {setError(""); retry(n => n+1);}}>Check again</button> :
        <button type="button" disabled={saving || !comment.trim() || offer === undefined} onClick={save}
          className="rounded-xl bg-form-accent px-3 py-2 font-medium text-white disabled:opacity-50">
          {saving ? "Saving…" : snapshot.current && error ? "Retry save" : "Save feedback"}</button>}
        <button type="button" disabled={saving} onClick={back} className="rounded-xl bg-form-soft px-3 py-2">Back to controls</button>
        <a className="px-3 py-2" href="/studio/library">Cancel</a>
      </div>
    </>}
  </section>;
}
