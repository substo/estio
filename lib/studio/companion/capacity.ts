import { usageSpec, type Usage } from "../../build/contract";
import { nativeAllowance, usageBuckets } from "../subscription-readiness";
import type { LocalProvider } from "./providers";
import type { ResourceSample } from "./metrics";
import type { ResourceClaimMode } from "../worker/queue";

/**
 * Why a subscription does or does not have capacity, reported with the heartbeat so a waiting Studio page can say
 * what is actually wrong instead of one sentence for "signed out", "used up" and "could not read".
 *  ok: a fresh reading with allowance left · exhausted: a fresh reading at zero
 *  unreadable: no reading yet (the native reading was unavailable) · stale: the last reading is too old, or from the future, to route on
 */
export type CapacityStatus = "ok" | "exhausted" | "unreadable" | "stale";
export interface CapacityReport { status: Partial<Record<LocalProvider, CapacityStatus>>; resetsAt: Partial<Record<LocalProvider, string>> }
/** Same fence the shared routing rules use (remainingByBucket): older readings are not routed on. */
export const CAPACITY_FRESH_MS = 30 * 60_000;
const bucketOf: Record<LocalProvider, string> = usageBuckets;

/** One malformed bucket must not discard the other provider's good reading. */
export function validBuckets(usage: unknown): Usage {
  if (!usage || typeof usage !== "object") return {};
  return Object.fromEntries(Object.entries(usage).flatMap(([key, value]) => {
    const parsed = usageSpec.safeParse({ [key]: value });
    return parsed.success ? [[key, parsed.data[key]!] as const] : [];
  }));
}

export function describeCapacity(usage: Usage, now = Date.now()): CapacityReport {
  const report: CapacityReport = { status: {}, resetsAt: {} };
  for (const provider of ["codex", "claude"] as const) {
    const reading = usage[bucketOf[provider]!];
    const at = reading ? Date.parse(reading.at) : NaN;
    if (!reading) { report.status[provider] = "unreadable"; continue; }
    if (!Number.isFinite(at) || at > now || now - at >= CAPACITY_FRESH_MS) { report.status[provider] = "stale"; continue; }
    const current = nativeAllowance(usage, provider, now);
    if (!current) { report.status[provider] = "stale"; continue; }
    if (current.remaining > 0) { report.status[provider] = "ok"; continue; }
    report.status[provider] = "exhausted";
    const resets = current.windows.filter(w => w.remaining === 0 && w.resetsAt && Number.isFinite(Date.parse(w.resetsAt))).map(w => w.resetsAt!).sort((a, b) => Date.parse(b) - Date.parse(a));
    if (resets[0] && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(resets[0])) report.resetsAt[provider] = resets[0];
  }
  return report;
}

export interface CapacityTracker {
  /** Current merged readings, refreshing first when due. */
  usage(): Promise<Usage>;
  /** Current merged readings without refreshing (for heartbeats). */
  snapshot(): Usage;
  report(now?: number): CapacityReport;
  /** Resolves after a refresh finishes; concurrent callers share one probe. */
  refresh(): Promise<void>;
}

/**
 * Subscription usage with the failure modes made explicit. A refresh that fails or returns nothing for a provider keeps
 * that provider's previous reading until the shared freshness fence drops it (a failed probe is not "no capacity"), is
 * retried every minute instead of every five while the Codex reading is unavailable or stale, and never runs twice at once.
 * Nothing is invented: a reading is only ever one the native provider returned.
 */
export function createCapacityTracker(read: () => Promise<Usage>, options: { now?: () => number; steadyMs?: number; retryMs?: number; onChange?: (report: CapacityReport) => void } = {}): CapacityTracker {
  const now = options.now ?? Date.now, steadyMs = options.steadyMs ?? 5 * 60_000, retryMs = options.retryMs ?? 60_000;
  let merged: Usage = {}; let checkedAt = -Infinity; let inflight: Promise<void> | null = null; let last = "";
  const report = (at = now()) => describeCapacity(merged, at);
  const needsRetry = () => { const status = report().status.codex; return status === "unreadable" || status === "stale"; };
  const refresh = () => inflight ??= (async () => {
    let fresh: Usage = {};
    try { fresh = validBuckets(await read()); } catch { /* keep what we have */ }
    merged = { ...merged, ...fresh };
    checkedAt = now();
    const current = report(); const key = JSON.stringify(current);
    if (key !== last) { last = key; options.onChange?.(current); }
  })().finally(() => { inflight = null; });
  return {
    refresh,
    snapshot: () => merged,
    report,
    async usage() { if (now() - checkedAt >= (needsRetry() ? retryMs : steadyMs)) await refresh(); else if (inflight) await inflight; return merged; },
  };
}

export const companionResourceVersion = 1;
export const resourceWaitReasons = ["memory_pressure", "cpu_pressure", "resource_check"] as const;
export type ResourceWaitReason = typeof resourceWaitReasons[number];

/** One heavy operation across job slots and companion maintenance. */
export function createCompanionResourceAdmission(read: () => Promise<ResourceSample | undefined>,
  options: { now?: () => number; onChange?: (reason: ResourceWaitReason | undefined) => void } = {}) {
  const now = options.now ?? Date.now;
  const sampleMs = 5_000;
  let reading: ResourceSample | undefined;
  let sampledAt = -Infinity;
  let reason: ResourceWaitReason | undefined;
  let steady = 0;
  let critical = true;
  let checking: Promise<void> | undefined;
  let reserved = false;
  let background: Promise<void> | undefined;
  const current = () => {
    const age = now() - sampledAt;
    return age >= 0 && age <= 2 * sampleMs ? reading : undefined;
  };
  const waitReason = () => current() ? reason : "resource_check";
  const refresh = async () => {
    if (checking) return checking;
    const started = now();
    if (started >= sampledAt && started - sampledAt < sampleMs) return;
    checking = (async () => {
      const previous = current();
      const previousReason = waitReason();
      reading = await read().catch(() => undefined);
      sampledAt = started;
      const swapGrowth = reading && previous ? reading.swapUsedMb - previous.swapUsedMb : 0;
      critical = !reading || reading.level === 4 || reading.freePercent < 7 || reading.cpuLoad >= 1.5 || swapGrowth >= 512;
      const blocked = !reading ? "resource_check" :
        reading.level !== 1 || reading.freePercent < 18 || swapGrowth >= 128 ? "memory_pressure" :
          reading.cpuLoad >= 0.9 ? "cpu_pressure" : undefined;
      const recovered = reading?.level === 1 && reading.freePercent >= 23 && reading.cpuLoad <= 0.7 && swapGrowth < 32;
      steady = recovered ? Math.min(3, steady + 1) : 0;
      if (blocked || critical) reason = blocked ?? "cpu_pressure";
      else if (steady === 3) reason = undefined;
      if (reason !== previousReason) options.onChange?.(reason);
    })().finally(() => { checking = undefined; });
    return checking;
  };
  const acquire = (lightOnly = false) => {
    const light = lightOnly || reserved || critical || !current();
    const mode: ResourceClaimMode = light ? "light" : reason ? "interactive" : "normal";
    if (!light) reserved = true;
    return {
      mode,
      release: () => { if (!light) reserved = false; },
    };
  };
  return { refresh, acquire, waitReason, current,
    startBackground(work: () => Promise<void>, onError: (error: unknown) => void) {
      const permit = acquire();
      if (permit.mode !== "normal") { permit.release(); return; }
      background = Promise.resolve().then(work).catch(onError).finally(() => { permit.release(); background = undefined; });
    },
    drain: () => background,
  };
}
