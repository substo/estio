import { studioRouteParams } from "@/lib/studio/route-context";
import { Crumbs, EmptyState, FormPage } from "@/components/form/content";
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
  const describe = (item: (typeof items)[number]) => item.kind === "content" ? `Piece${Number(item.detail) ? ` · ${item.detail} ${Number(item.detail) === 1 ? "upload" : "uploads"}` : ""}` : item.kind === "library" ? String(item.detail ?? "Library source") : item.kind === "knowledge_source" ? "Knowledge source" : item.kind === "knowledge_paste" ? "Pasted original" : item.kind === "knowledge_subject" ? "Knowledge subject" : `Footage from “${item.detail}”`;
  return (
    <FormPage width="form">
      <header style={{ display: "grid", gap: "0.6rem" }}>
        <Crumbs items={[{ label: "Studio", href: "/studio" }, { label: "Bin" }]} />
        <h1 id="studio-bin-title" tabIndex={-1} className="fm-title fm-title--compact">Bin</h1>
        <p className="fm-lead">Restore deleted items within {BIN_RETENTION_DAYS} days. Studio removes expired items automatically.</p>
      </header>
      {items.length ? <ul style={{ display: "grid", gap: "0.5rem", margin: 0, padding: 0, listStyle: "none" }} aria-label="Items in the Bin">{items.map(item => (
        <li key={`${item.kind}:${item.id}`} className="fm-panel" style={{ gridAutoFlow: "row", gap: "0.6rem", padding: "0.9rem 1.1rem" }}>
          <div style={{ minWidth: 0 }}>
            <p className="fm-h4" style={{ overflowWrap: "anywhere" }}>{item.name}</p>
            <p className="fm-meta">{describe(item)} · deleted {day(item.deletedAt)} · {item.purgeStarted ? "permanent deletion started" : item.kind === "knowledge_subject" ? <>expires <time dateTime={item.purgesAt}>{day(item.purgesAt)}</time></> : `${daysLeft(item.purgesAt)} ${daysLeft(item.purgesAt) === 1 ? "day" : "days"} left`}</p>
          </div>
          <div className="fm-decision">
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
        : <EmptyState title="The Bin is empty">Items you move to the Bin wait here for {BIN_RETENTION_DAYS} days before they are removed.</EmptyState>}
      <PrivacyErasures locationId={locationId} category={query?.privacy} cursor={query?.after} requestId={query?.erasure} />
    </FormPage>
  );
}
