"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExcerptPosition } from "@/lib/studio/knowledge-subject-sources-policy";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import type { VideoSynthesisBlock } from "@/lib/studio/video-synthesis";
import { findVideoDestinations } from "./video-destination-actions";
import { previewVideoConcept, rememberVideoConcept } from "./video-remember-actions";
import type { VideoRememberPreview, VideoRememberResult, VideoRememberSelection } from "./video-remember-actions";

export function VideoRememberDialog({ locationId, conceptTitle, concept }: {
  locationId: string; conceptTitle: string; concept: Omit<VideoRememberSelection, "destinationId">;
}) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="min-h-11"
        aria-label={`Remember in Knowledge: ${conceptTitle}`}>Remember in Knowledge</Button>
    </DialogTrigger>
    {open ? <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] min-w-0 overflow-y-auto p-4 [overflow-wrap:anywhere] sm:p-6">
      <RememberForm locationId={locationId} concept={concept} conceptTitle={conceptTitle} />
    </DialogContent> : null}
  </Dialog>;
}

export function RememberForm({ locationId, concept, conceptTitle, onBack }: {
  locationId: string; concept: Omit<VideoRememberSelection, "destinationId">; conceptTitle?: string; onBack?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<{ query: string; result: Awaited<ReturnType<typeof findVideoDestinations>> }>();
  const [preview, setPreview] = useState<{ input: VideoRememberSelection; data: VideoRememberPreview; requestId: string }>();
  const [saved, setSaved] = useState<VideoRememberResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const posting = useRef(false);

  const term = query.trim();
  const results = search?.query === term ? search.result : undefined;
  const searching = !preview && !saved;

  useEffect(() => {
    if (!searching) return;
    let active = true;
    const timer = setTimeout(async () => {
      const result = await findVideoDestinations(locationId, term, null).catch(() => ({
        ok: false as const, error: "Could not search destinations.", status: 503,
      }));
      if (active) setSearch({ query: term, result });
    }, term ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [locationId, searching, term]);

  async function choose(destinationId: string) {
    if (posting.current) return;
    posting.current = true;
    setBusy(true);
    setError("");
    const input = { ...concept, destinationId };
    try {
      const response = await previewVideoConcept(locationId, input);
      if (response.ok) setPreview({ input, data: response.data, requestId: crypto.randomUUID() });
      else setError(response.error);
    } catch {
      setError("Could not open the preview. Choose a destination to try again.");
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview || posting.current) return;
    posting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await rememberVideoConcept(locationId, preview.input, { token: preview.data.token, requestId: preview.requestId });
      if (response.ok) {
        setSaved(response.data);
      } else {
        setError(response.error);
        if (response.status < 500) setPreview(undefined);
      }
    } catch {
      setError("Could not confirm the result. Send the same request again to check it.");
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (saved) resultRef.current?.focus();
    else if (preview) heading.current?.focus();
    else inputRef.current?.focus();
  }, [preview, saved]);

  return <>
    <DialogHeader className="pr-6">
      <DialogTitle>Remember in Knowledge</DialogTitle>
      <DialogDescription>{saved ? "Check the decision for this concept."
        : preview ? "Check the complete concept and its destination before sending it to Review."
        : conceptTitle ? <>Where should “{conceptTitle}” go for Review? This leaves video links unchanged.</>
        : "Send one saved concept and its quotes for review."}</DialogDescription>
    </DialogHeader>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {saved ? <div className="space-y-3">
      <p role="status" tabIndex={-1} ref={resultRef}>{saved.state === "pending" ? "Ready for Review in"
        : saved.undone ? "This proposal was kept and undone in"
          : saved.state === "applied" ? "This concept was already kept in" : "This concept was already skipped in"} {saved.path}.</p>
      <Button asChild><Link href={subjectUpdatesHref(saved.subjectId, { updateId: saved.receiptId })}>
        {saved.state === "pending" ? "Open Review" : "Open saved decision"}
      </Link></Button>
    </div> : preview ? <>
      <ConceptPreview preview={preview.data} heading={heading} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setError(""); setPreview(undefined); }}>Change destination</Button>
        <Button type="button" aria-disabled={busy} onClick={() => void confirm()}>{busy ? "Sending…" : "Send to Review"}</Button>
      </div>
    </> : <div className="min-w-0 space-y-3">
      {onBack ? <Button type="button" disabled={busy} size="sm" variant="outline" onClick={onBack}>Change selection</Button> : null}
      <label className="block space-y-1 text-sm font-medium">
        <span>Search subjects and topics</span>
        <Input type="search" value={query} onChange={event => setQuery(event.target.value)} ref={inputRef}
          maxLength={160} placeholder="Search by name or path" />
      </label>
      <p role="status" className="text-sm text-muted-foreground">{busy ? "Preparing preview…"
        : !results ? "Searching…" : !results.ok ? "Destinations are unavailable. Change the search to try again."
          : !results.data.length ? "No matching paths." : results.data.length === 40 ? "Showing 40 paths. Refine the search to find more."
            : `${results.data.length} available paths`}</p>
      {results?.ok && results.data.length ? <ul aria-label="Available paths" className="max-h-44 min-w-0 space-y-1 overflow-y-auto rounded-md border p-1">
        {results.data.map(item => <li key={item.id}><Button type="button" variant="ghost" aria-disabled={busy}
          className="h-auto min-h-11 w-full justify-start whitespace-normal text-left [overflow-wrap:anywhere]"
          onClick={() => void choose(item.id)}>{item.path}</Button></li>)}
      </ul> : null}
    </div>}
  </>;
}

function ConceptPreview({ preview, heading }: { preview: VideoRememberPreview; heading: RefObject<HTMLHeadingElement | null> }) {
  const indexes = new Map(preview.evidence.map(({ ref }, index) => [ref, index + 1]));
  const references = (block: VideoSynthesisBlock) => <span className="text-xs text-muted-foreground">
    {" "}Evidence {block.refs.map(ref => indexes.get(ref)).join(", ")}
  </span>;
  return <div className="space-y-3 text-sm">
    <p><strong>Destination</strong> {preview.path}</p>
    <p><strong>Scope</strong> {preview.concept.steps.length ? "One complete workflow" : "One concept"}. Video links stay unchanged.</p>
    <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{preview.concept.title}</h3>
    <p className="whitespace-pre-wrap">{preview.concept.text}{references(preview.concept)}</p>
    {preview.concept.steps.length ? <ol aria-label="Method steps" className="list-decimal space-y-2 pl-5">
      {preview.concept.steps.map((step, index) => <li key={index}><strong>{step.title}</strong>{" "}
        <span className="whitespace-pre-wrap">{step.text}</span>{references(step)}</li>)}
    </ol> : null}
    {preview.concept.details.length ? <h4 className="font-semibold">Details and conditions</h4> : null}
    {preview.concept.details.map((detail, index) => <div key={index}>
      <h5 className="font-medium">{detail.title}</h5>
      <p className="whitespace-pre-wrap">{detail.text}{references(detail)}</p>
    </div>)}
    <details className="rounded-md border px-3">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">Saved evidence ({preview.evidence.length})</summary>
      <ol aria-label="Source quotes" className="list-decimal space-y-3 pb-3 pl-5">
        {preview.evidence.map(({ ref, title, citation }) => <li key={ref}>
          <blockquote className="whitespace-pre-wrap border-l pl-2">{citation.quote}</blockquote>
          <p className="mt-1 text-xs text-muted-foreground">
            {title} · {citation.type === "ocr" ? "On-screen text" : citation.type === "text" ? "Saved video description" : "Spoken words"}
            {citation.start_sec == null ? "" : ` · ${describeExcerptPosition(citation)}`}
          </p>
        </li>)}
      </ol>
    </details>
    <p className="text-muted-foreground">An owner or admin can keep or skip this proposal in Review.</p>
  </div>;
}
