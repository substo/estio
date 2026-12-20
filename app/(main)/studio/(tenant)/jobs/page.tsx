import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { listStudioJobs, studioDiagnosticDisplayResult, canRetryStudioJob } from "@/lib/studio/jobs";
import { studioJobKindLabels } from "@/lib/studio/worker/handlers";
import { VideoAllowanceButton } from "../../_components/video-allowance-button";
import { AutoRefresh } from "../../_components/auto-refresh";
import { StudioTime } from "../../_components/studio-time";
import { canAuthorizeKnowledgePaste, knowledgeJobState } from "@/lib/studio/knowledge-job-status";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { automationHref } from "@/lib/studio/automation-policy";
import { AuthorizePasteBudgetButton, JobActionButton, WorkerCheckButton } from "./job-buttons";

export const dynamic = "force-dynamic";
const statusLabels = { queued: "Waiting", running: "Running", succeeded: "Done", failed: "Failed", cancelled: "Cancelled", dead: "Needs attention" } as const;
const valid = (value: string | null) => Boolean(value && Number.isFinite(Date.parse(value)));

export default async function StudioJobsPage({ params, searchParams }: { params: Promise<{  }>; searchParams: Promise<{ page?: string; job?: string; from?: string }> }) {
  const { locationId } = await studioRouteParams(params);
  const { page: pageParam, job: focus, from } = await searchParams;
  const origin = from === "crm" || from === "studio" ? `from=${from}` : null;
  const pageHref = (next: number) => `?page=${next}${origin ? `&${origin}` : ""}`;
  const page = Math.max(0, Math.min(1000, Math.trunc(Number(pageParam) || 0)));
  const [result, session] = await Promise.all([listStudioJobs(locationId, page, focus), auth()]);
  if (!result) notFound();
  const timeZone = result.access.timeZone;
  return (
    <FormPage width="form">
      <AutoRefresh active={result.jobs.some(job => job.status === "queued" && !job.videoAllowance || job.status === "running")} />
      <StudioPageHeader items={[...(origin ? [{ label: "Automation", href: `${automationHref}?${origin}` }] : []), { label: "Jobs" }]}>
        <div className="fm-page-head">
          <h1 className="fm-title fm-title--compact">Jobs</h1>
          {canManageStudioAi(result.access) ? <Link href="/studio/jobs/reconciliation" className="fm-btn fm-btn--sm">Review uncertain AI charges</Link> : null}
        </div>
        <p className="fm-lead">Background work for this workspace. Jobs on your Mac wait for it to be online and never fall back to a paid API. Other jobs run on the server.</p>
      </StudioPageHeader>
      {!result.workerOnline ? <p role="status" className="fm-panel fm-body">The server worker is offline{result.workerLastSeen && valid(result.workerLastSeen) ? <>. It was last seen <StudioTime value={result.workerLastSeen} timeZone={timeZone} /></> : ". It has not been seen yet"}. Jobs that run on the server wait until it is back.</p> : null}
      <section style={{ display: "grid", gap: "0.75rem" }} aria-label="Jobs">
        {result.jobs.map(job => {
          const diagnosticResult = studioDiagnosticDisplayResult(job.kind, job.result);
          const state = knowledgeJobState(job);
          const nextTry = job.status === "queued" && job.attempts > 0 && valid(job.run_after);
          const label = state?.label ?? (job.status === "queued" && job.execution_target === "device" ? "Waiting for your Mac" : statusLabels[job.status]);
          const canRetry = job.status === "failed" && canRetryStudioJob(result.access, job);
          return <article id={`job-${job.id}`} key={job.id} className="fm-panel" style={{ gap: "0.5rem", padding: "1rem 1.25rem" }} aria-labelledby={`job-title-${job.id}`}>
            <div className="fm-split">
              <h2 id={`job-title-${job.id}`} className="fm-h4">{studioJobKindLabels[job.kind] ?? job.kind}</h2>
              <span className="fm-tag">{label}</span>
            </div>
            <p className="fm-meta">{job.execution_target === "device" ? "On your Mac" : "On the server"} · started <StudioTime value={job.created_at} timeZone={timeZone} />{job.finished_at && valid(job.finished_at) ? <> · finished <StudioTime value={job.finished_at} timeZone={timeZone} /></> : nextTry ? <> · next try <StudioTime value={job.run_after} timeZone={timeZone} /></> : null}</p>
            {job.pasteProgress ? <p className="fm-body">{job.pasteProgress.done} of {job.pasteProgress.total} sections saved</p> : null}
            {state?.detail ? <p className="fm-meta">{state.detail}</p> : null}
            {job.last_error_message && job.status !== "succeeded" && !job.videoAllowance ? <p className={job.status === "failed" ? "fm-note" : "fm-meta"}>{job.last_error_message}</p> : null}
            <div className="fm-decision">
              {state?.href ? <Link className="fm-btn fm-btn--sm" href={state.href}>{state.action}</Link> : null}
              {canRetry ? <JobActionButton locationId={locationId} jobId={job.id} action="retry" label={job.isPaste ? "Resume from saved section" : undefined} /> : null}
              {!session.actor && job.videoAllowance?.version && job.videoAllowance.jobId === job.id
                ? <VideoAllowanceButton locationId={locationId} recordId={job.videoAllowance.recordId}
                    bindingId={job.videoAllowance.bindingId} allowance={job.videoAllowance} path={job.videoAllowance.path} /> : null}
              {canAuthorizeKnowledgePaste(job) ? <AuthorizePasteBudgetButton locationId={locationId} jobId={job.id} /> : null}
              {job.status === "queued" || job.status === "running" && job.projectRequester ? <JobActionButton locationId={locationId} jobId={job.id} action="cancel" /> : null}
            </div>
            <details className="fm-details">
              <summary>Details</summary>
              <div style={{ display: "grid", gap: "0.35rem", paddingTop: "0.5rem" }}>
                <p className="fm-meta">Attempt {job.attempts} of {job.max_attempts} · {job.execution_target === "device" ? `Paired Mac${job.device_id ? ` · device ${job.device_id}` : ""} · no paid API fallback` : "Server"}</p>
                {job.executionUsage ? <p className="fm-meta">
                  Latest usage · {job.executionUsage.provider ?? "Provider unconfirmed"} · {job.executionUsage.model ?? "Model unreported"}
                  {" · "}{job.executionUsage.elapsedMs == null ? "Time unreported" : `${(job.executionUsage.elapsedMs / 1000).toFixed(1)} s`}
                  {" · "}{job.executionUsage.tokens == null ? "Tokens unreported" : `${job.executionUsage.tokens.toLocaleString("en-GB")} tokens`}
                  {job.executionUsage.inputTokens != null && job.executionUsage.outputTokens != null
                    ? ` (${job.executionUsage.inputTokens.toLocaleString("en-GB")} input, ${job.executionUsage.cachedTokens?.toLocaleString("en-GB") ?? "unreported"} cached, ${job.executionUsage.outputTokens.toLocaleString("en-GB")} output)` : ""}
                  {" · "}{job.executionUsage.funding === null ? "Funding unconfirmed" : job.executionUsage.funding === "local" ? "On-device model" : job.executionUsage.funding === "subscription" ? "Subscription" :
                    job.executionUsage.costMicros == null ? "API charge unconfirmed" : `$${(job.executionUsage.costMicros / 1_000_000).toFixed(6)} API cost`}
                </p> : null}
                {job.knowledgeRunUsage ? <p className="fm-meta">
                  Run total · {(job.knowledgeRunUsage.elapsedMs / 1000).toFixed(1)} s
                  {" · "}{job.knowledgeRunUsage.observedTokens == null ? "Observed tokens unreported"
                    : `${job.knowledgeRunUsage.observedTokens.toLocaleString("en-GB")} observed tokens`}
                  {" · "}{job.knowledgeRunUsage.debitedTokens.toLocaleString("en-GB")} tokens charged against allowance
                  {job.knowledgeRunUsage.unreportedAttempts > 0 ? ` · ${job.knowledgeRunUsage.unreportedAttempts} without totals` : ""}
                </p> : null}
                {diagnosticResult ? <pre className="fm-meta" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{diagnosticResult}</pre> : null}
              </div>
            </details>
          </article>; })}
        {!result.jobs.length ? <EmptyState title={page > 0 ? "No more jobs" : "No jobs yet"}>{page > 0 ? "You have reached the end of the list." : "Transcriptions, reviews and other background work show up here while they run."}</EmptyState> : null}
        {page > 0 || result.hasMore ? <nav aria-label="Job pages" className="fm-decision">{page > 0 ? <Link className="fm-btn fm-btn--sm" href={pageHref(page - 1)}>Newer jobs</Link> : null}{result.hasMore ? <Link className="fm-btn fm-btn--sm" href={pageHref(page + 1)}>Older jobs</Link> : null}</nav> : null}
      </section>
      <details className="fm-details">
        <summary>Server worker</summary>
        <div style={{ display: "grid", gap: "0.6rem", paddingTop: "0.6rem" }}>
          <p className="fm-meta">{result.workerOnline ? "Online" : "Offline"}{result.workerLastSeen && valid(result.workerLastSeen) ? <> · last seen <StudioTime value={result.workerLastSeen} timeZone={timeZone} /></> : " · not seen yet"}</p>
          <WorkerCheckButton locationId={locationId} />
        </div>
      </details>
    </FormPage>
  );
}
