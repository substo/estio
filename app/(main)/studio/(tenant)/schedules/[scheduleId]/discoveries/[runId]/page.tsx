import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioYoutubeScheduleRun } from "@/lib/studio/youtube-schedules";
import { getStudioAccess } from "@/lib/studio/access";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { AutoRefresh } from "../../../../../_components/auto-refresh";
import { StudioTime } from "../../../../../_components/studio-time";
import { reviewIsWorking, reviewStatusLabel } from "../../../../content/review-status";
import { RefreshScheduleHistory } from "../../../run-now-form";
export const dynamic = "force-dynamic";
export default async function YoutubeDiscoveryRunPage({ params }: { params: Promise<{ scheduleId: string; runId: string }> }) {
  const { locationId, scheduleId, runId } = await studioRouteParams(params); const data = await getStudioYoutubeScheduleRun(locationId, scheduleId, runId);
  if (!data) notFound();
  const timeZone = (await getStudioAccess(locationId))?.timeZone;
  const status = data.job?.status; const done = Boolean(data.run.result);
  return <FormPage width="form">
    <AutoRefresh active={reviewIsWorking(done, status)} />
    <StudioPageHeader items={[{ label: "Schedules", href: "/studio/schedules" }, { label: "Schedule", href: `/studio/schedules/${scheduleId}` }, { label: "Discovery run" }]}>
      <h1 className="fm-title fm-title--compact">YouTube discovery run</h1>
      <p className="fm-meta" role="status">{reviewStatusLabel(done, status, "Results saved")} · queued <StudioTime value={data.run.created_at} timeZone={timeZone} /></p>
    </StudioPageHeader>
    {data.job?.last_error_message && !done ? <p role="alert" className="fm-note">{data.job.last_error_message}</p> : null}
    {data.run.result ? <section style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="found-links">
      <h2 id="found-links" className="fm-h3">{data.run.result.links.length} {data.run.result.links.length === 1 ? "link" : "links"}</h2>
      <p className="fm-meta">Checked <StudioTime value={data.run.result.observedAt} timeZone={timeZone} />. These are public research links, shared with your consent. Your private YouTube access and subscription choices are not part of this result. Research you already had was reused without changing its title, approval or notes.</p>
      {data.run.result.links.length ? <div className="fm-list">{data.run.result.links.map(link => <Link key={link.videoId} className="fm-row" href={`/studio/library/${link.recordId}`}>
        <span /><span className="fm-row-main"><span className="fm-row-title">Research link · {link.videoId}</span><span className="fm-row-sub">{link.reused ? "Existing research kept" : "Added as pending research"}</span></span><span /><span aria-hidden="true" />
      </Link>)}</div> : <EmptyState title="No new links">This run found nothing to save.</EmptyState>}
    </section> : <section style={{ display: "grid", gap: "0.75rem" }}>
      <p className="fm-body">{reviewIsWorking(false, status) ? "This run is still going. The page updates by itself." : "No results were saved."}</p>
      {reviewIsWorking(false, status) ? null : <div className="fm-decision"><RefreshScheduleHistory /><Link href="/studio/jobs" className={formButtonClass({ variant: "ghost", size: "sm" })}>Open Jobs to retry or cancel</Link></div>}
    </section>}
  </FormPage>;
}
