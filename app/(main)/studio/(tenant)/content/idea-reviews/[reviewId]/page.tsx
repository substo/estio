import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioTime } from "../../../../_components/studio-time";
import { getStudioAccess } from "@/lib/studio/access";
import { TextRunProvenance } from "../../../../_components/text-run-provenance";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioIdeaReview } from "@/lib/studio/idea-review";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { AutoRefresh } from "../../../../_components/auto-refresh";
import { RefreshIdeaReview } from "../start-form";
import { reviewIsWorking, reviewStatusLabel } from "../../review-status";
export const dynamic = "force-dynamic";
export default async function IdeaReviewPage({ params }: { params: Promise<{ reviewId: string }> }) {
  const { locationId, reviewId } = await studioRouteParams(params); const timeZone = (await getStudioAccess(locationId))?.timeZone; const data = await getStudioIdeaReview(locationId, reviewId); if (!data) notFound();
  const { review, job, stale } = data; const result = review.result;
  const ideaTitle = (id: string) => review.snapshot.ideas.find(i => i.id === id)?.title ?? "Idea no longer available";
  return <FormPage width="form">
    <AutoRefresh active={reviewIsWorking(Boolean(result), job?.status)} />
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: "Idea reviews", href: "/studio/content/idea-reviews" }, { label: "Result" }]}>
      <h1 className="fm-title fm-title--compact">Idea review result</h1>
      <p className="fm-meta">{review.model} · {review.prompt_version} · {<StudioTime value={review.created_at} timeZone={timeZone} />}</p>
    </StudioPageHeader>
    <p className="fm-body" role="status">Status: {reviewStatusLabel(Boolean(result), job?.status, "Result saved")}</p>
    {job?.last_error_message && !result ? <p role="alert" className="fm-note">{job.last_error_message}</p> : null}
    {!result ? <div className="fm-decision"><RefreshIdeaReview /><Link href="/studio/jobs" className={formButtonClass({ variant: "ghost", size: "sm" })}>Open jobs to retry</Link></div> : null}
    {stale ? <p role="status" className="fm-panel fm-body">An idea or linked source changed after this snapshot. This result is historical. Review the current records before you act.</p> : null}
    {result ? <>
      <section aria-labelledby="recommended" className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }}>
        <p className="fm-meta">Recommended</p>
        <h2 id="recommended" className="fm-h2">{ideaTitle(result.recommendation)}</h2>
        <p className="fm-body fm-prose">{result.reason}</p>
        <h3 className="fm-h4">Main verification gap</h3>
        <p className="fm-body fm-prose">{result.verificationGap}</p>
        <div><Link href={`/studio/content/${result.recommendation}/script-briefs`} className={formButtonClass({ variant: "primary", size: "sm" })}>Draft a script brief from this idea</Link></div>
      </section>
      {result.scores.map(s => <section key={s.ideaId} className="fm-item" style={{ background: "var(--form-soft)", padding: "1rem 1.25rem" }}>
        <h2 className="fm-h4">{ideaTitle(s.ideaId)}</h2>
        <div className="fm-item-tags">{[["Relevance", s.relevance], ["Evidence", s.evidence], ["Timeliness", s.timeliness], ["Differentiation", s.differentiation], ["Production ease", s.ease]].map(([label, value]) => <span key={label} className="fm-tag">{label} {value}/5</span>)}</div>
        <p className="fm-body fm-prose">{s.rationale}</p><p className="fm-meta">Cited source IDs: {s.sourceIds.length ? s.sourceIds.join(", ") : "None. Verify the missing evidence."}</p>
      </section>)}
    </> : null}
    <TextRunProvenance locationId={locationId} snapshot={review.snapshot} />
  </FormPage>;
}
