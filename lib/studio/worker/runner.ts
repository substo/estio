import { readKnowledgeFailureUsage } from "../knowledge-failure-usage";
import { StudioJobError, type StudioJobHandler } from "./handlers";
import { isLightStudioJob, StudioCompletionPending, type ResourceClaimMode, type StudioJob, type StudioQueue } from "./queue";
import { pollDelay } from "../poll-backoff";

export interface StudioWorkerOptions {
  queue: StudioQueue; handlers: Record<string, StudioJobHandler>; workerId: string; release?: string | null;
  report?: { instanceId: string; handlers: string[] };
  concurrency?: number; leaseSeconds?: number; /** Renewal TTL per job kind (long phases that starve the Mac need more than the claim lease). */ leaseSecondsFor?: (job: StudioJob) => number; pollMs?: number; idlePollMaxMs?: number; failurePollMaxMs?: number; heartbeatMs?: number;
  /** Only the device runner opts in, for resource-light jobs. */
  ownerVideoAlongside?: (job: StudioJob) => boolean;
  importKnowledgeAlongside?: (job: StudioJob) => boolean;
  /** One heavy slot shared with local maintenance. An occupied slot can still claim a connection check. */
  resourceAdmission?: {
    acquire(lightOnly?: boolean): { mode: ResourceClaimMode; release(): void };
    /** Give due readiness probes a turn after checking for an interactive question. */
    preferMaintenance?: () => boolean;
    onIdle?: () => void;
  };
  once?: boolean;
  claimWakeSignal?: () => AbortSignal;
  signal: AbortSignal; log?: (event: Record<string, unknown>) => void; sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Test seam for the short final-report retry loop. */ reportSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) return resolve();
  const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", done, { once: true });
});

/** Local media jobs saturate CPU and network for minutes; a longer renewal TTL lets many failed 30 s renewals pass before the Mac gives up. Crash recovery stays bounded by this TTL. */
export const LONG_LEASE_SECONDS = 600;
const longLeaseKinds = new Set(["studio.video_transcribe", "studio.video_assemble", "studio.youtube_search"]);
export const companionLeaseSeconds = (job: Pick<StudioJob, "kind">) => longLeaseKinds.has(job.kind) ? LONG_LEASE_SECONDS : 120;

/** Run one claimed job: keep its lease alive, then record success or a classified failure. */
export async function runStudioJob(job: StudioJob, options: Pick<StudioWorkerOptions, "queue" | "handlers" | "workerId" | "leaseSeconds" | "log" | "reportSleep" | "leaseSecondsFor">) {
  const { queue, workerId, log = () => {} } = options;
  // Claim uses the short lease so a crashed Mac is noticed quickly; the first renewal moves a long-running kind to its own TTL.
  const leaseSeconds = options.leaseSecondsFor?.(job) ?? options.leaseSeconds ?? 120;
  const renewEveryMs = Math.min(30_000, Math.max(1000, leaseSeconds * 1000 / 3));
  const retryEveryMs = Math.min(2000, Math.max(500, leaseSeconds * 1000 / 6));
  let lostReason = "deadline_expired"; let lastFailureLog = 0;
  const controller = new AbortController();
  // Fail closed on transport errors, and abort even if a renewal hangs forever.
  let finished = false;
  let deadline: ReturnType<typeof setTimeout>;
  let renewal: ReturnType<typeof setTimeout>;
  const lost = () => log({ event: "job_lease_lost", jobId: job.id, kind: job.kind, reason: lostReason, leaseSeconds });
  const armDeadline = (ms: number) => {
    clearTimeout(deadline);
    if (!Number.isFinite(ms) || ms <= 0) { controller.abort(); return; }
    deadline = setTimeout(() => controller.abort(), ms);
  };
  armDeadline(Math.min(leaseSeconds * 1000, job.lease_expires_at ? Date.parse(job.lease_expires_at) - Date.now() : Infinity));
  const renew = async () => {
    const requestedAt = Date.now();
    try {
      const held = await queue.extend(job.id, workerId, leaseSeconds, job.lease_token);
      if (finished || controller.signal.aborted) return;
      if (!held) { lostReason = "extend_refused"; controller.abort(); return; }
      // Count from request start, never from the delayed response arrival.
      armDeadline(requestedAt + leaseSeconds * 1000 - Date.now());
      renewal = setTimeout(renew, renewEveryMs);
    } catch (error) {
      // A transient transport error (502, timeout) must not kill a long render: retry until the lease deadline passes, which aborts on its own.
      if (finished || controller.signal.aborted) return;
      if (Date.now() - lastFailureLog >= 30_000) {
        lastFailureLog = Date.now();
        // Fixed device call codes only (device_extend_failed); never server text.
        const reason = error instanceof Error && /^device_[a-z0-9_]+_failed$/.test(error.message) ? error.message : "extend_error";
        const kind = (error as { kind?: unknown } | null)?.kind;
        log({ event: "lease_extend_failed", jobId: job.id, kind: job.kind, reason, ...(typeof kind === "string" ? { failure: kind } : {}), msSinceRequest: Date.now() - requestedAt });
      }
      renewal = setTimeout(renew, retryEveryMs);
    }
  };
  renewal = setTimeout(renew, renewEveryMs);
  let result: Record<string, unknown> | undefined;
  try {
    if (controller.signal.aborted || !job.lease_token) { lost(); return; }
    const handler = options.handlers[job.kind];
    if (!handler) throw new StudioJobError("unknown_job_kind", "This job type is not supported by the worker.", false);
    result = await handler(job, { signal: controller.signal, workerId });
    if (controller.signal.aborted) { lost(); return; }
    const completingAt = performance.now();
    const recorded = await queue.complete(job.id, workerId, result, job.lease_token);
    log({ event: recorded ? "job_succeeded" : "job_lease_lost", ...(recorded ? {} : { reason: "complete_refused" }), jobId: job.id, kind: job.kind, completionMs: Math.round(performance.now() - completingAt) });
  } catch (error) {
    if (error instanceof StudioCompletionPending) {
      log({ event: "job_completion_pending", jobId: job.id, kind: job.kind });
      return;
    }
    if (controller.signal.aborted) { lost(); return; }
    const sqlCode = (error as { code?: unknown } | null)?.code;
    const budgetStop = job.kind === "studio.knowledge_synthesize" && typeof sqlCode === "string"
      ? synthesisBudgetStops[sqlCode] : undefined;
    const knowledgeUsage = job.kind === "studio.knowledge_agent"
      ? (error instanceof StudioJobError ? error.knowledgeUsage : undefined)
        ?? (result?.knowledgeAgent === true ? readKnowledgeFailureUsage(result) : undefined)
      : undefined;
    const failure = budgetStop ?? (error instanceof StudioJobError
      ? { code: error.code, message: error.message, retryable: error.retryable, retryAfterSeconds: error.retryAfterSeconds, ...(error.stage ? { stage: error.stage } : {}) }
      : { code: "unexpected_error", message: "The worker hit an unexpected error. It will retry.", retryable: true });
    let outcome = "report_failed";
    const reportSleep = options.reportSleep ?? defaultSleep;
    for (let attempt = 0; !controller.signal.aborted; attempt += 1) {
      try { outcome = await queue.fail(job.id, workerId, { ...failure, ...(knowledgeUsage && { knowledgeUsage }) }, job.lease_token); break; }
      catch {
        const delay = Math.min(10_000, 1000 * 2 ** attempt);
        log({ event: "job_report_retry", jobId: job.id, kind: job.kind, attempt: attempt + 1, delayMs: delay });
        await reportSleep(delay, controller.signal);
      }
    }
    // Report structured stages and fixed device call codes without logging provider or browser messages.
    const stage = error instanceof StudioJobError ? error.stage
      : error instanceof Error && /^device_[a-z0-9_]+_failed$/.test(error.message) ? error.message
      : error instanceof Error ? error.name : "unknown";
    const issueCodes = error instanceof StudioJobError ? error.issueCodes : undefined;
    const issuePaths = error instanceof StudioJobError && error.issuePaths?.length ? error.issuePaths : undefined;
    log({ event: outcome === "deferred" ? "job_deferred" : "job_failed", jobId: job.id, kind: job.kind, code: failure.code, outcome,
      ...(stage ? { stage } : {}), ...(issueCodes ? { issueCodes } : {}), ...(issuePaths ? { issuePaths } : {}) });
  } finally { finished = true; clearTimeout(renewal); clearTimeout(deadline!); }
}

const synthesisBudgetStops: Record<string, { code: string; message: string; retryable: false }> = {
  KA009: { code: "knowledge_time_limit", message: "Knowledge synthesis reached its time allowance before publication.", retryable: false },
  KA010: { code: "knowledge_token_limit", message: "Knowledge synthesis exceeded its token allowance before publication.", retryable: false },
  KA013: { code: "knowledge_paid_limit", message: "The synthesis charge exceeds the Knowledge limit. Review the paid outcome in Jobs.", retryable: false },
};

/** Poll, claim up to `concurrency` jobs, and drain cleanly when `signal` aborts. */
export async function runStudioWorker(options: StudioWorkerOptions): Promise<void> {
  const { queue, workerId, signal, log = () => {} } = options;
  const concurrency = options.concurrency ?? 2;
  const leaseSeconds = options.leaseSeconds ?? 120;
  // Fast while jobs arrive; an idle or failing queue is polled less and less often.
  const pollMs = options.pollMs ?? 5000;
  const idlePollMaxMs = Math.max(pollMs, options.idlePollMaxMs ?? 30_000);
  const failurePollMaxMs = Math.max(pollMs, options.failurePollMaxMs ?? 300_000);
  // Within WORKER_ONLINE_SECONDS (90s) twice, so one slow pulse never looks offline.
  const heartbeatMs = options.heartbeatMs ?? 45_000;
  const sleep = options.sleep ?? defaultSleep;
  const startedAt = new Date();
  const running = new Map<Promise<void>, StudioJob>();
  let heartbeatConfirmed = false;
  let claimHealthy = false;
  let pulse: Promise<void> | null = null;
  let idleStreak = 0, failureStreak = 0;
  const heartbeat = (draining = false, required = false): Promise<void> => {
    if (pulse) return pulse;
    pulse = queue.heartbeat(workerId, options.release ?? null, startedAt,
      options.report ? { ...options.report, healthy: claimHealthy && !draining, draining } : undefined)
      .then(() => { heartbeatConfirmed = true; }, (error: unknown) => {
        heartbeatConfirmed = false;
        log({ event: "heartbeat_failed" });
        if (required) throw error;
      })
      .finally(() => { pulse = null; });
    return pulse;
  };
  await heartbeat(false, options.once);
  // Independent of job-slot saturation: long paid calls must not hide a live worker.
  const heartbeatTimer = setInterval(() => { if (!signal.aborted) void heartbeat(); }, heartbeatMs);
  try {
    while (!signal.aborted) {
      const wake = options.claimWakeSignal?.();
      let claimed: StudioJob[] = [];
      const current = running.size === 1 ? running.values().next().value : undefined;
      const admission = options.resourceAdmission;
      const alongside = !admission && current && (options.importKnowledgeAlongside?.(current) ? "importKnowledge" : options.ownerVideoAlongside?.(current) || undefined);
      const lightAlongside = admission && current && !isLightStudioJob(current);
      if (heartbeatConfirmed && (running.size < concurrency || alongside || lightAlongside)) {
        const permit = admission?.acquire(running.size > 0);
        const mode = permit?.mode === "normal" && admission?.preferMaintenance?.() ? "interactive" : permit?.mode;
        let claimSucceeded = false;
        claimed = await queue.claim(workerId, admission || alongside ? 1 : concurrency - running.size, leaseSeconds, mode ?? (alongside || undefined)).then(jobs => { claimSucceeded = true; return jobs; }, (error: unknown) => {
          const kind = (error as { kind?: unknown } | null)?.kind, status = (error as { status?: unknown } | null)?.status;
          log({ event: "claim_failed", reason: error instanceof Error && /^device_[a-z0-9_]+_failed$/.test(error.message) ? error.message : "claim_error",
            ...(typeof kind === "string" ? { failure: kind } : {}), ...(typeof status === "number" ? { status } : {}), failureStreak: failureStreak + 1 });
          if (options.once) { permit?.release(); throw error; }
          return [];
        });
        const heavyClaim = claimed.some(job => !isLightStudioJob(job));
        if (!heavyClaim) permit?.release();
        if (!claimSucceeded) failureStreak += 1;
        else { failureStreak = 0; idleStreak = claimed.length ? 0 : idleStreak + 1; }
        const changed = claimHealthy !== claimSucceeded;
        claimHealthy = claimSucceeded;
        if (changed) await heartbeat();
        // Drain an already-confirmed claim even if shutdown arrived while its response was in flight.
        for (const job of claimed) {
          const task = runStudioJob(job, { ...options, leaseSeconds }).finally(() => {
            if (!isLightStudioJob(job)) permit?.release();
            running.delete(task);
          });
          running.set(task, job);
        }
        if (!options.once && claimSucceeded && !claimed.length && permit?.mode === "normal" &&
            !signal.aborted && queue.canRunMaintenance?.()) admission?.onIdle?.();
      }
      if (options.once) {
        await Promise.allSettled(running.keys());
        log({ event: "companion_once_complete", claimed: claimed.length });
        break;
      }
      if (running.size >= concurrency) await Promise.race([...running.keys(), sleep(pollMs, signal)]);
      else if (!claimed.length) {
        const delay = failureStreak ? pollDelay(failureStreak, pollMs, failurePollMaxMs) : pollDelay(idleStreak - 1, pollMs, idlePollMaxMs);
        // A completing job can enqueue a dependent job even when a free slot found nothing.
        if (failureStreak) await sleep(delay, signal);
        else {
          const wait = new AbortController();
          const idleSignal = AbortSignal.any([signal, wait.signal, ...(wake ? [wake] : [])]);
          try { await Promise.race([...running.keys(), sleep(delay, idleSignal)]); }
          finally { wait.abort(); }
        }
      }
    }
  } finally {
    clearInterval(heartbeatTimer);
    // Serialize the final report behind any in-flight pulse. SQL makes draining terminal for this process identity.
    if (pulse) await pulse;
    await heartbeat(true);
    log({ event: "worker_draining", running: running.size });
    await Promise.allSettled(running.keys());
  }
}
