"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { evidenceHref } from "@/lib/studio/knowledge-evidence-policy";
import { subjectCreationSections, type SubjectCreationOptions, type SubjectCreationRun, type SubjectCreationEvidence, type SubjectCreationDirection } from "@/lib/studio/subject-creation-policy";

const endpoint = "/studio/assistant/subject-creation/api";
const stageLabel = { opening: "Opening", middle: "Main section", close: "Close" };
const creative: Record<SubjectCreationDirection, string> = {
  question: "Ask a question to frame the subject.",
  demonstration: "Show an example on camera.",
  explanation: "Walk through the point in plain language.",
  comparison: "Use a side-by-side visual.",
  recap: "Recap the point for the viewer.",
};
const gapLabel = {
  none: "Review the evidence before filming.",
  partial: "The selected subject covers part of this request. Check the remaining details before filming.",
  missing: "The selected subject has no verified evidence for this request.",
  conflict: "The supplied evidence conflicts. Resolve it before filming.",
};

function Evidence({ item, run }: { item: SubjectCreationEvidence; run?: string }) {
  return <li className="space-y-1 break-words">
    <p className="whitespace-pre-wrap">{item.text}</p>
    <details className="rounded border px-2 py-1 text-sm">
      <summary className="cursor-pointer">Supporting evidence · revision {item.revision}</summary>
      <blockquote className="mt-2 whitespace-pre-wrap border-l-2 pl-2 [overflow-wrap:anywhere]">{item.quote}</blockquote>
      <p className="mt-1 text-muted-foreground">{item.source ?? "Saved evidence"}{item.byteRange ? ` · bytes ${item.byteRange.start}–${item.byteRange.end}` : ""}</p>
      {run ? <Link className="inline-block py-1 text-primary underline" target="_blank" rel="noopener noreferrer"
        href={`${evidenceHref(item.statementId, item.revision, item.evidenceId)}?creation=${run}`}>Open cited passage (new tab)</Link> : null}
    </details>
  </li>;
}

export function SubjectCreation({ tenant, recordId, version, disabled }: { tenant: string; recordId: string; version: number; disabled?: boolean }) {
  const field = useId();
  const select = useRef<HTMLSelectElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; requestId: string; draftId: string } | null>(null);
  const [options, setOptions] = useState<SubjectCreationOptions | null>(null);
  const [subject, setSubject] = useState("");
  const [focus, setFocus] = useState("");
  const [preview, setPreview] = useState<SubjectCreationEvidence[] | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [run, setRun] = useState<SubjectCreationRun | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);

  async function send<T>(label: string, onData: (data: T) => void, query = "", command?: object) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setPending(label);
    try {
      const response = await fetch(endpoint + query, {
        method: command ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Studio-Tenant": tenant },
        cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        body: command ? JSON.stringify(command) : undefined,
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.error ?? "Knowledge work is temporarily unavailable.");
      onData(data);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Knowledge work is temporarily unavailable.");
    } finally {
      if (!controller.signal.aborted) setPending("");
    }
  }

  const getOptions = () => send<SubjectCreationOptions>("Loading subjects…", data => {
    setOptions(data);
    if (document.activeElement === heading.current) requestAnimationFrame(() => select.current?.focus());
  }, version ? `?record=${recordId}` : "");

  function setOpen(open: boolean) {
    if (open) { void getOptions(); return; }
    request.current?.abort();
    setPending("");
    setError("");
    setOptions(null);
    setSubject("");
    setFocus("");
    setPreview(null);
    setReview(null);
    setRun(null);
  }

  function begin() {
    const key = JSON.stringify([subject, focus.trim(), recordId, version]);
    if (retry.current?.key !== key) retry.current = { key, requestId: crypto.randomUUID(), draftId: version ? recordId : crypto.randomUUID() };
    void send<{ reviewId: string }>("Sending request…", data => {
      retry.current = null;
      setReview(data.reviewId);
      setPreview(null);
    }, "", { action: "generate", subjectId: subject, focus, recordId: retry.current.draftId, version,
      requestId: retry.current.requestId, provider: "location_order", confirmRoute: true });
  }

  function openRun(id: string) {
    setReview(id);
    setRun(null);
    setPreview(null);
    void send<SubjectCreationRun>("Opening saved work…", setRun, `?review=${id}`);
  }

  const reset = () => {
    setRun(null);
    setReview(null);
    setPreview(null);
    void getOptions();
  };
  const draft = run && run.state !== "stale" ? run : null;
  const result = draft?.result;
  return <Dialog onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" variant="outline" className="min-h-9 text-xs" disabled={disabled}>Use a Knowledge subject</Button></DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] min-w-0 overflow-y-auto rounded-lg p-4 sm:p-6"
      onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}>
      <DialogHeader className="pr-6">
        <DialogTitle ref={heading} tabIndex={-1}>Create from Knowledge</DialogTitle>
        <DialogDescription>Research one subject. Review a video outline and brief with their saved evidence.</DialogDescription>
      </DialogHeader>

      {!review && options ? <>
        {options.subjects.length ? <form className="min-w-0 space-y-3"
          onSubmit={event => { event.preventDefault(); setPreview(null); void send<{ items: SubjectCreationEvidence[] }>("Searching…",
            data => setPreview(data.items), "", { action: "research", subjectId: subject, focus }); }}>
          <div className="space-y-1">
            <label htmlFor={`${field}-subject`} className="block text-sm font-medium">Knowledge subject</label>
            <select ref={select} id={`${field}-subject`} required value={subject} disabled={Boolean(pending)}
              className="min-h-10 w-full rounded-md border bg-background px-2"
              onChange={event => { setSubject(event.target.value); setPreview(null); setError(""); }}>
              <option value="">Choose a subject</option>
              {options.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${field}-focus`} className="block text-sm font-medium">Research phrase</label>
            <input id={`${field}-focus`} value={focus} maxLength={120} required disabled={Boolean(pending)}
              className="min-h-10 w-full rounded-md border bg-background px-2"
              onChange={event => { setFocus(event.target.value); setPreview(null); setError(""); }} />
          </div>
          <Button type="submit" variant="outline" disabled={!subject || !focus.trim() || Boolean(pending)}>Research subject</Button>
        </form> : <p>No Knowledge subjects are available.</p>}
        {preview?.length === 0 ? <p role="status">No verified evidence matches this phrase in the selected subject.</p> : null}
        {preview?.length ? <section className="min-w-0 space-y-3">
          <h3 className="font-semibold">Matched evidence</h3>
          <ul className="space-y-2">{preview.map(item => <Evidence key={item.evidenceId} item={item} />)}</ul>
          <p className="text-sm text-muted-foreground">Uses the Location AI order. A paid step uses the Location budget.</p>
          <Button type="button" onClick={begin} disabled={Boolean(pending)}>Generate outline and brief</Button>
        </section> : null}
        <details className="min-w-0 rounded border p-2 text-sm" open={options.recent.some(entry => entry.applied)}>
          <summary className="cursor-pointer font-medium">Saved Knowledge work</summary>
          {options.recent.length ? <ul className="mt-1 space-y-1">
            {options.recent.map(entry => <li key={entry.id}><Button type="button" variant="ghost" disabled={Boolean(pending)} onClick={() => openRun(entry.id)}>
              {entry.applied ? "Attached · " : ""}{new Date(entry.created_at).toLocaleString()}
            </Button></li>)}
          </ul> : <p className="mt-1">No saved work yet.</p>}
        </details>
      </> : null}

      {review ? <>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={reset} disabled={Boolean(pending)}>Back to research</Button>
          {!run || run.state === "pending" ? <Button type="button" variant="outline" disabled={Boolean(pending)} onClick={() => openRun(review)}>Check result</Button> : null}
        </div>
        {!run || run.state === "pending" ? <p role="status">Check the result when your AI connection finishes.</p> : null}
        {run?.state === "stale" ? <p role="status">The selected Knowledge changed or access ended. Research it again.</p> : null}
        {run?.state === "failed" ? <p role="status">Generation stopped. Start a fresh request to try again.</p> : null}
      </> : null}

      {draft && result ? <div className="min-w-0 space-y-4">
        <p className="break-words text-sm"><strong>Knowledge subject</strong> · {draft.subjectName}</p>
        <section className="space-y-2">
          <h3 className="font-semibold">Video outline</h3>
          <ol className="space-y-3">{subjectCreationSections.map(section => <li key={section} className="space-y-1">
            <h4 className="text-sm font-semibold">{stageLabel[section]}</h4>
            <p className="text-sm text-muted-foreground">Creative direction · {creative[result[section].direction]}</p>
            <ul className="space-y-2">{result[section].facts.map(index => <Evidence key={index} item={draft.items[index]} run={draft.id} />)}</ul>
          </li>)}</ol>
        </section>
        <section className="space-y-1 border-t pt-3">
          <h3 className="font-semibold">Video brief</h3>
          <p className="break-words text-sm"><strong>Research focus</strong> · {draft.focus}</p>
          <p className="text-sm"><strong>Filming direction</strong> · {creative[result.middle.direction]}</p>
          {result.gap !== "missing" && result.gap !== "conflict" ? <>
          <p className="text-sm"><strong>Supported facts</strong></p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {subjectCreationSections.flatMap(section => result[section].facts).map(index =>
              <li key={index} className="whitespace-pre-wrap break-words">{draft.items[index].text}</li>)}
          </ul></> : null}
          <p className="text-sm"><strong>Evidence check</strong> · {gapLabel[result.gap]}</p>
        </section>
        <div className="flex flex-wrap items-center gap-2">
          {draft.applied ? <p role="status">Attached to draft.</p> : <Button type="button" disabled={Boolean(pending)}
            onClick={() => void send<SubjectCreationRun>("Attaching…", setRun, "", { action: "apply", reviewId: draft.id })}>Attach to draft</Button>}
          {draft.recordId !== recordId ? <Link className="text-sm text-primary underline" href={`/studio/content/create?draft=${draft.recordId}`}>Open draft</Link> : null}
        </div>
      </div> : null}

      {pending ? <p role="status" className="text-sm text-muted-foreground">{pending}</p> : null}
      {error ? <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{error}</p>
        {!options && !review ? <Button type="button" variant="outline" onClick={getOptions}>Retry</Button> : null}
      </div> : null}
    </DialogContent>
  </Dialog>;
}
