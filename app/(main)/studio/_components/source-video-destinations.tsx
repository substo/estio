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
import { VideoDestinationPicker } from "./video-destination-picker";
import { jobAction } from "../(tenant)/jobs/actions";

export function AddVideoToKnowledge({ locationId, recordId, onConfirmed }: {
  locationId: string; recordId: string; onConfirmed?: (bindingId: string) => void;
}) {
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
        onConfirmed?.(result.data.bindingId);
        setNotice(result.data.state === "started" ? `Knowledge comparison requested for ${result.data.path}.`
          : `Saved ${result.data.path}. Studio will compare the video with this subject when the text is ready.`);
        setOpen(false);
        router.refresh();
      } else setError(result.error);
    } catch { setError("Could not save this destination. Retry to check the same request."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2">
    <Dialog open={open} onOpenChange={next => { if (!busy) { setOpen(next); setError(""); } }}>
      <DialogTrigger asChild><Button type="button" size="sm" className="min-h-11">Add to Knowledge</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
        <DialogHeader className="pr-5 text-left">
          <DialogTitle>Add to Knowledge</DialogTitle>
          <DialogDescription>Choose a subject or topic. Studio compares the video’s full saved transcript and slide text with shared Knowledge.</DialogDescription>
        </DialogHeader>
        <VideoDestinationPicker locationId={locationId} recordId={recordId} confirmLabel="Compare and save in" busy={busy}
          onConfirm={selection => void submit(selection)} autoFocus />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </DialogContent>
    </Dialog>
    {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}
  </div>;
}

export function VideoDestinationLinks({ locationId, recordId, links, results, canMutate, canAdd }: {
  locationId: string; recordId: string; links: VideoDestinationLink[]; results: ImportResult[]; canMutate: boolean; canAdd?: boolean;
}) {
  const router = useRouter();
  const headingId = "video-knowledge-destinations";
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<VideoDestinationLink>();
  const [unlinked, setUnlinked] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    setUnlinked(previous => previous.filter(id => links.some(link => link.id === id)));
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
        setUnlinked(previous => [...previous, link.id]);
        setSelected(undefined);
        setNotice("Knowledge destination unlinked.");
        router.refresh();
      } catch {
        setError("Could not unlink this destination. Try again.");
      }
    });
  }

  const remaining = links.filter(link => !unlinked.includes(link.id));
  const history = results.filter(result => !remaining.some(link => link.id === result.bindingId)
    && (result.completed || result.taught.added || result.taught.updated || result.taught.confirmed
      || result.taught.linked || result.taught.review || result.progress?.some(part => part.done > 0)));
  return <section className="space-y-2" aria-labelledby={headingId}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1 basis-52">
        <h3 ref={heading} id={headingId} tabIndex={-1} className="font-medium">Knowledge destinations</h3>
        <p className="text-sm text-muted-foreground">Compare saved transcript and slide text with shared Knowledge in a subject you choose.</p>
      </div>
      {canAdd && <AddVideoToKnowledge locationId={locationId} recordId={recordId}
        onConfirmed={id => {
          setNotice("");
          setUnlinked(previous => previous.filter(unlinkedId => unlinkedId !== id));
        }} />}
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
            To link again, choose a destination in Add to Knowledge.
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
