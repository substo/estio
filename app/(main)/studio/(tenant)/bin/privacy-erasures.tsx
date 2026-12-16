import Link from "next/link";
import type { KnowledgeErasureStatus } from "@/lib/studio/knowledge-erasure-db";
import { listStudioErasureControls, readStudioErasureStatus } from "../../_components/knowledge-erasure-actions";
import { erasureNames } from "@/lib/studio/knowledge-erasure-control-policy";
import { KnowledgeErasureControl } from "../../_components/knowledge-erasure-control";
import { ErasureReceipt, TrackedErasureReceipt } from "../../_components/knowledge-erasure-status";

export async function PrivacyErasures({ locationId, category, cursor, requestId }: {
  locationId: string; category?: string; cursor?: string; requestId?: string;
}) {
  const page = await listStudioErasureControls(locationId, category, cursor);
  if (!page) return null;
  const tracked = requestId ? await readStudioErasureStatus(locationId, requestId) : null;
  const entries = page.rows.slice(0, 50);
  const last = entries.at(-1);
  const next = page.rows.length > entries.length && last
    ? `/studio/bin?privacy=${page.kind ?? "requests"}&after=${typeof last === "string" ? last : last.requestId}#privacy-erasures`
    : undefined;

  return <section id="privacy-erasures" aria-labelledby="privacy-erasures-title" style={{ display: "grid", gap: "0.75rem", paddingTop: "1rem", marginTop: "0.5rem" }}>
    <h2 id="privacy-erasures-title" className="fm-h2">Privacy erasure</h2>
    <p className="fm-meta">Deleting an item can keep evidence that other work cites. Erasure removes that evidence too. Track erasure requests here, or find evidence that deletion kept.</p>
    <nav aria-label="Privacy erasure views" className="fm-tabs">
      <Link aria-current={!page.kind ? "page" : undefined} href="/studio/bin#privacy-erasures" className="fm-tab">Requests</Link>
      {(["watch", "paste", "library"] as const).map(kind => <Link key={kind} aria-current={page.kind === kind ? "page" : undefined}
        href={`/studio/bin?privacy=${kind}#privacy-erasures`} className="fm-tab">Kept {erasureNames[kind].toLowerCase()} references</Link>)}
    </nav>
    {tracked && <TrackedErasureReceipt key={tracked.requestId} locationId={locationId} initial={tracked} />}
    {page.kind ? <>
      <p className="fm-meta">Open a preview to see which subjects and records an erasure affects.</p>
      {entries.length ? <ul style={{ display: "grid", gap: "0.5rem", margin: 0, padding: 0, listStyle: "none" }}>{(entries as string[]).map(originalId => <li key={originalId}
        className="fm-panel" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <code className="fm-meta" style={{ overflowWrap: "anywhere" }}>{originalId}</code>
        <KnowledgeErasureControl locationId={locationId} kind={page.kind!} originalId={originalId} />
      </li>)}</ul> : <p className="fm-meta">No kept references on this page.</p>}
    </> : entries.length ? <ul style={{ display: "grid", gap: "0.75rem", margin: 0, padding: 0, listStyle: "none" }}>{(entries as KnowledgeErasureStatus[])
      .filter(status => status.requestId !== tracked?.requestId).map(status => <li key={status.requestId} style={{ display: "grid", gap: "0.4rem", justifyItems: "start" }}>
        <ErasureReceipt status={status} />
        <Link className="fm-link" href={`/studio/bin?erasure=${status.requestId}#privacy-erasures`}>Track this request</Link>
      </li>)}</ul> : <p className="fm-meta">No privacy erasure requests yet.</p>}
    {next && <div><Link href={next} className="fm-btn fm-btn--sm">Next page</Link></div>}
  </section>;
}
