import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { getStudioYoutubeScheduleSettings } from "@/lib/studio/youtube-schedules";
import { YoutubeScheduleForm } from "../youtube-schedule-form";
import { auth } from "@clerk/nextjs/server";
import { getStudioScheduleExecutionData } from "@/lib/studio/schedule-executions";
import { RefreshScheduleHistory, ScheduleRunNowForm, SchedulePauseForm } from "../run-now-form";
import { notFound } from "next/navigation";
import { getStudioScheduleHistory } from "@/lib/studio/schedule-history";
import { historicalRunStatus, scheduleHistoryPage } from "@/lib/studio/schedule-history-policy";
import { scheduleFrequency, scheduleOutcomeLabel, schedulePresets } from "@/lib/studio/schedule-policy";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { AutoRefresh } from "../../../_components/auto-refresh";
import { StudioTime } from "../../../_components/studio-time";
import { reviewIsWorking, reviewStatusLabel } from "../../content/review-status";
import { ImportProvenance } from "../import-provenance";

export const dynamic = "force-dynamic";
const section = { display: "grid", gap: "0.75rem" } as const;
export default async function ScheduleHistoryPage({ params, searchParams }: {
  params: Promise<{ scheduleId: string }>;
  searchParams: Promise<{ page?: string | string[]; hostedPage?: string | string[] }>;
}) {
  const { locationId, scheduleId } = await studioRouteParams(params);
  const query = await searchParams;
  const page = scheduleHistoryPage(query.page);
  const hostedPage = scheduleHistoryPage(query.hostedPage);
  const result = await getStudioScheduleHistory(locationId, scheduleId, page);
  if (!result) notFound();
  const root = `/studio/schedules`;
  const detail = `${root}/${result.schedule.id}`;
  const timeZone = result.access.timeZone;
  const hosted = await getStudioScheduleExecutionData(locationId, scheduleId, hostedPage);
  const canRun = !(await auth()).actor;
  const active = !!hosted?.recurring?.enabled;
  const youtubeSettings = canRun && result.schedule.preset_id === "youtube-discovery" ? await getStudioYoutubeScheduleSettings(locationId) : null;
  const working = !!hosted?.executions.some(run => reviewIsWorking(false, run.job?.status));
  return <FormPage width="form">
    <AutoRefresh active={working} />
    <StudioPageHeader items={[{ label: "Schedules", href: root }, { label: schedulePresets[result.schedule.preset_id] }]}>
      <h1 className="fm-title fm-title--compact">{schedulePresets[result.schedule.preset_id]}</h1>
      <p className="fm-meta">{result.access.locationName} · {scheduleFrequency(result.schedule)} · {active ? "On" : "Off"}</p>
    </StudioPageHeader>
    <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }} aria-labelledby="schedule-state">
      <h2 id="schedule-state" className="fm-h3">{active ? "On" : "Off"}</h2>
      <p className="fm-body">{active ? (hosted?.recurring?.next_run_at ? <>Next run <StudioTime value={hosted.recurring.next_run_at} timeZone={timeZone} /></> : "No run is due yet.") : "Nothing runs automatically. Use Run now below. Turn the schedule on when a run works well."}{hosted?.recurring?.last_outcome ? ` Last result: ${scheduleOutcomeLabel(hosted.recurring.last_outcome)}.` : ""}</p>
      <p className="fm-meta">Change how often it runs in the <Link href={root} className="fm-link">schedule draft</Link>. Saving the draft turns the schedule off. Daily times use {result.schedule.time_zone}. When the clocks change, a missing time moves forward and a repeated time uses its later occurrence. Every 7 days counts 168 hours from a run. A missed time produces at most one run.</p>
      {canRun && active ? <SchedulePauseForm key={hosted!.recurring!.version} locationId={locationId} scheduleId={scheduleId} version={Number(result.schedule.version)} stateVersion={Number(hosted!.recurring!.version)} /> : null}
      {hosted?.recurring ? <><p className="fm-meta">Last turned on by {hosted.recurring.authorized_by}</p><details className="fm-details"><summary>Saved inputs</summary><pre className="fm-meta" style={{ overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "0.5rem" }}>{JSON.stringify(hosted.recurring.snapshot, null, 2)}</pre></details></> : null}
      {hosted?.ticks.length ? <details className="fm-details"><summary>Recent due runs</summary><ul className="fm-meta" style={{ display: "grid", gap: "0.3rem", margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>{hosted.ticks.map(tick => <li key={`${tick.due_at}:${tick.created_at}`}>Due <StudioTime value={tick.due_at} timeZone={timeZone} /> · {scheduleOutcomeLabel(tick.outcome)}</li>)}</ul></details> : null}
    </section>
    <section style={section} aria-labelledby="draft-title">
      <h2 id="draft-title" className="fm-h3">Current draft · version {result.schedule.version}</h2>
      <p className="fm-body" style={{ whiteSpace: "pre-wrap" }}>{result.schedule.focus || "No focus saved."}</p>
      <p className="fm-meta">Updated <StudioTime value={result.schedule.updated_at} timeZone={timeZone} /></p>
    </section>
    {hosted && canRun && result.schedule.preset_id !== "youtube-discovery" ? <ScheduleRunNowForm key={`${scheduleId}:${result.schedule.version}:${hosted.recurring?.version ?? 0}`} locationId={locationId} scheduleId={scheduleId} version={Number(result.schedule.version)} stateVersion={Number(hosted.recurring?.version ?? 0)} isScript={result.schedule.preset_id === "script-brief"} ideas={hosted.ideas} active={active} /> : null}
    {youtubeSettings ? <YoutubeScheduleForm key={`${scheduleId}:${result.schedule.version}:${hosted?.recurring?.version ?? 0}`} locationId={locationId} scheduleId={scheduleId} version={Number(result.schedule.version)} stateVersion={Number(hosted?.recurring?.version ?? 0)} settings={youtubeSettings} active={active} /> : null}
    {!canRun ? <p className="fm-body">Return to your own account to run a workflow.</p> : null}
    <section style={section} aria-labelledby="runs-title">
      <div className="fm-split"><h2 id="runs-title" className="fm-h3">Runs</h2>{working ? null : <RefreshScheduleHistory />}</div>
      {hosted?.executions.length ? <div className="fm-list">{hosted.executions.map(run => <Link key={run.id} className="fm-row" href={run.workflow === "youtube_discovery" ? `${detail}/discoveries/${run.youtube_run_id}` : `/studio/content/${run.workflow === "script_brief" ? "script-briefs" : "idea-reviews"}/${run.review_id}`}>
        <span />
        <span className="fm-row-main"><span className="fm-row-title">{run.workflow === "youtube_discovery" ? "YouTube discovery" : run.workflow === "script_brief" ? "Script brief" : "Idea review"} · {reviewStatusLabel(run.job?.status === "succeeded", run.job?.status, "Done")}</span>
          <span className="fm-row-sub">{run.activation_token ? "Repeating run" : "Run now"} · <StudioTime value={run.created_at} timeZone={timeZone} />{run.definition.focus ? ` · ${run.definition.focus}` : ""}</span>
          {run.job?.last_error_message && run.job.status !== "succeeded" ? <span className="fm-row-sub" style={{ color: "var(--form-danger)" }}>{run.job.last_error_message}</span> : null}</span>
        <span /><span aria-hidden="true" />
      </Link>)}</div>
        : <EmptyState title="No runs yet">Use Run now to try this schedule once. Its results appear here.</EmptyState>}
      <p className="fm-meta">Each run keeps the exact inputs it used and its outcome. To retry, cancel or review a charge, open <Link className="fm-link" href="/studio/jobs">Jobs</Link>.</p>
      {hostedPage > 0 || hosted?.hasMore ? <nav aria-label="Run pages" className="fm-decision">
        {hostedPage > 0 ? <Link className="fm-btn fm-btn--sm" href={`${detail}?hostedPage=${hostedPage - 1}&page=${page}`}>Newer runs</Link> : null}
        {hosted?.hasMore ? <Link className="fm-btn fm-btn--sm" href={`${detail}?hostedPage=${hostedPage + 1}&page=${page}`}>Older runs</Link> : null}
      </nav> : null}
    </section>
    {result.legacy ? <>
      <section style={section} aria-labelledby="legacy-title">
        <h2 id="legacy-title" className="fm-h3">Original imported definition</h2>
        <p className="fm-meta">Kept apart from later draft edits. Position {result.legacy.source_index + 1} in the imported file.</p>
        <details className="fm-details fm-panel"><summary>Exact original definition</summary><pre className="fm-meta" style={{ overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "0.5rem" }}>{JSON.stringify(result.legacy.payload, null, 2)}</pre></details>
      </section>
      <section style={section} aria-labelledby="imported-runs">
        <h2 id="imported-runs" className="fm-h3">Imported run history</h2>
        <p className="fm-meta">In the original order, up to 20 runs a page. Runs that were queued or running when imported are history only. They do not resume.</p>
        {result.history.length ? <div className="fm-list">{result.history.map(run => <Link key={run.id} href={`${detail}/runs/${run.id}`} className="fm-row">
          <span /><span className="fm-row-main"><span className="fm-row-title">{historicalRunStatus(run.status)} · {run.preset_id ? (schedulePresets[run.preset_id as keyof typeof schedulePresets] ?? run.preset_id) : "Unknown workflow"}</span>
          <span className="fm-row-sub">Started {run.started_at ? <StudioTime value={run.started_at} timeZone={timeZone} /> : "not recorded"} · finished {run.completed_at ? <StudioTime value={run.completed_at} timeZone={timeZone} /> : "not recorded"}</span></span><span /><span aria-hidden="true" />
        </Link>)}</div> : <p className="fm-meta">No imported runs on this page.</p>}
        {page > 0 || result.hasMore ? <nav aria-label="Imported run pages" className="fm-decision">
          {page > 0 ? <Link className="fm-btn fm-btn--sm" href={`${detail}?page=${page - 1}&hostedPage=${hostedPage}`}>Previous runs</Link> : null}
          {result.hasMore ? <Link className="fm-btn fm-btn--sm" href={`${detail}?page=${page + 1}&hostedPage=${hostedPage}`}>More runs</Link> : null}
        </nav> : null}
      </section>
      <ImportProvenance locationId={result.access.locationId} imported={result.imported} timeZone={timeZone} />
    </> : null}
  </FormPage>;
}
