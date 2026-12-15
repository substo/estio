"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { videoSectionLimit } from "@/lib/studio/knowledge-job-status";
import { BLOCKED_TEXT, type ImportResult } from "@/lib/studio/import-knowledge-policy";
import type { VideoDestinationConfirmation, VideoDestinationLink } from "@/lib/studio/video-destination-policy";
import { removeVideoDestination, saveVideoDestination } from "./video-destination-actions";
import { ImportResultLine } from "./import-knowledge-line";
import { VideoAllowanceButton } from "./video-allowance-button";
import { VideoDestinationPicker } from "./video-destination-picker";

export function AddVideoToKnowledge({ locationId, recordId }: { locationId: string; recordId: string }) {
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
          : `Saved ${result.data.path}. Studio will compare the evidence when it is ready.`);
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
          <DialogDescription>Choose where Studio can add findings from this video.</DialogDescription>
        </DialogHeader>
        <VideoDestinationPicker locationId={locationId} recordId={recordId} confirmLabel="Compare and save in" busy={busy}
          onConfirm={selection => void submit(selection)} autoFocus />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </DialogContent>
    </Dialog>
    {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}
  </div>;
}

export function VideoDestinationLinks({ locationId, recordId, links, results, canMutate }: {
  locationId: string; recordId: string; links: VideoDestinationLink[]; results: ImportResult[]; canMutate: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function remove(bindingId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await removeVideoDestination(locationId, recordId, bindingId);
      if (result.ok) router.refresh();
      else setError(result.error);
    } catch { setError("Could not stop learning. Try again."); }
    finally { setBusy(false); }
  }

  if (!links.length) return null;
  return <section className="space-y-2">
    <h3 className="font-medium">Knowledge destinations</h3>
    <ul className="space-y-2">{links.map(link => {
      const result = results.find(item => item.bindingId === link.id);
      const sectionLimit = link.status === "failed" ? videoSectionLimit(link.errorCode ?? null) : null;
      const status = link.stopped ? "Learning stopped." : !link.current ? "Destination unavailable. Learning is paused."
        : link.allowance ? "Run allowance exhausted. Completed sections are saved."
        : link.wait ? BLOCKED_TEXT[link.wait] ?? "Waiting for evidence or your paired Mac."
        : sectionLimit ?? (result ? null : link.status === "running" || link.status === "queued" ? "Comparison in progress."
        : link.status === "succeeded" ? "Comparison saved."
        : link.status ? "Comparison stopped. Check the job details or confirm the destination again."
        : "Waiting for saved evidence or your paired Mac.");
      return <li key={link.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm">
        <div className="min-w-0 space-y-1 break-words">
          {result ? <ImportResultLine recordId={recordId} result={result} paused={Boolean(link.allowance)} /> : link.current ? <Link className="font-medium text-primary underline" href={`/studio/knowledge/subjects/${link.subjectId}?topic=${link.topicId}`}>{link.path}</Link>
            : <p className="font-medium">{link.path}</p>}
          {status ? <p className="text-muted-foreground">{status}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canMutate && link.allowance?.version ? <VideoAllowanceButton locationId={locationId} recordId={recordId}
            bindingId={link.id} allowance={link.allowance} path={link.path} /> : null}
          {canMutate && link.canStop && !link.stopped ? <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="outline" type="button" size="sm">Stop learning</Button></AlertDialogTrigger>
            <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
              <AlertDialogHeader>
                <AlertDialogTitle>Stop learning in {link.path}?</AlertDialogTitle>
                <AlertDialogDescription>Studio keeps this video, past changes and citations. It stops future comparisons for this link.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction disabled={busy} onClick={() => void remove(link.id)}>Stop learning</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog> : null}
        </div>
      </li>;
    })}</ul>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </section>;
}
