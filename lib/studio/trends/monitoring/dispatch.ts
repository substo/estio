/**
 * Studio Trends phase 3: the monitoring part of the existing `studio-schedules` cron sweep.
 *
 * Called once per tick by `app/api/cron/studio-schedules/route.ts`. No new cron entry, no polling loop, no timer.
 *
 *   1. retention sweep   expired observations and display data are deleted on EVERY tick, whatever the monitor status and whether
 *                        Trends is on (`studio_trends_purge_expired` does not look at either)
 *   2. claim             `studio_trends_claim_due_monitors` takes due monitors with the caps of `budget.ts`, creates a run and a
 *                        `studio.trends_monitor` job for each, and returns them
 *   3. dispatch check    `authorize(stage "dispatch")` for every grant of `grantRequirements(monitor)`, as the admin who started the
 *                        monitor. A denial cancels the run (and pauses the monitor when it is permanent). A thrown error or an
 *                        unavailable check is UNCONFIRMED: nothing is paused, the queued run stays, and the worker checks again
 *                        (`pre_external`) before any provider call. No grant is ever put in a payload.
 *   4. WebSub upkeep     subscribe or renew YouTube push subscriptions (needs the explicit switch) and stop the ones that are not needed
 *
 * Every step is bounded (a deadline, small batches) and isolated: a failure adds to `unconfirmed` and never stops the others, and
 * nothing here touches the schedule or Knowledge sweep that calls it.
 *
 * Per-connector stop control: `STUDIO_TRENDS_STOPPED_PROVIDERS` (comma list of google, meta, tiktok) leaves a provider out of the
 * claim caps, which SQL reads as a zero cap, so none of its monitors is claimed. The retention sweep keeps running.
 */
import type { TrendsAuthority } from "../authority";
import type { StudioDb } from "../../db";
import { grantRequirements, scheduledGrantRequirements } from "./adapters";
import { buildClaimCaps, parseStoppedProviders, type ClaimCaps } from "./budget";
import { MonitorAdapterError, PAUSE_REASONS } from "./errors";
import { authorizeRequirements } from "./gate";
import { runRetentionSweep, type RetentionSweepResult } from "./retention-sweep";
import { reconcileYoutubeSubscriptions, type ReconcileResult } from "./websub";
import type { MonitorRunInput } from "./types";

type Env = Record<string, string | undefined>;

export interface ClaimedRun {
  location_id: string; monitor_id: string; run_id: string; job_id: string; started_by: string; connection_id: string | null;
  connection_version: string | null; mode: "discover" | "observe"; platform: MonitorRunInput["platform"]; account_type: MonitorRunInput["accountType"];
  scope: MonitorRunInput["scope"]; app: MonitorRunInput["app"];
  operations: string[]; evidence_ids: string[]; fields: string[];
}

export interface TrendsDispatchDeps {
  authority: TrendsAuthority;
  env?: Env;
  now?: () => Date;
  /** Monitors claimed per tick (SQL accepts 1 to 100). */
  limit?: number;
  /** Milliseconds this tick may spend, from its start. */
  deadlineMs?: number;
  caps?: ClaimCaps;
  /** The fetcher WebSub subscription requests use (fixed host). Defaults to `fetch`. */
  fetcher?: typeof fetch;
  retention?: { batchSize?: number; maxBatches?: number };
}

export interface TrendsDispatchResult {
  claimed: number;
  /** Runs whose dispatch check allowed every grant. */
  allowed: number;
  /** Runs cancelled because a grant was denied. `paused` of them also paused the monitor. */
  denied: number;
  paused: number;
  /** Checks that could not be confirmed (authority or database unavailable). Never counted as a revocation. */
  unconfirmed: number;
  /** Claimed runs left for the worker's own check because the tick's deadline passed. */
  unchecked: number;
  skippedBudget: number;
  pausedBySql: number;
  purge: RetentionSweepResult | null;
  websub: ReconcileResult | null;
}

export const stoppedProviders = (env: Env) => parseStoppedProviders(env.STUDIO_TRENDS_STOPPED_PROVIDERS);

export function dispatchClaimCaps(env: Env): ClaimCaps {
  const stopped = stoppedProviders(env);
  const off = Object.fromEntries(stopped.map(p => [p, false as const]));
  return buildClaimCaps({ locationDaily: off, appDaily: off });
}

export async function dispatchTrendsMonitors(db: StudioDb, deps: TrendsDispatchDeps): Promise<TrendsDispatchResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const deadline = Date.now() + (deps.deadlineMs ?? 20_000);
  const result: TrendsDispatchResult = { claimed: 0, allowed: 0, denied: 0, paused: 0, unconfirmed: 0, unchecked: 0, skippedBudget: 0, pausedBySql: 0, purge: null, websub: null };

  // 1. Retention first: it must never wait behind, or be skipped by, anything that can fail below.
  try { result.purge = await runRetentionSweep(db, { now: now(), deadline, ...deps.retention }); }
  catch { result.unconfirmed += 1; }

  // 2. Claim.
  let claimed: ClaimedRun[] = [];
  if (Date.now() < deadline) {
    try {
      const claim = await db.call<{ claimed?: ClaimedRun[]; skipped_budget?: number; paused?: number }>("studio_trends_claim_due_monitors", {
        p_now: now().toISOString(), p_limit: Math.min(100, Math.max(1, deps.limit ?? 25)), p_caps: deps.caps ?? dispatchClaimCaps(env),
      });
      claimed = Array.isArray(claim?.claimed) ? claim.claimed : [];
      result.skippedBudget = Number(claim?.skipped_budget ?? 0);
      result.pausedBySql = Number(claim?.paused ?? 0);
    } catch { result.unconfirmed += 1; }
  }
  result.claimed = claimed.length;

  // 3. The dispatch check, one run at a time.
  for (const run of claimed) {
    if (Date.now() >= deadline) { result.unchecked += 1; continue; }
    try {
      let requirements;
      try { requirements = grantRequirements({ platform: run.platform, accountType: run.account_type, scope: run.scope, externalAccountId: "" }); }
      catch (error) {
        if (!(error instanceof MonitorAdapterError)) throw error;
        // No adapter may serve this monitor (a TikTok rival, a personal profile): it can never run.
        await deny(db, run, PAUSE_REASONS.scope, true);
        result.denied += 1; result.paused += 1;
        continue;
      }
      const gate = await authorizeRequirements(
        deps.authority,
        { app: run.app, locationId: run.location_id, userId: run.started_by, platform: run.platform, connectionId: run.connection_id },
        scheduledGrantRequirements(requirements), { stage: "dispatch", credential: requirements.credential,
          monitorFields: run.fields, consent: { operations: run.operations, evidenceIds: run.evidence_ids, connectionVersion: run.connection_version } },
      );
      if (gate.ok) { result.allowed += 1; continue; }
      if (gate.action === "unconfirmed") { result.unconfirmed += 1; continue; }
      const pause = gate.action === "pause";
      await deny(db, run, gate.reason, pause);
      result.denied += 1;
      if (pause) result.paused += 1;
    } catch {
      // The check or the database call failed. Not a revocation: leave the run for the worker's own check.
      result.unconfirmed += 1;
    }
  }

  // 4. WebSub upkeep. Stopping is local; subscribing needs the switch, the origin and an authorized grant (checked inside).
  if (Date.now() < deadline) {
    try {
      result.websub = await reconcileYoutubeSubscriptions({ db, authority: deps.authority, fetcher: deps.fetcher ?? fetch, env, now, deadline });
    } catch { result.unconfirmed += 1; }
  }
  return result;
}

async function deny(db: StudioDb, run: ClaimedRun, reason: string, pause: boolean): Promise<void> {
  await db.call("studio_trends_dispatch_denied", { p_location_id: run.location_id, p_run_id: run.run_id, p_reason: reason, p_pause: pause });
}
