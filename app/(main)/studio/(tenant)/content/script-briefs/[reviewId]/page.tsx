import { WebResearchSources } from "../../../../_components/web-research-sources";
import { StudioTime } from "../../../../_components/studio-time";
import { getStudioAccess } from "@/lib/studio/access";
import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioScriptBrief } from "@/lib/studio/script-brief";
import { TextRunProvenance } from "../../../../_components/text-run-provenance";
import { AutoRefresh } from "../../../../_components/auto-refresh";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { RefreshIdeaReview } from "../../idea-reviews/start-form";
import { reviewIsWorking, reviewStatusLabel } from "../../review-status";
import { ScriptBriefApplyForm } from "../apply-form";
export const dynamic = "force-dynamic";
export default async function ScriptBriefPage({ params }: { params: Promise<{ reviewId: string }> }) {
  const { locationId, reviewId } = await studioRouteParams(params); const timeZone = (await getStudioAccess(locationId))?.timeZone; const data = await getStudioScriptBrief(locationId, reviewId); if (!data) notFound();
  const { review, job, stale, application } = data; const brief = review.result; const idea = review.snapshot.ideas[0];
  return <FormPage width="form">
    <AutoRefresh active={reviewIsWorking(Boolean(brief), job?.status)} />
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: "Script briefs", href: "/studio/content/script-briefs" }, { label: idea.title }]}>
      <h1 className="fm-title fm-title--compact">Script brief: {idea.title}</h1>
      <p className="fm-meta">{review.model} · {review.prompt_version} · {<StudioTime value={review.created_at} timeZone={timeZone} />}</p>
    </StudioPageHeader>
    <p className="fm-body" role="status">Status: {reviewStatusLabel(Boolean(brief), job?.status, "Advisory draft saved")}</p>
    {job?.last_error_message && !brief ? <p role="alert" className="fm-note">{job.last_error_message}</p> : null}
    {!brief ? <div className="fm-decision"><RefreshIdeaReview /><Link href="/studio/jobs" className={formButtonClass({ variant: "ghost", size: "sm" })}>Open jobs to retry</Link></div> : null}
    {application ? <p role="status" className="fm-panel fm-body">Applied by {application.actor_clerk_user_id} at content version {application.record_version}. <Link href={`/studio/content/${application.record_id}`} className="fm-link">Open current script</Link>. Later edits are kept. This application cannot run again.</p>
      : stale ? <p role="status" className="fm-panel fm-body">An input changed. Keep this draft for reference. Generate a new brief from the current content before you apply anything.</p> : null}
    {brief ? <>
      <section aria-label="Audience, angle and hook" className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }}>
        <h2 className="fm-h3">Audience promise</h2><p className="fm-body fm-prose">{brief.audiencePromise}</p>
        <h3 className="fm-h4">Angle</h3><p className="fm-body fm-prose">{brief.angle}</p>
        <h3 className="fm-h4">Hook</h3><p className="fm-body fm-prose">{brief.hook}</p>
      </section>
      <section style={{ display: "grid", gap: "0.5rem" }}><h2 className="fm-h3">Outline</h2><ol className="fm-body" style={{ listStyle: "decimal", paddingLeft: "1.25rem", display: "grid", gap: "0.4rem" }}>{brief.outline.map((item, i) => <li key={i}>{item}</li>)}</ol></section>
      <section style={{ display: "grid", gap: "0.5rem" }}><h2 className="fm-h3">Claims and saved sources</h2>
        {brief.claims.map((c, i) => <article key={i} className="fm-item" style={{ background: "var(--form-soft)" }}><p className="fm-body">{c.claim}</p>
          <p className="fm-h4">{c.verificationNeeded ? "Verification required" : "Source cited. Still review its support."}</p>
          <p className="fm-meta">{c.sourceIds.length ? c.sourceIds.map(id => idea.sources.find(s => s.id === id)?.title ?? id).join("; ") : "No supporting source supplied"}</p></article>)}</section>
      <section style={{ display: "grid", gap: "0.5rem" }}><h2 className="fm-h3">Verification gaps</h2>
        {brief.verificationGaps.length ? <ul className="fm-body" style={{ listStyle: "disc", paddingLeft: "1.25rem", display: "grid", gap: "0.4rem" }}>{brief.verificationGaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul> : <p className="fm-meta">No gaps were listed. Still check each claim.</p>}</section>
      <section style={{ display: "grid", gap: "0.5rem" }}><h2 className="fm-h3">First script draft</h2><pre className="fm-panel fm-body fm-prose" style={{ padding: "1.25rem", fontFamily: "inherit" }}>{brief.script}</pre></section>
      {!stale && !application ? <ScriptBriefApplyForm locationId={locationId} reviewId={reviewId} expectedVersion={Number(idea.version)} /> : null}
    </> : null}
    <WebResearchSources sources={job?.web_sources} />
    <TextRunProvenance locationId={locationId} snapshot={review.snapshot} />
  </FormPage>;
}
