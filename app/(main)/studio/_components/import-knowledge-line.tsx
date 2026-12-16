import Link from "next/link";
import { Loader2 } from "lucide-react";
import {
  acceptedImportText, BLOCKED_TEXT, importDecisionText, importTranscriptionWait, RECOVERABLE_KNOWLEDGE_ERRORS,
  type ImportKnowledge, type ImportResult,
} from "@/lib/studio/import-knowledge-policy";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";

const link = "font-medium text-primary underline underline-offset-2";

export function ImportResultLine({ recordId, result, showStatus = true }: { recordId: string; result: ImportResult; showStatus?: boolean }) {
  const { taught, subjectId, bindingId, jobIds } = result;
  const finalSections = result.progress?.length && result.completed && !result.active && !result.failed;
  const accepted = finalSections && (taught.added || taught.updated)
    ? [`Added ${taught.added}`, `Updated ${taught.updated}`, acceptedImportText({ confirmed: taught.confirmed, linked: taught.linked })]
      .filter(Boolean).join(" · ")
    : acceptedImportText(taught);
  const scope = { sourceId: recordId, bindingId: bindingId ?? undefined, jobIds };
  const notes = importDecisionText({ ...taught, skips: [] });
  return <div className="min-w-0 space-y-1 break-words rounded-lg border bg-card px-3 py-2 text-sm">
    <p role="status"><span className="font-medium">Knowledge · </span>
      <Link href={result.destinationId ? `${subjectHref(subjectId)}?topic=${result.destinationId}` : subjectHref(subjectId)} className={link}>{result.subject ?? "Subject"}</Link>
      {bindingId && !result.destinationId && <> · <span className="text-muted-foreground">Channel watch</span></>}
      {accepted && <> · <Link href={subjectUpdatesHref(subjectId, { ...scope, applied: true })} className={link}>{accepted}</Link></>}
      {taught.review > 0 && <> · <Link href={subjectUpdatesHref(subjectId, scope)} className={link}>Review {taught.review}</Link></>}
      {result.completed && !result.active && !result.failed && !accepted && !taught.review && " · No accepted changes"}
      {notes && <> · {notes}</>}
      {showStatus && result.active && !result.progress?.length && " · Learning in progress"}
      {showStatus && result.failed && bindingId && " · Learning stopped"}
      {result.progress?.map(({ part, done, total }) => <span key={part}>
        {" · "}{part === "body" ? "Transcript" : "Slides"} {done} of {total} sections saved
      </span>)}
    </p>
    {!!taught.skips?.length && <details>
      <summary className="w-fit cursor-pointer py-1 font-medium">Skipped source material</summary>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{taught.skips.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </details>}
  </div>;
}

/** The direct import status, including a failed or blocked part alongside any completed results. */
export function ImportKnowledgeLine({ knowledge, hasResult, retry }: { knowledge: ImportKnowledge | null; hasResult: boolean; retry?: React.ReactNode }) {
  if (!knowledge) return null;
  const subject = knowledge.subject ?? "this subject";
  const failed = [knowledge.transcript, knowledge.slides].find(run => run?.status === "cancelled" || run?.status === "dead"
    || run?.status === "failed" && !RECOVERABLE_KNOWLEDGE_ERRORS.has(run.errorCode ?? ""));
  let body: React.ReactNode;
  if (failed) body = <>The Knowledge agent did not finish.{failed.errorMessage ? ` ${failed.errorMessage}` : ""}</>;
  else if (knowledge.transcriptionWait) body = <>{importTranscriptionWait(knowledge.transcriptionWait)}</>;
  else if (["failed", "cancelled"].includes(knowledge.transcriptionStatus ?? "") && !knowledge.transcript) body = <>Transcription stopped. See the import steps above.</>;
  else if (knowledge.blocked) body = <>{BLOCKED_TEXT[knowledge.blocked === "mac" ? knowledge.waitingReason ?? "mac" : knowledge.blocked] ?? "Waiting to start."}</>;
  else if ([knowledge.transcript, knowledge.slides].some(run => run?.status === "failed" && run.errorCode && RECOVERABLE_KNOWLEDGE_ERRORS.has(run.errorCode))) {
    body = <>{BLOCKED_TEXT[knowledge.waitingReason ?? ""] ?? "Waiting for the next recovery check."}</>;
  }
  else if (hasResult || knowledge.finished) return null;
  else body = <><Loader2 aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 motion-safe:animate-spin" />{knowledge.transcript ? `Learning into ${subject}…` : `Starts when the transcript is saved (${subject}).`}</>;
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
    <p role="status"><span className="font-medium">Knowledge </span>{body}</p>
    {failed ? retry : null}
  </div>;
}
