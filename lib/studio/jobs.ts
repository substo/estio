import { Prisma } from "@prisma/client";
import { studioDb } from "@/lib/studio/studio-db";
import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getStudioAccess, type StudioAccess } from "./access";
import { canManageStudioAi } from "./ai-settings-policy";
import { canResumeKnowledgePaste } from "./knowledge-job-status";
import type { VideoAllowance } from "./video-destination-policy";
import { isKnowledgeId } from "./knowledge-policy";

export interface StudioExecutionUsage {
  provider: string | null;
  model: string | null;
  funding: "local" | "subscription" | "api" | null;
  elapsedMs: number | null;
  tokens: number | null;
  inputTokens?: number | null;
  cachedTokens?: number | null;
  outputTokens?: number | null;
  costMicros: number | null;
}
export interface StudioJobRow {
  id: string; kind: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "dead";
  attempts: number; max_attempts: number; run_after: string; last_error_code: string | null; last_error_message: string | null;
  created_at: string; finished_at: string | null;
  execution_target: "hosted" | "device"; device_id: string | null; result: unknown;
  device: { revoked_at: string | null } | null;
  executionUsage?: StudioExecutionUsage | null;
  knowledgeRunUsage?: { debitedTokens: number; observedTokens: number | null; elapsedMs: number; unreportedAttempts: number } | null;
  isPaste: boolean;
  projectRequester: boolean;
  pasteRequester: boolean;
  pasteWait?: "authority" | "ready" | "provider" | "mac" | "local_model" | "resources" | null;
  pasteProgress?: { done: number; total: number } | null;
  leaseExpired?: boolean;
  budgetExhausted: boolean;
  videoComparison?: boolean;
  videoAllowance?: (VideoAllowance & { recordId: string; bindingId: string; path: string }) | null;
  paidSynthesisAttempt?: boolean;
}
/** Device retries consume the paired manager's subscription authority. */
export function canRetryStudioJob(access: StudioAccess, job: Pick<StudioJobRow, "execution_target" | "device" | "isPaste" | "pasteRequester" | "budgetExhausted" | "paidSynthesisAttempt">) {
  if (job.isPaste) return canResumeKnowledgePaste(job);
  if (job.budgetExhausted || job.paidSynthesisAttempt) return false;
  return job.execution_target === "hosted" || (canManageStudioAi(access)
    && job.device !== null && job.device.revoked_at === null);
}

/** A worker seen within this window is considered online. */
export const WORKER_ONLINE_SECONDS = 90;

/** Render only the diagnostic protocol, never arbitrary provider output or other job results. */
export function studioDiagnosticDisplayResult(kind: string, value: unknown): string | null {
  if (kind !== "studio.diagnostic" || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  if (typeof raw.ok === "boolean") safe.ok = raw.ok;
  if (typeof raw.workerId === "string" && /^[A-Za-z0-9:._-]{1,100}$/.test(raw.workerId)) safe.workerId = raw.workerId;
  if (typeof raw.checkedAt === "string" && /^\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?$/.test(raw.checkedAt) && raw.checkedAt.length <= 40 && Number.isFinite(Date.parse(raw.checkedAt))) safe.checkedAt = raw.checkedAt;
  if (raw.provider === "codex" || raw.provider === "claude") safe.provider = raw.provider;
  if (typeof raw.model === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(raw.model)) safe.model = raw.model;
  if (raw.summary === "Studio Mac connection works") safe.summary = raw.summary;
  if (typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) && raw.durationMs >= 0 && raw.durationMs <= 300_000) safe.durationMs = raw.durationMs;
  return Object.keys(safe).length ? JSON.stringify(safe, null, 2) : null;
}

export async function listStudioJobs(locationId: string, page = 0, focus?: string) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const focusId = focus && isKnowledgeId(focus) ? focus : null;
  const [jobs, workers] = await Promise.all([
    studioDb.rows<StudioJobRow>(Prisma.sql`
      with page as (
        select * from studio.studio_jobs where location_id=${access.locationId} and kind not in ('studio.reply_setup','studio.reply_draft') and not knowledge_subject_binned
        order by (id IS NOT DISTINCT FROM ${focusId}::uuid) desc,created_at desc,id asc limit 26 offset ${page * 25}
      )
      select t.id,t.kind,t.status,t.attempts,t.max_attempts,t.run_after,t.last_error_code,t.last_error_message,
        t.created_at,t.finished_at,t.execution_target,t.device_id,t.result,
        coalesce(t.status='running' AND t.lease_expires_at<=clock_timestamp(),false) AS "leaseExpired",
        CASE WHEN t.payload ? 'videoDestinationId'
          THEN video.allowance IS NOT NULL OR coalesce(t.last_error_code='knowledge_budget_exhausted',false)
          ELSE coalesce(t.knowledge_ms_left=0 OR t.knowledge_tokens_left=0,false) END AS "budgetExhausted",
        t.payload ? 'videoDestinationId' AS "videoComparison",video.allowance AS "videoAllowance",
        CASE WHEN t.kind='studio.knowledge_synthesize'
          THEN studio.studio_synthesis_needs_review(t.location_id,NULL,t.id) ELSE false END AS "paidSynthesisAttempt",
        coalesce(t.payload ? 'projectAccess' AND t.created_by_clerk_user_id=${access.userId},false) AS "projectRequester",
        t.payload ? 'pasteSubmissionId' AS "isPaste",
        coalesce(t.payload ? 'pasteSubmissionId' AND t.created_by_clerk_user_id=${access.userId},false) AS "pasteRequester",
        CASE WHEN t.payload ? 'pasteSubmissionId' AND (t.status='queued' OR t.status='running' AND t.lease_expires_at<=clock_timestamp())
          THEN studio.studio_paste_job_wait(t.location_id,t.id) END AS "pasteWait",
        (SELECT jsonb_build_object('done',r.next_ordinal,'total',(SELECT count(*) FROM studio.studio_knowledge_paste_units u
            WHERE (u.location_id,u.version_id)=(r.location_id,r.version_id)))
          FROM studio.studio_knowledge_paste_runs r
          WHERE (r.location_id,r.job_id)=(t.location_id,t.id)) AS "pasteProgress",
        CASE WHEN t.kind IN ('studio.knowledge_agent','studio.knowledge_synthesize') THEN (
          SELECT jsonb_build_object('elapsedMs',sum(u.elapsed_ms),
            'debitedTokens',sum(coalesce(u.failed_token_debit,u.input_tokens::bigint+u.output_tokens,u.token_allowance)),
            'observedTokens',sum(CASE WHEN u.token_allowance=0 AND u.completion_hash IS NOT NULL THEN 0
              ELSE u.input_tokens::bigint+u.output_tokens END),
            'unreportedAttempts',count(*) FILTER (WHERE (u.input_tokens IS NULL OR u.output_tokens IS NULL)
              AND NOT (u.token_allowance=0 AND u.completion_hash IS NOT NULL)))
          FROM studio.studio_knowledge_run_usage u WHERE (u.location_id,u.job_id)=(t.location_id,t.id) AND u.elapsed_ms IS NOT NULL
          HAVING count(*)>0
        ) END AS "knowledgeRunUsage",
        (select jsonb_build_object('revoked_at',d.revoked_at) from studio.studio_devices d
          where d.id=t.device_id and d.location_id=t.location_id) as device,
        coalesce(native.usage,paid.usage,
          case when t.kind='studio.knowledge_synthesize' and t.result ? 'executionUsage' then
            (t.result->'executionUsage')||'{"funding":"subscription","costMicros":null}'::jsonb end) as "executionUsage"
      from page t
      left join lateral (select studio.studio_video_job_allowance_status(t::studio.studio_jobs,${access.app},${access.userId}) AS allowance) video
        on t.payload ? 'videoDestinationId'
      left join lateral (
        select jsonb_build_object('provider',u.provider,'model',u.model,'funding',CASE WHEN u.provider='ollama' THEN 'local' WHEN u.provider IN ('codex','claude') THEN 'subscription' END,
          'elapsedMs',u.elapsed_ms,'tokens',u.input_tokens::bigint+u.output_tokens,
          'inputTokens',u.input_tokens,'cachedTokens',u.cached_tokens,'outputTokens',u.output_tokens,'costMicros',null) as usage
        from studio.studio_knowledge_run_usage u where u.location_id=t.location_id and u.job_id=t.id and u.elapsed_ms is not null
        order by u.started_at desc limit 1
      ) native on t.kind='studio.knowledge_agent'
      left join lateral (
        select jsonb_build_object('provider',u.provider,'model',coalesce(u.model,t.result#>>'{executionUsage,model}'),'funding','api',
          'elapsedMs',coalesce(u.route->'elapsedMs',to_jsonb(round(extract(epoch from (u.settled_at-u.reserved_at))*1000))),
          'tokens',u.input_tokens+u.output_tokens,'costMicros',u.cost_micros) as usage
        from studio.studio_ai_usage u where u.location_id=t.location_id and u.status in ('reserved','settled')
          and (u.dispatch_key=t.id and u.operation='crm.knowledge_synthesis' or u.id=(
            select a.usage_id from studio.studio_ai_attempts a
            where a.location_id=t.location_id and a.job_id=t.id and a.status<>'rejected' order by a.created_at desc limit 1))
        order by u.reserved_at desc limit 1
      ) paid on native.usage is null
      order by (t.id IS NOT DISTINCT FROM ${focusId}::uuid) desc,t.created_at desc,t.id asc`),
    studioDb.rows<{ seen_at: string }>(Prisma.sql`select seen_at from studio.studio_worker_heartbeats t order by seen_at desc limit 1`),
  ]);
  const lastSeen = workers[0]?.seen_at ?? null;
  return { access, jobs: jobs.slice(0, 25), hasMore: jobs.length > 25, workerLastSeen: lastSeen,
    workerOnline: lastSeen !== null && Date.now() - Date.parse(lastSeen) < WORKER_ONLINE_SECONDS * 1000 };
}

async function requireMember(locationId: string) {
  const access = await getStudioAccess(locationId);
  if (!access || (await auth()).actor) throw new Error("Job actions require your own authorized account.");
  return access;
}

export async function studioJobAction(locationId: string, jobId: string, action: "retry" | "cancel") {
  const access = await requireMember(locationId);
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw new Error("Invalid job.");
  if (action === "retry") {
    const jobs = await studioDb.rows<Pick<StudioJobRow, "execution_target" | "device" | "isPaste" | "pasteRequester" | "budgetExhausted" | "paidSynthesisAttempt">>(Prisma.sql`
      select execution_target,
        t.payload ? 'pasteSubmissionId' AS "isPaste",
        coalesce(t.payload ? 'pasteSubmissionId' AND t.created_by_clerk_user_id=${access.userId},false) AS "pasteRequester",
        CASE WHEN t.payload ? 'videoDestinationId'
          THEN studio.studio_video_job_allowance_status(t,${access.app},${access.userId}) IS NOT NULL
          ELSE coalesce(t.knowledge_ms_left=0 OR t.knowledge_tokens_left=0,false) END AS "budgetExhausted",
        CASE WHEN t.kind='studio.knowledge_synthesize'
          THEN studio.studio_synthesis_needs_review(t.location_id,NULL,t.id) ELSE false END AS "paidSynthesisAttempt",
        (select jsonb_build_object('revoked_at', d.revoked_at) from studio.studio_devices d
          where d.id=t.device_id and d.location_id=t.location_id) as device
      from studio.studio_jobs t where location_id=${access.locationId} and id=${jobId}::uuid and kind not in ('studio.reply_setup','studio.reply_draft') and not knowledge_subject_binned`);
    const job = jobs[0];
    if (!job) throw new Error("Job not found.");
    if (!canRetryStudioJob(access, job)) {
      if (job.paidSynthesisAttempt) throw new Error("Review this paid synthesis in Jobs before starting a replacement.");
      if (job.budgetExhausted) throw new Error("This Knowledge run used its allowance.");
      if (job.isPaste) throw new Error("Only the requester can resume this Knowledge paste.");
      throw new Error("A Business admin and an active paired Mac are required to retry this job.");
    }
  }
  return studioDb.call("studio_member_job_action", {
    p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId, p_job_id: jobId, p_action: action });
}

export async function authorizeKnowledgePasteBudget(locationId: string, jobId: string, requestId: string) {
  const access = await requireMember(locationId);
  if (!isKnowledgeId(jobId) || !isKnowledgeId(requestId)) throw new Error("Invalid job or request.");
  return studioDb.call("studio_authorize_knowledge_paste_budget", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_job: jobId, p_request: requestId,
  });
}

/** Queue a no-cost worker check; repeated clicks within a minute reuse one job. */
export async function enqueueStudioWorkerCheck(locationId: string) {
  const access = await requireMember(locationId);
  const minute = Math.floor(Date.now() / 60_000);
  return studioDb.call("studio_enqueue_job", {
    p_location_id: access.locationId, p_kind: "studio.diagnostic", p_payload: {}, p_idempotency_key: `diagnostic:${access.userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100)}:${minute}`,
    p_created_by: access.userId, p_max_attempts: 3 });
}
