"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bookmark, ClipboardPaste, FolderGit2, Globe, MessagesSquare, Rss, Youtube, Library } from "lucide-react";
import { Button } from "@/components/ui/button";
import { excerptCountLabel, isPollableSource, SUBJECT_SOURCE_LABELS, type SubjectSource, type SubjectSourceKind } from "@/lib/studio/knowledge-subject-sources-policy";
import { KnowledgeDependencyDialog } from "../../dependency-dialog";

const icons: Record<SubjectSourceKind, typeof Globe> = {
  local_project: FolderGit2, coding_threads: MessagesSquare, github: FolderGit2, youtube_channel: Youtube, website: Globe, rss: Rss,
  pasted_notes: ClipboardPaste, library_item: Bookmark, library_collection: Library,
};
const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const time = (value: string) => <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;

/**
 * Sources without a watch: pasted notes and Library references. Watch-backed sources are listed with their controls above.
 * Pasted notes are never polled, so they show what was saved rather than a schedule.
 */
export function SubjectSourcesList({ sources, controls }: { sources: SubjectSource[]; controls?: { locationId: string; subjectId: string } }) {
  const unwatched = sources.filter(source => !isPollableSource(source));
  if (!unwatched.length) return null;
  return <ul aria-label="Pasted and imported sources" className="space-y-2">{unwatched.map(source => {
    const Icon = icons[source.kind];
    return <li key={source.id} className="min-w-0 space-y-1 rounded-lg border bg-card p-4">
      <p className="flex items-start gap-2 text-sm font-medium">
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        {source.libraryRecordId
          ? <Link href={`/studio/library/${source.libraryRecordId}`} className="min-w-0 text-primary [overflow-wrap:anywhere] hover:underline">{source.name}</Link>
          : <span className="min-w-0 [overflow-wrap:anywhere]">{source.name}</span>}
      </p>
      <p className="text-sm text-muted-foreground">{SUBJECT_SOURCE_LABELS[source.kind]}
        {source.detached ? " · Unlinked" : !source.enabled ? " · Paused" : null}
        {source.excerptCount > 0 && <> · {excerptCountLabel(source.excerptCount)}</>}
        {source.kind === "pasted_notes" && source.lastExcerptAt && <> · Last paste {time(source.lastExcerptAt)}</>}
        {source.kind !== "pasted_notes" && source.lastReadAt && <> · Last read {time(source.lastReadAt)}</>}
      </p>
      {controls && source.kind === "library_item" && source.libraryRecordId && <LibraryLinkRemoval {...controls} source={source} />}
    </li>;
  })}</ul>;
}

function LibraryLinkRemoval({ locationId, subjectId, source }: { locationId: string; subjectId: string; source: SubjectSource }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const label = source.detached ? "Relink" : "Unlink";
  return <div className="flex flex-wrap items-center gap-2">
    <KnowledgeDependencyDialog kind="library" locationId={locationId} subjectId={subjectId} id={source.id} name={source.name}
      relink={source.detached} open={open} onOpen={setOpen}
      trigger={<Button type="button" className="min-h-11" variant="outline" aria-label={`${label} ${source.name}`}>{label}</Button>}
      onSaved={() => {
        setNotice(source.detached ? "Library item relinked." : "Library item unlinked.");
        setOpen(false);
        router.refresh();
      }} />
    {notice && <span className="text-sm" role="status">{notice}</span>}
  </div>;
}
