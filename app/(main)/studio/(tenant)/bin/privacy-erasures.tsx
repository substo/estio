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

  return <section id="privacy-erasures" aria-labelledby="privacy-erasures-title" className="space-y-3 border-t pt-4">
    <h2 id="privacy-erasures-title" className="text-xl font-semibold">Privacy erasure</h2>
    <nav aria-label="Privacy erasure views" className="flex flex-wrap gap-3 text-sm">
      <Link aria-current={!page.kind ? "page" : undefined} href="/studio/bin#privacy-erasures" className="underline">Requests</Link>
      {(["watch", "paste", "library"] as const).map(kind => <Link key={kind} aria-current={page.kind === kind ? "page" : undefined}
        href={`/studio/bin?privacy=${kind}#privacy-erasures`} className="underline">Retained {erasureNames[kind].toLowerCase()} references</Link>)}
    </nav>
    {tracked && <TrackedErasureReceipt key={tracked.requestId} locationId={locationId} initial={tracked} />}
    {page.kind ? <>
      <p className="text-sm text-muted-foreground">Ordinary deletion can keep evidence. Open a preview to identify the subjects and records that erasure affects.</p>
      {entries.length ? <ul className="space-y-2">{(entries as string[]).map(originalId => <li key={originalId}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
        <code className="break-all text-xs">{originalId}</code>
        <KnowledgeErasureControl locationId={locationId} kind={page.kind!} originalId={originalId} />
      </li>)}</ul> : <p className="text-sm text-muted-foreground">No retained references on this page.</p>}
    </> : entries.length ? <ul className="space-y-2">{(entries as KnowledgeErasureStatus[])
      .filter(status => status.requestId !== tracked?.requestId).map(status => <li key={status.requestId}>
        <ErasureReceipt status={status} />
        <Link className="mt-1 inline-block text-sm underline" href={`/studio/bin?erasure=${status.requestId}#privacy-erasures`}>
          Track this request
        </Link>
      </li>)}</ul> : <p className="text-sm text-muted-foreground">No privacy erasure requests on this page.</p>}
    {next && <Link href={next} className="text-sm underline">Next page</Link>}
  </section>;
}
