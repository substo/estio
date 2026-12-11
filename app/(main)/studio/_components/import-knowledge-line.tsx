import Link from "next/link";
import { Loader2 } from "lucide-react";
import { AutoRefresh } from "./auto-refresh";
import { BLOCKED_TEXT, importKnowledgeActive, taughtSummary, type ImportKnowledge } from "@/lib/studio/import-knowledge-policy";
import { subjectHref, updatesHref } from "@/lib/studio/knowledge-screens-presenter";

/** One line on a Library item: what its import taught Knowledge, or where the import is. */
export function ImportKnowledgeLine({ recordId, knowledge }: { recordId: string; knowledge: ImportKnowledge | null }) {
  if (!knowledge) return null;
  const link = "font-medium text-primary underline underline-offset-2";
  const taught = taughtSummary(knowledge);
  const subject = knowledge.subject ?? "this subject";
  let body: React.ReactNode;
  if (taught?.kind === "nothing") body = <>Nothing new: already known in <Link href={subjectHref(knowledge.subjectId)} className={link}>{subject}</Link>.</>;
  else if (taught) {
    const parts = [taught.added ? `Added ${taught.added}` : null, taught.updated ? `Updated ${taught.updated}` : null].filter(Boolean).join(" · ");
    body = <>{parts ? <><Link href={updatesHref(knowledge.subjectId, true, 0, recordId)} className={link}>{parts}</Link> in </> : "In "}<Link href={subjectHref(knowledge.subjectId)} className={link}>{subject}</Link>
      {taught.review ? <> · <Link href={updatesHref(knowledge.subjectId, false, 0, recordId)} className={link}>Review {taught.review}</Link></> : null}</>;
  } else if (knowledge.blocked) body = <>{BLOCKED_TEXT[knowledge.blocked] ?? "Waiting to start."}</>;
  else if (knowledge.transcript?.status === "failed" || knowledge.slides?.status === "failed") body = <>The Knowledge agent did not finish. See the import steps above.</>;
  else body = <><Loader2 aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 motion-safe:animate-spin" />{knowledge.transcript ? `Learning into ${subject}…` : `Starts when the transcript is saved (${subject}).`}</>;
  return <p role="status" className="rounded-lg border bg-card px-3 py-2 text-sm"><span className="font-medium">Knowledge: </span>{body}
    <AutoRefresh active={importKnowledgeActive(knowledge)} /></p>;
}
