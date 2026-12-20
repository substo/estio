import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { listStudioTranscriptionReviews } from "@/lib/studio/transcription-reconciliation";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { StudioTime } from "../../../_components/studio-time";
import { TranscriptionReviewForm } from "./review-form";
export const dynamic = "force-dynamic";
const usd = (micros: number) => `$${(Number(micros) / 1_000_000).toFixed(6)}`;
const labels: Record<string, string> = { no_charge: "Confirmed no charge", billed: "Confirmed billed", authorize_replacement: "Replacement authorized" };
export default async function TranscriptionReconciliationPage({ params, searchParams }: {
  params: Promise<{  }>; searchParams: Promise<{ page?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const raw = Number((await searchParams).page);
  const page = Number.isSafeInteger(raw) && raw > 0 ? Math.min(1000, raw) : 0;
  const result = await listStudioTranscriptionReviews(locationId, page);
  if (!result) notFound();
  const timeZone = (await getStudioAccess(locationId))?.timeZone;
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Jobs", href: "/studio/jobs" }, { label: "Review AI charges" }]}>
      <h1 className="fm-title fm-title--compact">Review AI charges</h1>
      <p className="fm-lead">AI managers can settle uncertain charges with the provider’s own records. Recording a charge does not allow another paid call. Replacement work needs its own authorization.</p>
      <p className="fm-meta">A worker must finish, or lose its lease, before you can review its attempt. If the outcome is still unknown, leave the budget hold in place. Reload the page for the latest state.</p>
    </StudioPageHeader>
    {result.attempts.map(a => {
      const usage = result.usage.find(u => u.id === a.usage_id);
      const synthesis = a.operation === "knowledge_synthesis";
      return <article key={`${a.id}:${a.review_version}`} className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-labelledby={`attempt-${a.id}`}>
        <h2 id={`attempt-${a.id}`} className="fm-h4">{synthesis ? "Knowledge synthesis" : a.operation === "knowledge_extract" ? "Knowledge extraction" : a.operation === "script_brief" ? "Script brief" : a.operation === "idea_review" ? "Idea review" : `Chunk ${Number(a.chunk_index) + 1} · ${Number(a.duration_seconds).toFixed(3)} seconds`}</h2>
        <dl className="fm-meta" style={{ display: "grid", gap: "0.2rem", margin: 0, overflowWrap: "anywhere" }}>
          <div><dt style={{ display: "inline", fontWeight: 600 }}>Attempt: </dt><dd style={{ display: "inline", margin: 0 }}>{a.id}</dd></div>
          <div><dt style={{ display: "inline", fontWeight: 600 }}>Job: </dt><dd style={{ display: "inline", margin: 0 }}><Link className="fm-link" href={`/studio/jobs?job=${a.job_id}#job-${a.job_id}`}>{a.job_id}</Link></dd></div>
          {synthesis
            ? <div><dt style={{ display: "inline", fontWeight: 600 }}>Provider: </dt><dd style={{ display: "inline", margin: 0 }}>{a.provider}{a.model ? ` · ${a.model}` : ""}</dd></div>
            : <div><dt style={{ display: "inline", fontWeight: 600 }}>Subject: </dt><dd style={{ display: "inline", margin: 0 }}>{a.idea_review_id ?? a.upload_id}</dd></div>}
          <div><dt style={{ display: "inline", fontWeight: 600 }}>Started: </dt><dd style={{ display: "inline", margin: 0 }}><StudioTime value={a.created_at} timeZone={timeZone} /></dd></div>
        </dl>
        <p className="fm-body">{a.billing_outcome ? labels[a.billing_outcome] : "Billing outcome unconfirmed"}{a.replacement_authorized ? " · replacement authorized" : a.can_replace ? " · replacement blocked" : ""}</p>
        {usage ? <p className="fm-meta">Original hold {usd(usage.reserved_micros)} · {usage.status === "settled" ? `confirmed cost ${usd(usage.cost_micros ?? 0)}` : usage.status === "released" ? "hold released" : "hold kept"} · usage month {usage.usage_month}</p> : null}
        {result.events.filter(e => e.attempt_id === a.id).map(e => <div key={e.id} className="fm-item" style={{ gap: "0.25rem" }}>
          <p className="fm-body"><b>{labels[e.action]}{e.cost_micros !== null ? ` · ${usd(e.cost_micros)}` : ""}</b></p>
          <p className="fm-body" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{e.evidence}</p>
          <p className="fm-meta">{e.actor_clerk_user_id} · <StudioTime value={e.created_at} timeZone={timeZone} /></p>
        </div>)}
        {a.active_lease ? <p className="fm-meta">Review opens after the worker finishes or its lease expires.</p> : null}
        {!a.active_lease && !a.replacement_authorized && (!a.billing_outcome || a.can_replace) ? <TranscriptionReviewForm locationId={locationId} attemptId={a.id} version={Number(a.review_version)} billingReviewed={!!a.billing_outcome} synthesis={synthesis} /> : null}
      </article>;
    })}
    {!result.attempts.length ? <EmptyState title="Nothing to review">No uncertain or in-flight AI attempts on this page.</EmptyState> : null}
    {page > 0 || result.hasMore ? <nav aria-label="Attempt pages" className="fm-decision">{page > 0 ? <Link className="fm-btn fm-btn--sm" href={`?page=${page - 1}`}>Newer attempts</Link> : null}{result.hasMore ? <Link className="fm-btn fm-btn--sm" href={`?page=${page + 1}`}>Older attempts</Link> : null}</nav> : null}
  </FormPage>;
}
