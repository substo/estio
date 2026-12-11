import { StudioJobError, type StudioJobHandler } from "./handlers";
import type { StudioJob, StudioQueue } from "./queue";
import { pollDelay } from "../poll-backoff";

export interface StudioWorkerOptions {
  queue: StudioQueue; handlers: Record<string, StudioJobHandler>; workerId: string; release?: string | null;
  report?: { instanceId: string; handlers: string[] };
  concurrency?: number; leaseSeconds?: number; pollMs?: number; idlePollMaxMs?: number; failurePollMaxMs?: number; heartbeatMs?: number;
  /** Only the device runner opts in, for resource-light jobs. */
  ownerVideoAlongside?: (job: StudioJob) => boolean;
  importKnowledgeAlongside?: (job: StudioJob) => boolean;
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

/** Run one claimed job: keep its lease alive, then record success or a classified failure. */
export async function runStudioJob(job: StudioJob, options: Pick<StudioWorkerOptions, "queue" | "handlers" | "workerId" | "leaseSeconds" | "log" | "reportSleep">) {
  const { queue, workerId, log = () => {} } = options;
  const leaseSeconds = options.leaseSeconds ?? 120;
  const controller = new AbortController();
  // Fail closed on transport errors, and abort even if a renewal hangs forever.
  let finished = false;
  let deadline: ReturnType<typeof setTimeout>;
  let renewal: ReturnType<typeof setTimeout>;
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
      if (!held) { controller.abort(); return; }
      // Count from request start, never from the delayed response arrival.
      armDeadline(requestedAt + leaseSeconds * 1000 - Date.now());
      renewal = setTimeout(renew, Math.max(1000, leaseSeconds * 1000 / 3));
    } catch {
      // A transient transport error (502, timeout) must not kill a long render: retry until the lease deadline passes, which aborts on its own.
      if (finished || controller.signal.aborted) return;
      renewal = setTimeout(renew, Math.min(5000, Math.max(1000, leaseSeconds * 1000 / 6)));
    }
  };
  renewal = setTimeout(renew, Math.max(1000, leaseSeconds * 1000 / 3));
  try {
    if (controller.signal.aborted || !job.lease_token) { log({ event: "job_lease_lost", jobId: job.id, kind: job.kind }); return; }
    const handler = options.handlers[job.kind];
    if (!handler) throw new StudioJobError("unknown_job_kind", "This job type is not supported by the worker.", false);
    const result = await handler(job, { signal: controller.signal, workerId });
    if (controller.signal.aborted) { log({ event: "job_lease_lost", jobId: job.id, kind: job.kind }); return; }
    const completingAt = performance.now();
    const recorded = await queue.complete(job.id, workerId, result, job.lease_token);
    log({ event: recorded ? "job_succeeded" : "job_lease_lost", jobId: job.id, kind: job.kind, completionMs: Math.round(performance.now() - completingAt) });
  } catch (error) {
    if (controller.signal.aborted) { log({ event: "job_lease_lost", jobId: job.id, kind: job.kind }); return; }
    const failure = error instanceof StudioJobError
      ? { code: error.code, message: error.message, retryable: error.retryable, retryAfterSeconds: error.retryAfterSeconds, ...(error.stage ? { stage: error.stage } : {}) }
      : { code: "unexpected_error", message: "The worker hit an unexpected error. It will retry.", retryable: true };
    let outcome = "report_failed";
    const reportSleep = options.reportSleep ?? defaultSleep;
    for (let attempt = 0; !controller.signal.aborted; attempt += 1) {
      try { outcome = await queue.fail(job.id, workerId, failure, job.lease_token); break; }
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
    log({ event: "job_failed", jobId: job.id, kind: job.kind, code: failure.code, outcome,
      ...(stage ? { stage } : {}), ...(issueCodes ? { issueCodes } : {}), ...(issuePaths ? { issuePaths } : {}) });
  } finally { finished = true; clearTimeout(renewal); clearTimeout(deadline!); }
}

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
  const heartbeat = (draining = false): Promise<void> => {
    if (pulse) return pulse;
    pulse = queue.heartbeat(workerId, options.release ?? null, startedAt,
      options.report ? { ...options.report, healthy: claimHealthy && !draining, draining } : undefined)
      .then(() => { heartbeatConfirmed = true; }, () => { heartbeatConfirmed = false; log({ event: "heartbeat_failed" }); })
      .finally(() => { pulse = null; });
    return pulse;
  };
  await heartbeat();
  // Independent of job-slot saturation: long paid calls must not hide a live worker.
  const heartbeatTimer = setInterval(() => { if (!signal.aborted) void heartbeat(); }, heartbeatMs);
  try {
    while (!signal.aborted) {
      const wake = options.claimWakeSignal?.();
      let claimed: StudioJob[] = [];
      const current = running.size === 1 ? running.values().next().value : undefined;
      const alongside = current && (options.importKnowledgeAlongside?.(current) ? "importKnowledge" : options.ownerVideoAlongside?.(current) || undefined);
      if (heartbeatConfirmed && (running.size < concurrency || alongside)) {
        let claimSucceeded = false;
        claimed = await queue.claim(workerId, alongside ? 1 : concurrency - running.size, leaseSeconds, alongside).then(jobs => { claimSucceeded = true; return jobs; }, () => {
          log({ event: "claim_failed" }); return [];
        });
        if (!claimSucceeded) failureStreak += 1;
        else { failureStreak = 0; idleStreak = claimed.length ? 0 : idleStreak + 1; }
        const changed = claimHealthy !== claimSucceeded;
        claimHealthy = claimSucceeded;
        if (changed) await heartbeat();
        // Drain an already-confirmed claim even if shutdown arrived while its response was in flight.
        for (const job of claimed) {
          const task = runStudioJob(job, { ...options, leaseSeconds }).finally(() => running.delete(task));
          running.set(task, job);
        }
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
