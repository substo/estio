"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { BIN_RETENTION_DAYS } from "@/lib/studio/bin-retention";
import { applySubjectBin, previewSubjectBin } from "./subject-bin-actions";
import type { SubjectBinAction, SubjectBinBlocker, SubjectBinPreview } from "./subject-bin-policy";

const blockerText: Record<SubjectBinBlocker, string> = {
  publication: "Withdraw the subject’s website publication first.",
  grant: "Revoke active coding reader grants or wait for them to expire.",
  collection: "Wait for the current source check to finish.",
  history: "This subject has saved Statements or topic history that Studio cannot safely remove.",
  material: "This subject has saved learning material, such as a paste, review change, evidence or conversation.",
  jobs: "Wait for running jobs to finish. Ask your Studio administrator to review any remaining job or billing records.",
  files: "Ask your Studio administrator to verify pending or unrecognized file registrations.",
  external: "An independent item still refers to this subject. Remove the reference there, or ask your Studio administrator to review it.",
  dependencies: "Studio found other dependent Knowledge records that require preservation.",
};

const countLabels = [
  ["topics", "Topics"], ["statements", "Statements"], ["revisions", "Statement revisions"], ["citations", "Citations"],
  ["pastes", "Your saved pastes"], ["changes", "Review changes"], ["chats", "Your saved conversations"], ["jobs", "Learning jobs"],
  ["watches", "Learning watches"], ["legacyFindings", "Legacy findings"], ["legacyOutlines", "Saved outlines"],
  ["files", "Subject-owned files"], ["sharedFiles", "Shared files kept"], ["sources", "Source registrations"], ["settings", "Saved settings"],
] as const;

export function SubjectRemoval({ locationId, subjectId, name, card, inBin }: {
  locationId: string; subjectId: string; name: string; card?: boolean; inBin?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<SubjectBinAction>(inBin ? "bin_forever" : "bin");
  const [preview, setPreview] = useState<SubjectBinPreview>();
  const [error, setError] = useState("");
  const [purgePending, setPurgePending] = useState(false);
  const [pending, start] = useTransition();
  const [loading, startPreview] = useTransition();
  const request = useRef(0);
  const completed = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const forever = phase !== "bin";

  function load(action: SubjectBinAction) {
    setPhase(action);
    setPreview(undefined);
    setError("");
    setPurgePending(false);
    const current = ++request.current;
    startPreview(async () => {
      const result = await previewSubjectBin(locationId, subjectId, action);
      if (current !== request.current) return;
      setPreview(result.preview);
      setError(result.error ?? "");
    });
  }

  function confirm() {
    if (!preview || preview.blockers.length) return;
    start(async () => {
      const result = await applySubjectBin(locationId, subjectId, phase, preview.stamp);
      if (!result.ok) {
        setPreview(result.preview);
        setError(result.error ?? "");
        setPurgePending(result.purgePending ?? false);
        return;
      }
      completed.current = true;
      setOpen(false);
      if (inBin) router.refresh();
      else router.replace(`/studio/knowledge?removed=${forever ? "forever" : "bin"}`);
    });
  }

  return <AlertDialog open={open} onOpenChange={next => {
    if (pending) return;
    setOpen(next);
    if (next) {
      completed.current = false;
      load(inBin ? "bin_forever" : "bin");
    } else request.current++;
  }}>
    <AlertDialogTrigger asChild>
      <Button type="button" variant="outline" aria-label={`${inBin ? "Delete forever" : "Remove subject"}: ${name}`}
        className={card ? "kf-card-remove size-11 rounded-full p-0" : "min-h-11"}>
        {card ? <Trash2 className="size-4" aria-hidden="true" /> : inBin ? "Delete forever" : "Remove subject"}
      </Button>
    </AlertDialogTrigger>
    <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg"
      onCloseAutoFocus={event => {
        if (!completed.current) return;
        const heading = document.getElementById(inBin ? "studio-bin-title" : "knowledge-home-title");
        if (heading) {
          event.preventDefault();
          heading.focus();
        }
      }}>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-words">{forever ? "Delete subject forever?" : "Remove subject?"}</AlertDialogTitle>
        <AlertDialogDescription className="break-words">
          {preview?.name ?? name}. {forever
            ? "Studio will remove its saved subject data and files it owns. Backups may still contain copies."
            : `The subject leaves Knowledge and stops learning. You can restore it from the Studio Bin for ${BIN_RETENTION_DAYS} days.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {loading && !preview && <p role="status" className="text-sm">Checking removal impact…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {preview && <div className="space-y-3 text-sm">
        {preview.blockers.length > 0 && <div>
          <p className="font-medium">Studio cannot remove this subject yet.</p>
          <ul className="list-disc space-y-1 pl-5">{preview.blockers.map(blocker => <li key={blocker}>{blockerText[blocker]}</li>)}</ul>
        </div>}
        <p className="font-medium">{preview.blockers.length ? "Subject records checked" : "Included with the subject"}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
          {countLabels.filter(([key]) => preview.counts[key] > 0 || key === "topics").map(([key, title]) =>
            <div className="flex items-start justify-between gap-2" key={key}><dt>{title}</dt><dd>{preview.counts[key]}</dd></div>)}
        </dl>
        {preview.cancelledPreviews > 0 && <p>Studio will cancel the pending website publication preview.</p>}
        {preview.preservedLibrary > 0 && <p>Studio keeps {preview.preservedLibrary} linked Library {preview.preservedLibrary === 1 ? "item" : "items"}.</p>}
        <p className="text-muted-foreground">Studio keeps independent Library originals, shared files and billing records.</p>
        {!forever && <p className="text-muted-foreground">Queued jobs stop. After restore, you can start learning and re-enable discovery and watches.</p>}
      </div>}
      <AlertDialogFooter className="flex-wrap gap-2 sm:space-x-0">
        <AlertDialogCancel className="min-h-11" ref={cancel} disabled={pending}>Cancel</AlertDialogCancel>
        {purgePending && !inBin && <Button asChild><Link href="/studio/bin">Open Studio Bin</Link></Button>}
        {error && !preview && (!purgePending || inBin) && <Button className="min-h-11" onClick={() => load(phase)} disabled={loading || pending}>Refresh preview</Button>}
        {preview && !preview.blockers.length && !loading && <>
          {!forever && <Button type="button" className="min-h-11" variant="outline" disabled={pending} onClick={() => {
            load("forever");
            cancel.current?.focus();
          }}>Delete forever…</Button>}
          <Button type="button" className="min-h-11" variant={forever ? "destructive" : "default"} disabled={pending} onClick={confirm}>
            {pending ? "Removing…" : forever ? "Delete forever" : "Move to Bin"}
          </Button>
        </>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
