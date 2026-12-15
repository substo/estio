import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { listStudioJobs, studioDiagnosticDisplayResult, canRetryStudioJob } from "@/lib/studio/jobs";
import { studioJobKindLabels } from "@/lib/studio/worker/handlers";
import { VideoAllowanceButton } from "../../_components/video-allowance-button";
import { AutoRefresh } from "../../_components/auto-refresh";
import { canAuthorizeKnowledgePaste, knowledgeJobState } from "@/lib/studio/knowledge-job-status";
import { AuthorizePasteBudgetButton, JobActionButton, WorkerCheckButton } from "./job-buttons";

export const dynamic = "force-dynamic";
const statusLabels = { queued: "Waiting", running: "Running", succeeded: "Done", failed: "Failed", cancelled: "Cancelled", dead: "Needs attention" } as const;
const when = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Nicosia", dateStyle: "medium", timeStyle: "short" }) : "";

export default async function StudioJobsPage({ params, searchParams }: { params: Promise<{  }>; searchParams: Promise<{ page?: string; job?: string }> }) {
  const { locationId } = await studioRouteParams(params);
  const { page: pageParam, job: focus } = await searchParams;
  const page = Math.max(0, Math.min(1000, Math.trunc(Number(pageParam) || 0)));
  const [result, session] = await Promise.all([listStudioJobs(locationId, page, focus), auth()]);
  if (!result) notFound();
  return (
    <main className="mx-auto max-w-4xl space-y-8 p-6 md:p-10">
      <AutoRefresh active={result.jobs.some(job => job.status === "queued" && !job.videoAllowance || job.status === "running")} />
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Jobs</h1>
        <p className="text-muted-foreground">Processing for this Business. Mac jobs wait for their paired companion, with no automatic paid API fallback. Hosted jobs run on the server.</p>
      </header>
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5 text-sm">
        <p><span className="font-medium">Hosted worker:</span> {result.workerOnline ? "Online" : "Offline"}{result.workerLastSeen ? ` · last seen ${when(result.workerLastSeen)}` : " · not seen yet"}</p>
        <WorkerCheckButton locationId={locationId} />
      </section>
      {canManageStudioAi(result.access) ? <Link href={`/studio/jobs/reconciliation`} className="block text-sm text-primary hover:underline">Review uncertain AI charges and replacement work</Link> : null}
      <section className="space-y-3" aria-label="Jobs">
        {result.jobs.map(job => {
          const diagnosticResult = studioDiagnosticDisplayResult(job.kind, job.result);
          const state = knowledgeJobState(job);
          const nextTry = job.status === "queued" && job.attempts > 0 ? when(job.run_after) : "";
          return <article id={`job-${job.id}`} key={job.id} className="space-y-1 rounded-xl border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{studioJobKindLabels[job.kind] ?? job.kind}</p>
            <p>{state?.label ?? (job.status === "queued" && job.execution_target === "device" ? "Waiting for Mac" : statusLabels[job.status])} · attempt {job.attempts} of {job.max_attempts}</p>
          </div>
          <p className="text-muted-foreground">{job.execution_target === "device" ? `Paired Mac${job.device_id ? ` · device ${job.device_id}` : ""} · no paid API fallback` : "Hosted execution"}</p>
          <p className="text-muted-foreground">Created {when(job.created_at)}{job.finished_at ? ` · finished ${when(job.finished_at)}` : nextTry ? ` · next try ${nextTry}` : ""}</p>
          {job.pasteProgress ? <p>{job.pasteProgress.done} of {job.pasteProgress.total} sections saved</p> : null}
          {state?.detail ? <p className="text-muted-foreground">{state.detail}</p> : null}
          {state?.href ? <Link className="inline-block text-primary hover:underline" href={state.href}>{state.action}</Link> : null}
          {job.executionUsage ? <p className="text-muted-foreground">
            Latest usage · {job.executionUsage.provider ?? "Provider unconfirmed"} · {job.executionUsage.model ?? "Model unreported"}
            {" · "}{job.executionUsage.elapsedMs == null ? "Time unreported" : `${(job.executionUsage.elapsedMs / 1000).toFixed(1)} s`}
            {" · "}{job.executionUsage.tokens == null ? "Tokens unreported" : `${job.executionUsage.tokens.toLocaleString("en-GB")} tokens`}
            {job.executionUsage.inputTokens != null && job.executionUsage.outputTokens != null
              ? ` (${job.executionUsage.inputTokens.toLocaleString("en-GB")} input, ${job.executionUsage.cachedTokens?.toLocaleString("en-GB") ?? "unreported"} cached, ${job.executionUsage.outputTokens.toLocaleString("en-GB")} output)` : ""}
            {" · "}{job.executionUsage.funding === null ? "Funding unconfirmed" : job.executionUsage.funding === "local" ? "On-device model" : job.executionUsage.funding === "subscription" ? "Subscription" :
              job.executionUsage.costMicros == null ? "API charge unconfirmed" : `$${(job.executionUsage.costMicros / 1_000_000).toFixed(6)} API cost`}
          </p> : null}
          {job.knowledgeRunUsage ? <p className="text-muted-foreground">
            Run total · {(job.knowledgeRunUsage.elapsedMs / 1000).toFixed(1)} s
            {" · "}{job.knowledgeRunUsage.observedTokens == null ? "Observed tokens unreported"
              : `${job.knowledgeRunUsage.observedTokens.toLocaleString("en-GB")} observed tokens`}
            {" · "}{job.knowledgeRunUsage.debitedTokens.toLocaleString("en-GB")} tokens charged against allowance
            {job.knowledgeRunUsage.unreportedAttempts > 0 ? ` · ${job.knowledgeRunUsage.unreportedAttempts} without totals` : ""}
          </p> : null}
          {job.last_error_message && job.status !== "succeeded" && !job.videoAllowance ? <p className={job.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{job.last_error_message}</p> : null}
          {diagnosticResult ? <details className="pt-2"><summary className="cursor-pointer font-medium">Check result</summary><pre className="mt-2 whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{diagnosticResult}</pre></details> : null}
          {job.status === "failed" && canRetryStudioJob(result.access, job) ? <JobActionButton locationId={locationId} jobId={job.id} action="retry" label={job.isPaste ? "Resume from saved section" : undefined} /> : null}
          {!session.actor && job.videoAllowance?.version && job.videoAllowance.jobId === job.id
            ? <VideoAllowanceButton locationId={locationId} recordId={job.videoAllowance.recordId}
                bindingId={job.videoAllowance.bindingId} allowance={job.videoAllowance} path={job.videoAllowance.path} /> : null}
          {canAuthorizeKnowledgePaste(job)
            ? <AuthorizePasteBudgetButton locationId={locationId} jobId={job.id} /> : null}
          {job.status === "queued" || job.status === "running" && job.projectRequester ? <JobActionButton locationId={locationId} jobId={job.id} action="cancel" /> : null}
        </article>; })}
        {!result.jobs.length ? <p className="text-sm text-muted-foreground">No jobs yet.</p> : null}
        <nav className="flex gap-4 text-sm">{page > 0 ? <Link href={`?page=${page - 1}`}>Newer jobs</Link> : null}{result.hasMore ? <Link href={`?page=${page + 1}`}>Older jobs</Link> : null}</nav>
      </section>
    </main>
  );
}
