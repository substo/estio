import Link from "next/link";
import { Loader2 } from "lucide-react";
import { BLOCKED_TEXT, importTranscriptionWait, RECOVERABLE_KNOWLEDGE_ERRORS, taughtSummary, type ImportKnowledge } from "@/lib/studio/import-knowledge-policy";
import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";

/** One line on a Library item: what its import taught Knowledge, or where the import is. */
export function ImportKnowledgeLine({ recordId, knowledge }: { recordId: string; knowledge: ImportKnowledge | null }) {
  if (!knowledge) return null;
  const link = "font-medium text-primary underline underline-offset-2";
  const taught = taughtSummary(knowledge);
  const subject = knowledge.subject ?? "this subject";
  const failed = [knowledge.transcript, knowledge.slides].find(run => run?.status === "cancelled"
    || run?.status === "failed" && !RECOVERABLE_KNOWLEDGE_ERRORS.has(run.errorCode ?? ""));
  let body: React.ReactNode;
  if (failed) body = <>The Knowledge agent did not finish.{failed.errorMessage ? ` ${failed.errorMessage}` : ""}</>;
  else if (taught?.kind === "nothing") body = <>Nothing new: already known in <Link href={subjectHref(knowledge.subjectId)} className={link}>{subject}</Link>.</>;
  else if (taught) {
    const parts = [taught.added ? `Added ${taught.added}` : null, taught.updated ? `Updated ${taught.updated}` : null].filter(Boolean).join(" · ");
    body = <>{parts ? <><Link href={subjectUpdatesHref(knowledge.subjectId, { sourceId: recordId, applied: true })} className={link}>{parts}</Link> in </> : "In "}<Link href={subjectHref(knowledge.subjectId)} className={link}>{subject}</Link>
      {taught.review ? <> · <Link href={subjectUpdatesHref(knowledge.subjectId, { sourceId: recordId })} className={link}>Review {taught.review}</Link></> : null}</>;
  } else if (knowledge.transcriptionWait) body = <>{importTranscriptionWait(knowledge.transcriptionWait)}</>;
  else if (["failed", "cancelled"].includes(knowledge.transcriptionStatus ?? "") && !knowledge.transcript) body = <>Transcription stopped. See the import steps above.</>;
  else if (knowledge.blocked) body = <>{BLOCKED_TEXT[knowledge.blocked === "mac" ? knowledge.waitingReason ?? "mac" : knowledge.blocked] ?? "Waiting to start."}</>;
  else if ([knowledge.transcript, knowledge.slides].some(run => run?.status === "failed" && run.errorCode && RECOVERABLE_KNOWLEDGE_ERRORS.has(run.errorCode))) {
    body = <>{BLOCKED_TEXT[knowledge.waitingReason ?? ""] ?? "Waiting for the next recovery check."}</>;
  }
  else body = <><Loader2 aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 motion-safe:animate-spin" />{knowledge.transcript ? `Learning into ${subject}…` : `Starts when the transcript is saved (${subject}).`}</>;
  return <p role="status" className="rounded-lg border bg-card px-3 py-2 text-sm"><span className="font-medium">Knowledge: </span>{body}</p>;
}
