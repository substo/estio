import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listBin } from "@/lib/studio/bin";
import { BIN_RETENTION_DAYS } from "@/lib/studio/bin-policy";
import { BinPurgeButton } from "../../_components/bin-purge-button";
import { BinRestoreButton } from "../../_components/bin-restore-button";

import { SourceLifecycleButton } from "../knowledge/subjects/[subjectId]/settings/source-lifecycle";
import { SubjectRemoval } from "../knowledge/subjects/subject-removal";

import { KnowledgeErasureControl } from "../../_components/knowledge-erasure-control";
import { PrivacyErasures } from "./privacy-erasures";

export const dynamic = "force-dynamic";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

export default async function StudioBinPage({ params, searchParams }: { params: Promise<{}>; searchParams: Promise<{ privacy?: string; after?: string; erasure?: string }> }) {
  const { locationId } = await studioRouteParams(params);
  const [items, query] = await Promise.all([listBin(locationId), searchParams]);
  if (!items) notFound();
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 md:p-10">
      <header className="space-y-2">
        <nav className="flex flex-wrap gap-4 text-sm"><Link href="/studio/library" className="text-muted-foreground hover:underline">Research library</Link><Link href="/studio/content" className="text-muted-foreground hover:underline">Content pipeline</Link><Link href="/studio/knowledge" className="text-muted-foreground hover:underline">Knowledge</Link></nav>
        <h1 id="studio-bin-title" tabIndex={-1} className="text-3xl font-semibold tracking-tight">Bin</h1>
        <p className="text-muted-foreground">Restore deleted items within {BIN_RETENTION_DAYS} days. Studio removes expired items automatically.</p>
      </header>
      {items.length ? <ul className="space-y-2">{items.map(item => (
        <li key={`${item.kind}:${item.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
          <div className="min-w-0">
            <p className="break-words font-medium">{item.name}</p>
            <p className="text-xs text-muted-foreground">{item.kind === "content" ? `Piece${Number(item.detail) ? ` · ${item.detail} ${Number(item.detail) === 1 ? "upload" : "uploads"}` : ""}` : item.kind === "library" ? String(item.detail ?? "Library source") : item.kind === "knowledge_source" ? "Knowledge source" : item.kind === "knowledge_paste" ? "Pasted original" : item.kind === "knowledge_subject" ? "Knowledge subject" : `Footage from “${item.detail}”`} · deleted {day(item.deletedAt)} · {item.purgeStarted ? "Permanent deletion started" : item.kind === "knowledge_subject" ? <>expires <time dateTime={item.purgesAt}>{day(item.purgesAt)}</time></> : `${daysLeft(item.purgesAt)} ${daysLeft(item.purgesAt) === 1 ? "day" : "days"} left`}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.kind === "knowledge_source" && item.watchId && <KnowledgeErasureControl
              locationId={locationId} kind="watch" originalId={item.watchId} name={item.name} />}
            {(item.kind === "knowledge_paste" || item.kind === "library") && <KnowledgeErasureControl
              locationId={locationId} kind={item.kind === "library" ? "library" : "paste"} originalId={item.id} name={item.name} />}
            {!item.purgeStarted && (item.kind !== "knowledge_subject" || daysLeft(item.purgesAt) > 0) &&
              <BinRestoreButton locationId={locationId} kind={item.kind} id={item.id} name={item.name} />}
            {item.kind === "knowledge_subject" ? <SubjectRemoval locationId={locationId} subjectId={item.id} name={item.name} inBin />
              : item.kind === "knowledge_source" || item.kind === "knowledge_paste"
              ? item.subjectId && (item.watchId || item.kind === "knowledge_paste") && <SourceLifecycleButton locationId={locationId}
                subjectId={item.subjectId} sourceId={item.watchId ?? item.id} name={item.name}
                target={item.kind === "knowledge_paste" ? "paste" : "watch"} action="forever" focusAfter="studio-bin-title" />
              : <BinPurgeButton locationId={locationId} {...item} />}
          </div>
        </li>))}</ul>
        : <p className="rounded-lg border p-6 text-sm text-muted-foreground">The Bin is empty.</p>}
      <PrivacyErasures locationId={locationId} category={query?.privacy} cursor={query?.after} requestId={query?.erasure} />
    </main>
  );
}
