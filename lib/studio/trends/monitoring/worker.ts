/**
 * Studio Trends phase 3: the hosted worker handler for `studio.trends_monitor`.
 *
 * One job = one bounded page of one monitor run. The payload holds ids only (run and monitor); nothing else crosses the queue.
 *
 *   begin_run (lease fence) -> authorize pre_external grants as the starting admin -> credentials -> ONE adapter page
 *   -> recheck every grant -> commit_page (page, cursor, contenders and observations in one SQL transaction)
 *
 * Rules this file keeps:
 * - Default deny. Only the authority issues a grant; a thrown or unavailable check is "unconfirmed" (retry later), never a revocation.
 * - No provider request before `authorize(stage "pre_external")`, none after the lease is lost, none without credentials.
 * - Idempotent retries: `already_committed` (the run or the cursor version) returns success without a write.
 * - SQL owns scheduling: a failure goes to `studio_trends_fail_run` (backoff, pause, budget settlement); the job then ends as a
 *   recorded failure, because the run is closed and the monitor's next run is a new run with a new job.
 * - Monitoring stores observations and their permitted same-page metadata. It starts no Library import, media processing or model call.
 */
import { Prisma } from "@prisma/client";
import { createTrendsAuthority, type TrendsAuthority } from "../authority";
import { isIssuedGrant } from "../capability-policy";
import type { StudioDb } from "../../db";
import { StudioDbError } from "../../db";
import { StudioJobError, type StudioJobHandler } from "../../worker/handlers";
import type { StudioJob } from "../../worker/queue";
import { prismaActorSource, type TrendsActorPrisma } from "../actor";
import { defaultConnectionSource } from "../connection-sources";
import type { CapabilityGrant, TrendsPlatform } from "../contract";
import type { TrendsFetcher } from "../http/read-only-fetch";
import { combinedOptInSource, envOptInSource, studioOptInSource } from "../opt-in";
import { grantRequirements, mergeNotifiedVideoIds, MONITOR_ADAPTERS, scheduledGrantRequirements, type GrantRequirement, type RunRequirements } from "./adapters";
import { budgetProviderOf, dueSelectionFor, parseStoppedProviders } from "./budget";
import { resolveMonitorCredentials, type MonitorCredentials } from "./credentials";
import { classifyMonitorError, failRunArgs, MonitorAdapterError, MonitorRunError, type MonitorFailure } from "./errors";
import { authorizeRequirements, recheckGrants, type AuthorizeOptions, type GateTarget } from "./gate";
import { selectDueIds } from "./planner";
import { parseMonitorRunInput, toCommitArgs, type MonitorAdapter, type MonitorAdapterDeps, type MonitorPageRequest, type MonitorRunInput } from "./types";

export const TRENDS_MONITOR_JOB_KIND = "studio.trends_monitor";

export interface TrendsMonitorDeps {
  db: StudioDb;
  authority: TrendsAuthority;
  /** Resolve the credential for a run (after the grants were issued). */
  credentials: (monitor: MonitorRunInput, requirements: RunRequirements, fetcher: typeof fetch) => Promise<MonitorCredentials>;
  providerStopped?: (provider: ReturnType<typeof budgetProviderOf>) => boolean;
  /** The provider fetcher. The connector wraps it in the read-only fetch (fixed hosts, GET only, no redirects). */
  fetcher: TrendsFetcher;
  adapters?: Readonly<Record<TrendsPlatform, MonitorAdapter>>;
  now?: () => Date;
  /** YouTube video ids of WebSub notifications not yet processed for a monitor. Defaults to a read of the notifications table. */
  pendingVideoIds?: (monitor: MonitorRunInput) => Promise<string[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sqlCode = (error: unknown): string | undefined => (error instanceof StudioDbError ? error.code : undefined);
const FIXED_MESSAGES: Record<string, string> = {
  rate_limited: "The provider asked Studio to wait. The monitor will try again later.",
  transient: "The provider or a dependency was unavailable. The monitor will try again later.",
  auth: "The connection or key for this monitor needs attention. The monitor is paused.",
  permission: "This monitor is not permitted to read this account. The monitor is paused.",
  not_found: "The watched account was not found. The monitor is paused.",
  invalid: "The provider answer could not be used. The monitor will try again at its next time.",
  authority_changed: "Permission to read changed during the run. Nothing was stored.",
  budget_exhausted: "The daily call budget is spent. The monitor waits for the next day.",
  authority_lost: "The monitor or its admin no longer has authority. Nothing was stored.",
  consent_changed: "The monitor's consent or connection changed. Nothing was stored.",
};

const lease = (): StudioJobError => new StudioJobError("worker_lease_lost", "The worker lost its lease.", true);

/** The failure a denied or unconfirmed gate stands for. */
function gateFailure(outcome: { action: "unconfirmed" | "cancel" | "pause"; reason: string }, calls: number): MonitorFailure {
  if (outcome.action === "unconfirmed") return { code: "transient", retryable: true, retryAfterSeconds: null, pauseReason: null, calls, reason: "authority_unconfirmed" };
  if (outcome.reason === "consent_changed") return { code: "permission", retryable: false, retryAfterSeconds: null, pauseReason: outcome.reason, calls, reason: outcome.reason };
  if (outcome.action === "cancel") return { code: "authority_changed", retryable: false, retryAfterSeconds: null, pauseReason: null, calls, reason: outcome.reason };
  return { code: "permission", retryable: false, retryAfterSeconds: null, pauseReason: outcome.reason, calls, reason: outcome.reason };
}

export function createTrendsMonitorHandler(deps: TrendsMonitorDeps): StudioJobHandler {
  const adapters = deps.adapters ?? MONITOR_ADAPTERS;
  const now = deps.now ?? (() => new Date());
  return async (job: StudioJob, context) => {
    const runId = String(job.payload.runId ?? "");
    const monitorId = String(job.payload.monitorId ?? "");
    if (job.kind !== TRENDS_MONITOR_JOB_KIND || typeof job.payload.runId !== "string" || typeof job.payload.monitorId !== "string" || Object.keys(job.payload).length !== 2 || !UUID.test(runId) || !UUID.test(monitorId)) throw new StudioJobError("invalid_job_payload", "This monitoring job is invalid.", false);
    const fence = { p_location: job.location_id, p_run: runId, p_job: job.id, p_worker: context.workerId, p_lease: job.lease_token };
    const active = () => { if (context.signal.aborted) throw lease(); };

    /** Record a failure in SQL, then end the job. A failure that cannot be recorded leaves the run open and the job retryable. */
    const failRun = async (failure: MonitorFailure): Promise<never> => {
      active();
      let outcome: string | undefined;
      try {
        outcome = (await deps.db.call<{ outcome?: string }>("studio_trends_fail_run", { ...fence, ...failRunArgs(failure) }))?.outcome;
      } catch (error) {
        if (sqlCode(error) === "40001") throw lease();
        throw new StudioJobError("trends_failure_unrecorded", "The failure could not be recorded. The job will try again.", true, 60);
      }
      if (outcome === "already_committed") throw new CommittedSignal();
      if (outcome !== "failed" && outcome !== "already_closed") throw new StudioJobError("trends_failure_unrecorded", "The failure could not be confirmed. The job will try again.", true, 60);
      throw new StudioJobError(`trends_${failure.code}`, FIXED_MESSAGES[failure.code] ?? FIXED_MESSAGES.invalid, false);
    };

    try {
      active();
      // 1. Begin: the lease fence, the monitor's consent and connection version, the cursor and the due checks.
      let raw: unknown;
      try { raw = await deps.db.call<unknown>("studio_trends_begin_run", fence); }
      catch (error) {
        const code = sqlCode(error);
        if (code === "40001") throw lease();
        // The run is no longer allowed to proceed (authority, consent, connection, share or status changed). Close it; do not pause here:
        // the SQL fences paused or revoked the monitor when that was the cause.
        if (code === "42501" || code === "TR001" || code === "55000") return await failRun({ code: (code === "TR001" ? "consent_changed" : "authority_lost"), retryable: false, retryAfterSeconds: null, pauseReason: null, calls: 0, reason: "run_fenced" });
        if (code === "P0002" || code === "22023") throw new StudioJobError("trends_run_missing", "This monitoring run no longer exists.", false);
        throw new StudioJobError("trends_database_unavailable", "The monitoring database was unavailable. The job will try again.", true, 60);
      }
      if ((raw as { outcome?: string } | null)?.outcome === "already_committed") return { runId, outcome: "already_committed" };
      const monitor = parseMonitorRunInput(raw);
      if (!monitor || monitor.runId !== runId || monitor.monitorId !== monitorId) return await failRun({ code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: 0, reason: "run_input_invalid" });
      active();

      // 2. The grants, as the starting admin, immediately before any provider call.
      let requirements: RunRequirements;
      try { requirements = grantRequirements(monitor); }
      catch (error) { return await failRun(classifyMonitorError(error, { platform: monitor.platform })); }
      const target: GateTarget = { app: monitor.app, locationId: job.location_id, userId: monitor.startedBy, platform: monitor.platform, connectionId: monitor.connectionId };
      const grantNeeds = scheduledGrantRequirements(requirements).filter(need => need.need === "required" || monitor.reservedCalls > 1);
      const options: AuthorizeOptions = {
        stage: "pre_external", monitorFields: monitor.fields, consent: monitor, credential: requirements.credential,
      };
      // The worker can claim before the cron records its result, so check dispatch authority here too.
      const dispatched = await authorizeRequirements(deps.authority, target, grantNeeds, { ...options, stage: "dispatch" });
      active();
      if (!dispatched.ok) return await failRun(gateFailure(dispatched, 0));
      const gate = await authorizeRequirements(deps.authority, target, grantNeeds, options);
      active();
      if (!gate.ok) return await failRun(gateFailure(gate, 0));
      const main = gate.grants.grant;
      if (!main) return await failRun({ code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: 0, reason: "grant_missing" });

      const issued: Array<{ grant: CapabilityGrant; requirement: GrantRequirement }> = grantNeeds.flatMap(requirement => {
        const grant = gate.grants[requirement.slot];
        return grant ? [{ grant, requirement }] : [];
      });
      // The read-only connector scrubs errors from its fetcher. Keep the local fence failure separately so it is never
      // mistaken for a provider failure, even when an adapter treats an optional request as best effort.
      let blocked: MonitorFailure | undefined;
      let calls = 0;
      const beforeRequest = async (charge: boolean) => {
        active();
        if (blocked) throw new MonitorRunError(blocked);
        if (deps.providerStopped?.(budgetProviderOf(monitor.platform))) {
          blocked = gateFailure({ action: "cancel", reason: "provider_stopped" }, calls);
          throw new MonitorRunError(blocked);
        }
        const current = await authorizeRequirements(deps.authority, target, issued.map(({ requirement }) => requirement), options);
        active();
        if (!current.ok) blocked = gateFailure(current, calls);
        else {
          const changed = issued.find(({ grant, requirement }) => {
            const fresh = current.grants[requirement.slot];
            return !fresh || fresh.evidenceId !== grant.evidenceId || fresh.retentionMaxDays !== grant.retentionMaxDays ||
              fresh.allowedFields.length !== grant.allowedFields.length || fresh.allowedFields.some(field => !grant.allowedFields.includes(field));
          });
          if (changed) blocked = changed.requirement.need === "optional"
            ? gateFailure({ action: "cancel", reason: "evidence_changed" }, calls)
            : gateFailure({ action: "pause", reason: "consent_changed" }, calls);
        }
        if (blocked) throw new MonitorRunError(blocked);
        try {
          const allowed = await deps.db.call<boolean>("studio_trends_before_request", { ...fence, p_charge: charge });
          if (allowed !== true) throw new Error("Unconfirmed request fence.");
        } catch (error) {
          const code = sqlCode(error);
          if (code === "40001") throw lease();
          const reason = code === "TR002" ? "budget_exhausted" : code === "TR001" ? "consent_changed"
            : code === "42501" || code === "55000" ? "authority_lost" : "transient";
          blocked = { code: reason, retryable: reason === "transient", retryAfterSeconds: null, pauseReason: null, calls, reason };
          throw new MonitorRunError(blocked);
        }
        active();
        if (charge) calls += 1;
      };
      let lostLease = false;
      const guardedFetch = async (input: string, init: RequestInit, charge: boolean) => {
        try { await beforeRequest(charge); }
        catch (error) {
          if (error instanceof StudioJobError && error.code === "worker_lease_lost") lostLease = true;
          throw error;
        }
        active();
        return deps.fetcher(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, context.signal]) : context.signal });
      };

      // Credential refreshes also go through the request fence. OAuth endpoints do not use Data API quota.
      let credentials: MonitorCredentials;
      try {
        credentials = await deps.credentials(monitor, requirements, (input, init) => guardedFetch(input instanceof Request ? input.url : String(input), init ?? {}, false));
      } catch (error) {
        if (lostLease || context.signal.aborted) throw lease();
        return await failRun(blocked ?? classifyMonitorError(error, { platform: monitor.platform, credential: requirements.credential === "apiKey" ? "api_key" : "connection" }));
      }
      active();
      if (lostLease) throw lease();
      if (blocked) return await failRun(blocked);

      // 4. One bounded page.
      const at = now();
      let request: MonitorPageRequest = {
        monitor, mode: monitor.mode, cursor: monitor.cursor, now: at,
        dueExternalIds: monitor.platform === "youtube" && monitor.mode === "discover" ? [] : selectDueIds(monitor.dueChecks, at, dueSelectionFor(monitor.platform)).ids,
      };
      if (monitor.platform === "youtube" && monitor.mode === "discover") {
        try { request = mergeNotifiedVideoIds(request, await (deps.pendingVideoIds ?? ((m) => pendingNotifiedVideoIds(deps.db, job.location_id, m.monitorId, at)))(monitor)); }
        catch { /* A notification only hastens a read; the scheduled read still runs without it. */ }
      }
      const adapterDeps: MonitorAdapterDeps = {
        fetcher: (input, init) => guardedFetch(input, init, true),
        ...(credentials.token !== undefined ? { token: credentials.token } : {}),
        ...(credentials.apiKey !== undefined ? { apiKey: credentials.apiKey } : {}),
        ...(credentials.metaGraphVersion !== undefined ? { metaGraphVersion: credentials.metaGraphVersion } : {}),
        ...(credentials.callerAccountId !== undefined ? { callerAccountId: credentials.callerAccountId } : {}),
        ...(gate.grants.metadataGrant ? { metadataGrant: gate.grants.metadataGrant } : {}),
        ...(gate.grants.insightsGrant ? { insightsGrant: gate.grants.insightsGrant } : {}),
      };
      let page;
      try { page = await adapters[monitor.platform](main, request, adapterDeps); }
      catch (error) {
        if (lostLease || context.signal.aborted) throw lease();
        return await failRun(blocked ?? classifyMonitorError(error, { platform: monitor.platform, credential: requirements.credential === "apiKey" ? "api_key" : "connection", now: at }));
      }
      active();

      // 5. The commit check: every grant again, right before the write.
      if (lostLease) throw lease();
      if (blocked) return await failRun(blocked);
      const denied = await recheckGrants(deps.authority, target, issued, requirements.credential);
      active();
      if (denied) return await failRun(gateFailure(denied, page.calls));

      // 6. Commit: page, cursor, contenders and observations in one transaction, fenced again in SQL.
      let args;
      try { args = toCommitArgs(page, { platform: monitor.platform, grant: main, postGrant: gate.grants.metadataGrant, observationGrants: issued.map(({ grant }) => grant), now: at, expectedCursorVersion: monitor.cursorVersion, notifiedVideoIds: request.notifiedVideoIds }); }
      catch { return await failRun(classifyMonitorError(new MonitorAdapterError("invalid_page"), { platform: monitor.platform, calls: page.calls, now: at })); }
      let committed: { outcome?: string; reason?: string; postsNew?: number; observationsWritten?: number };
      const metadataGrant = gate.grants.metadataGrant ?? main;
      const snapshot = isIssuedGrant(metadataGrant) && args.p_posts.length && args.p_observations.length
        ? { observedAt: at.toISOString(), operation: metadataGrant.operation,
            evidenceId: metadataGrant.evidenceId, fields: metadataGrant.allowedFields }
        : null;
      try { committed = await deps.db.call("studio_trends_commit_page", { ...fence, ...args, p_snapshot: snapshot }); }
      catch (error) {
        const code = sqlCode(error);
        if (code === "40001") throw lease();
        if (code === "TR002") return await failRun({ code: "budget_exhausted", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: page.calls, reason: "budget_exhausted" });
        if (code === "TR001") return await failRun({ code: "consent_changed", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: page.calls, reason: "consent_changed" });
        if (code === "42501" || code === "55000") return await failRun({ code: "authority_lost", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: page.calls, reason: "authority_lost" });
        if (code === "22023") return await failRun({ code: "invalid", retryable: false, retryAfterSeconds: null, pauseReason: null, calls: page.calls, reason: "page_refused" });
        // Unknown outcome (a lost response may hide a committed write): retry the job; begin_run and commit_page answer already_committed.
        throw new StudioJobError("trends_commit_unconfirmed", "The commit could not be confirmed. The job will try again.", true, 60);
      }
      if (committed?.outcome === "already_committed") return { runId, outcome: "already_committed", ...(committed.reason ? { reason: committed.reason } : {}) };
      if (committed?.outcome !== "committed") throw new StudioJobError("trends_commit_unconfirmed", "The commit could not be confirmed. The job will try again.", true, 60);
      return { runId, outcome: "committed", calls: page.calls, posts: page.posts.length, observations: page.observations.length };
    } catch (error) {
      if (error instanceof CommittedSignal) return { runId, outcome: "already_committed" };
      if (error instanceof StudioJobError) throw error;
      if (context.signal.aborted) throw lease();
      // Anything unexpected: unconfirmed. Never a revocation, never a provider-text leak.
      throw new StudioJobError("trends_unexpected", "The monitoring job hit an unexpected error. It will try again.", true, 60);
    }
  };
}

/** A fail_run answered that the run had already committed: the work is done, nothing to report as a failure. */
class CommittedSignal extends Error {}

/** Unprocessed WebSub notifications of a monitor, newest last (a read of the monitoring tables only). */
export async function pendingNotifiedVideoIds(db: Pick<StudioDb, "rows">, locationId: string, monitorId: string, cutoff: Date): Promise<string[]> {
  const rows = await db.rows<{ video_id: string }>(Prisma.sql`select video_id from studio.studio_trends_notifications
    where location_id = ${locationId} and monitor_id = ${monitorId}::uuid and processed_at is null and received_at <= ${cutoff}
    group by video_id order by min(received_at),video_id limit 25`);
  return rows.map(row => row.video_id);
}

// ---- Production wiring ---------------------------------------------------------------------------------------------------

/**
 * The authority the hosted worker uses: real actor, connection and opt-in sources over the worker's own database client. The
 * production register is used unchanged (no capability is verified in phase 3, so no monitor reads a provider until a probe is recorded).
 */
export function productionTrendsAuthority(db: StudioDb, prisma: unknown): TrendsAuthority {
  return createTrendsAuthority({
    actors: prismaActorSource(prisma as TrendsActorPrisma | undefined, db),
    connections: defaultConnectionSource(db),
    optIn: combinedOptInSource(envOptInSource(), studioOptInSource(db)),
  });
}

export function productionTrendsMonitorDeps(db: StudioDb, prisma: unknown, env: Record<string, string | undefined> = process.env): TrendsMonitorDeps {
  return {
    db,
    authority: productionTrendsAuthority(db, prisma),
    fetcher: (input, init) => fetch(input, init),
    providerStopped: (provider) => parseStoppedProviders(env.STUDIO_TRENDS_STOPPED_PROVIDERS).includes(provider),
    credentials: (monitor, requirements, fetcher) => resolveMonitorCredentials({ db, env, fetcher }, monitor, requirements),
  };
}
