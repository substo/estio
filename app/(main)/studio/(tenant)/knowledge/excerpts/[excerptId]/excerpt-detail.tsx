import Link from "next/link";
import { describeExcerptPosition, SUBJECT_SOURCE_LABELS, type ExcerptView } from "@/lib/studio/knowledge-subject-sources-policy";
import { safeStudioSourceUrl } from "@/lib/studio/library-policy";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** A Knowledge excerpt: the saved evidence a citation points at, with its source name and position. */
export function ExcerptDetail({ excerpt }: { excerpt: ExcerptView }) {
  const position = describeExcerptPosition(excerpt.position);
  const url = safeStudioSourceUrl(excerpt.url);
  return <article aria-label="Cited excerpt" className="space-y-3">
    <header className="space-y-1">
      <p className="text-sm text-muted-foreground">{SUBJECT_SOURCE_LABELS[excerpt.sourceKind]}
        {excerpt.sourceRemoved && <><span aria-hidden> · </span><span role="status" className="studio-chip">Source removed</span></>}</p>
      <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">{excerpt.sourceName}</h1>
      <p className="text-sm text-muted-foreground">{position && <>{position}<span aria-hidden> · </span></>}
        Saved <time dateTime={excerpt.createdAt}>{dateFormat.format(new Date(excerpt.createdAt))}</time></p>
    </header>
    <blockquote className="whitespace-pre-wrap break-words rounded-lg border-l-2 bg-card p-4 leading-relaxed">{excerpt.content}</blockquote>
    <div className="flex flex-wrap gap-4 text-sm">
      {excerpt.libraryRecordId && <Link className="text-primary hover:underline" href={`/studio/library/${excerpt.libraryRecordId}`}>Open in Library</Link>}
      {url && <a className="text-primary hover:underline" href={url} target="_blank" rel="noopener noreferrer">Open original</a>}
    </div>
  </article>;
}
