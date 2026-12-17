"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { videoSectionLimit } from "@/lib/studio/knowledge-job-status";
import { BLOCKED_TEXT, type ImportResult } from "@/lib/studio/import-knowledge-policy";
import type { VideoDestinationConfirmation, VideoDestinationLink } from "@/lib/studio/video-destination-policy";
import { removeVideoDestination, saveVideoDestination } from "./video-destination-actions";
import { ImportResultLine } from "./import-knowledge-line";
import { VideoAllowanceButton } from "./video-allowance-button";
import { RememberForm } from "./video-remember-dialog";
import { VideoDestinationPicker } from "./video-destination-picker";
import { jobAction } from "../(tenant)/jobs/actions";

export type VideoKnowledgeSelection = {
  outlineId: string;
  synthesisId: string;
  concepts: { title: string; steps: number }[];
};

/** Both the source and Ask AI use the same explicit scope and destination confirmation. */
export function AddVideoToKnowledge({ locationId, recordId, selection }: {
  locationId: string; recordId: string; selection?: VideoKnowledgeSelection;
}) {
  const [scope, setScope] = useState<"choose" | "video" | number>("choose");
  const concept = typeof scope === "number" ? selection?.concepts[scope] : undefined;
  function back() { setError(""); setScope("choose"); }
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function submit(selection: VideoDestinationConfirmation) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await saveVideoDestination(locationId, recordId, selection);
      if (result.ok) {
        setNotice(result.data.state === "started" ? `Knowledge comparison requested for ${result.data.path}.`
          : `Saved ${result.data.path}. Studio will compare the video with this subject when the text is ready.`);
        setOpen(false);
        router.refresh();
      } else setError(result.error);
    } catch { setError("Could not save this destination. Retry to check the same request."); }
    finally { setBusy(false); }
  }
  return <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
    <Dialog open={open} onOpenChange={next => { if (!busy) { if (next) back(); setOpen(next); } }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline" className="min-h-11">Save to Knowledge</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] min-w-0 overflow-y-auto rounded-lg p-4 [overflow-wrap:anywhere] sm:p-6">
        {selection && concept && typeof scope === "number"
        ? <RememberForm locationId={locationId} conceptTitle={concept.title} onBack={back}
            concept={{ sourceId: recordId, outlineId: selection.outlineId, synthesisId: selection.synthesisId, index: scope }} />
        : scope === "video" ? <>
          <DialogHeader className="pr-5 text-left">
            <DialogTitle>Compare the whole video</DialogTitle>
            <DialogDescription>Choose where to link this video. Studio compares its full saved transcript and slide text with that subject or topic.</DialogDescription>
          </DialogHeader>
          <Button type="button" size="sm" variant="outline" className="w-fit" disabled={busy} onClick={back}>Change selection</Button>
          <VideoDestinationPicker locationId={locationId} recordId={recordId} confirmLabel="Compare and save in" busy={busy}
            onConfirm={selection => void submit(selection)} autoFocus />
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </> : <>
          <DialogHeader className="pr-5 text-left">
            <DialogTitle>What should Knowledge keep?</DialogTitle>
            <DialogDescription>Choose what to share. You can check the destination before you confirm.</DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-2">
            <p className="font-medium">One concept or method</p>
            {selection?.concepts.length ? <>
              <p className="text-sm text-muted-foreground">Send the complete idea, its steps and source quotes to Review. This leaves video links unchanged.</p>
              {selection.concepts.map(({ title, steps }, index) => <button key={index} type="button" autoFocus={index === 0} onClick={() => setScope(index)}
                className="block min-h-11 w-full rounded-lg border p-3 text-left text-sm font-medium hover:bg-muted">
                {title}{steps > 0 ? <span className="block text-xs font-normal text-muted-foreground">{steps} {steps === 1 ? "step" : "steps"}</span> : null}
              </button>)}
            </> : <p className="text-sm text-muted-foreground">No current concepts yet. Find and organize key points in the Knowledge tab to choose one.</p>}
          </div>
          <button type="button" autoFocus={!selection?.concepts.length} className="rounded-lg border p-3 text-left text-sm hover:bg-muted" onClick={() => setScope("video")}>
            <span className="block font-medium">Whole video</span>
            <span className="text-muted-foreground">Link the video and compare all saved transcript and slide text. The subject’s review rules apply.</span>
          </button>
        </>}
      </DialogContent>
    </Dialog>
    {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}
  </div>;
}

// Re-linking can reuse a binding ID. Only hide the confirmation that was revoked.
const linkKey = (link: VideoDestinationLink) => `${link.id}:${link.confirmationId}`;

export function VideoDestinationLinks({ locationId, recordId, links, results, canMutate }: {
  locationId: string; recordId: string; links: VideoDestinationLink[]; results: ImportResult[]; canMutate: boolean;
}) {
  const router = useRouter();
  const headingId = `video-knowledge-destinations-${recordId}`;
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<VideoDestinationLink>();
  const [unlinked, setUnlinked] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    setUnlinked(previous => previous.filter(id => links.some(link => linkKey(link) === id)));
  }, [links]);

  function unlink(link: VideoDestinationLink) {
    setError("");
    start(async () => {
      try {
        const result = await removeVideoDestination(locationId, recordId, link.id, link.confirmationId);
        if (!result.ok) {
          setError(result.error);
          router.refresh();
          return;
        }
        setUnlinked(previous => [...previous, linkKey(link)]);
        setSelected(undefined);
        setNotice("Knowledge destination unlinked.");
        router.refresh();
      } catch {
        setError("Could not unlink this destination. Try again.");
      }
    });
  }

  const remaining = links.filter(link => !unlinked.includes(linkKey(link)));
  const history = results.filter(result => !remaining.some(link => link.id === result.bindingId)
    && (result.completed || result.taught.added || result.taught.updated || result.taught.confirmed
      || result.taught.linked || result.taught.review || result.progress?.some(part => part.done > 0)));
  return <section className="space-y-2" aria-labelledby={headingId}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1 basis-52">
        <h3 ref={heading} id={headingId} tabIndex={-1} className="font-medium">Knowledge destinations</h3>
        <p className="text-sm text-muted-foreground">Compare saved transcript and slide text with shared Knowledge in a subject you choose.</p>
      </div>
    </div>
    <p className="text-sm text-muted-foreground empty:hidden" role="status">{notice}</p>
    {remaining.length === 0 ? <p className="text-sm text-muted-foreground">No Knowledge destinations linked.</p> :
      <ul className="space-y-2">{remaining.map(link => {
        const result = results.find(item => item.bindingId === link.id);
        const sectionLimit = link.status === "failed" ? videoSectionLimit(link.errorCode ?? null) : null;
        const stopped = ["failed", "cancelled", "dead"].includes(link.status ?? "");
        const status = !link.current ? "Destination unavailable."
          : link.allowance ? "Run allowance exhausted. Completed sections are saved."
          : stopped ? sectionLimit ?? (link.retryJobId ? "Comparison stopped. You can retry it." : "Comparison stopped.")
          : link.wait ? BLOCKED_TEXT[link.wait] ?? "Waiting for the video text or your Mac."
          : link.status === "running" || link.status === "queued" ? "Comparison in progress."
          : result ? null
          : link.status === "succeeded" ? "Comparison saved."
          : "Waiting for the video text or your Mac.";
        return <li key={link.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
          <div className="min-w-0 space-y-1">
            {result ? <ImportResultLine recordId={recordId} result={result} showStatus={false} />
              : link.current ? <Link className="font-medium text-primary underline" href={`/studio/knowledge/subjects/${link.subjectId}?topic=${link.topicId}`}>{link.path}</Link>
              : <p className="font-medium">{link.path}</p>}
            {status && <p className="text-muted-foreground">{status}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canMutate && link.allowance?.version && <VideoAllowanceButton locationId={locationId} recordId={recordId}
              bindingId={link.id} allowance={link.allowance} path={link.path} />}
            {canMutate && !link.allowance && link.retryJobId && <RetryComparison key={link.retryJobId} locationId={locationId} jobId={link.retryJobId} />}
            {canMutate && link.canUnlink && <Button variant="outline" type="button" size="sm" className="min-h-11"
              aria-label={`Unlink ${link.path}`} onClick={event => {
                trigger.current = event.currentTarget;
                setError("");
                setSelected(link);
              }}>Unlink</Button>}
          </div>
        </li>;
      })}</ul>}
    {history.length > 0 && <details className="space-y-2 text-sm">
      <summary className="cursor-pointer font-medium">Earlier Knowledge results</summary>
      {history.map(result => <ImportResultLine key={result.bindingId ?? result.subjectId} recordId={recordId} result={result} showStatus={false} />)}
    </details>}
    <AlertDialog open={Boolean(selected)} onOpenChange={open => { if (!open && !busy) setSelected(undefined); }}>
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg [overflow-wrap:anywhere]"
        onCloseAutoFocus={event => {
          event.preventDefault();
          (trigger.current?.isConnected ? trigger.current : heading.current)?.focus();
        }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Unlink from Knowledge?</AlertDialogTitle>
          <AlertDialogDescription>
            This stops learning in {selected?.path}. Your Library item, accepted Knowledge and citations stay.
            To link again, choose Whole video in Save to Knowledge.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11" disabled={busy}>Cancel</AlertDialogCancel>
          <Button type="button" className="min-h-11" variant="destructive" disabled={busy || !selected}
            onClick={() => { if (selected) unlink(selected); }}>{busy ? "Unlinking…" : "Unlink"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}

function RetryComparison({ locationId, jobId }: { locationId: string; jobId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return <div className="space-y-1">
    {saved ? <p role="status">Comparison queued again.</p> : <Button type="button" variant="outline" size="sm" className="min-h-11"
      disabled={pending} onClick={() => start(async () => {
        setError("");
        try {
          const result = await jobAction(locationId, jobId, "retry", {});
          if (result.saved) {
            setSaved(true);
            router.refresh();
          } else setError(result.error ?? "Could not retry the comparison.");
        } catch { setError("Could not retry the comparison."); }
      })}>{pending ? "Queuing…" : "Retry comparison"}</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}
