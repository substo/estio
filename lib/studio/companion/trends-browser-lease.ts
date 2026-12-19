/**
 * Studio Trends phase 5 (subtask 2): the companion side of a Trends lease.
 *
 * A lease is opened by the server for the account that owns the grant. The Mac receives its id and expiry with the work. While the work runs,
 * this runner keeps the lease alive with a heartbeat and stops the work, at once, when anything changes:
 *   - the server stops, revokes or refuses the lease          -> `server_stopped`  (within one heartbeat)
 *   - the lease passes its expiry                              -> `expired`
 *   - the Mac slept or the clock jumped past what a tick allows -> `sleep`  (never resumed: a fresh lease is needed)
 *   - the dedicated profile changed or was removed             -> `profile_changed`
 *   - the caller cancels (SIGTERM, abort)                      -> `cancelled`
 * A lease this runner has stopped is never run again: a reconnect or a restart gets a new lease from the server or nothing.
 * The runner never opens a lease, never extends one past what the server says, and never turns a denial into a retry.
 */
import type { RenewOutcome } from "./trends-browser-api";

export type LeaseStopReason = "server_stopped" | "expired" | "sleep" | "profile_changed" | "cancelled" | "already_stopped";
export type LeaseRun<T> = { ok: true; value: T } | { ok: false; reason: LeaseStopReason; detail?: string };

export interface LeaseApi {
  renew(leaseId: string, usage: { bytes: number; requests: number }): Promise<RenewOutcome>;
  stop(leaseId: string): Promise<boolean>;
}
export interface LeaseHandle { id: string; /** Server expiry, epoch ms. */ expiresAt: number; /** The profile id the lease was approved for, or null when the work needs no profile. */ profileId: string | null }

export class UsageMeter {
  private bytes = 0; private requests = 0;
  addBytes(n: number) { this.bytes += Math.max(0, Math.floor(n)); }
  addRequests(n = 1) { this.requests += Math.max(0, Math.floor(n)); }
  /** The usage since the last call, then reset. */
  take() { const out = { bytes: this.bytes, requests: this.requests }; this.bytes = 0; this.requests = 0; return out; }
  peek() { return { bytes: this.bytes, requests: this.requests }; }
}
export interface LeaseWorkContext { signal: AbortSignal; usage: UsageMeter }

export interface LeaseRunnerDeps {
  api: LeaseApi;
  now?: () => number;
  /** Waits `ms`, or resolves early when `signal` aborts. Tests replace it with a fake clock. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The profile id now, or null when the profile is missing. */
  profileId?: () => string | null;
  heartbeatMs?: number;
  tickMs?: number;
  /** A tick later than this after the last one means the Mac slept or the clock moved. */
  maxClockGapMs?: number;
  /** How long stopped work may keep running before the runner stops waiting for it. */
  graceMs?: number;
}

const realSleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) { resolve(); return; }
  const timer = setTimeout(done, ms);
  function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done, { once: true });
});

export function createLeaseRunner(deps: LeaseRunnerDeps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? realSleep;
  const heartbeatMs = deps.heartbeatMs ?? 15_000;
  const tickMs = deps.tickMs ?? 1_000;
  const maxGap = deps.maxClockGapMs ?? Math.max(5_000, tickMs * 5);
  const graceMs = deps.graceMs ?? 5_000;
  const stopped = new Set<string>();

  async function run<T>(lease: LeaseHandle, work: (context: LeaseWorkContext) => Promise<T>, outer?: AbortSignal): Promise<LeaseRun<T>> {
    if (stopped.has(lease.id)) return { ok: false, reason: "already_stopped" };
    const usage = new UsageMeter();
    const control = new AbortController();
    const ticker = new AbortController();
    let verdict: { reason: LeaseStopReason; detail?: string } | null = null;
    // Which stops the server already knows about: a server denial needs no stop call back.
    const finish = (reason: LeaseStopReason, detail?: string) => {
      if (verdict) return;
      verdict = { reason, ...(detail ? { detail } : {}) };
      stopped.add(lease.id);
      control.abort(new Error(reason));
    };
    const onOuterAbort = () => finish("cancelled");
    if (outer?.aborted) { stopped.add(lease.id); void deps.api.stop(lease.id).catch(() => false); return { ok: false, reason: "cancelled" }; }
    outer?.addEventListener("abort", onOuterAbort, { once: true });
    if (now() >= lease.expiresAt) { stopped.add(lease.id); outer?.removeEventListener("abort", onOuterAbort); void deps.api.stop(lease.id).catch(() => false); return { ok: false, reason: "expired" }; }

    let expiresAt = lease.expiresAt;
    const loop = (async () => {
      let last = now(); let lastBeat = last;
      while (!ticker.signal.aborted && !verdict) {
        await sleep(tickMs, ticker.signal);
        if (ticker.signal.aborted || verdict) return;
        const t = now();
        const gap = t - last; last = t;
        if (gap > maxGap || gap < 0) { finish("sleep"); return; }
        if (t >= expiresAt) { finish("expired"); return; }
        if (deps.profileId && lease.profileId !== null && deps.profileId() !== lease.profileId) { finish("profile_changed"); return; }
        if (t - lastBeat >= heartbeatMs) {
          const outcome = await deps.api.renew(lease.id, usage.take()).catch((): RenewOutcome => ({ kind: "unreachable" }));
          if (ticker.signal.aborted || verdict) return;
          lastBeat = t;
          if (outcome.kind === "denied") { finish("server_stopped", outcome.reason); return; }
          // An unreachable server is not a stop. The lease still ends at its own expiry.
          if (outcome.kind === "ok") expiresAt = Math.min(outcome.expiresAt, Number.MAX_SAFE_INTEGER);
        }
      }
    })();

    let value: T | undefined; let thrown: unknown; let threw = false;
    // Work must watch its signal. When a stop is decided, it gets a short grace period, then the runner stops waiting for it.
    const running = work({ signal: control.signal, usage }).then(v => ({ kind: "done" as const, v }), e => ({ kind: "threw" as const, e }));
    const abandoned = new Promise<{ kind: "abandoned" }>(resolve => control.signal.addEventListener("abort", () => { setTimeout(() => resolve({ kind: "abandoned" }), graceMs).unref?.(); }, { once: true }));
    const settled = await Promise.race([running, abandoned]);
    if (settled.kind === "done") value = settled.v; else if (settled.kind === "threw") { threw = true; thrown = settled.e; }
    ticker.abort();
    await loop.catch(() => {});
    outer?.removeEventListener("abort", onOuterAbort);

    const final = verdict as { reason: LeaseStopReason; detail?: string } | null;
    if (final) {
      // Tell the server unless it is the one that stopped the lease. Best effort: the lease also ends at its expiry.
      if (final.reason !== "server_stopped") await deps.api.stop(lease.id).catch(() => false);
      return { ok: false, ...final };
    }
    // Finished (or failed) while the lease was still good: report the last usage, then end it.
    stopped.add(lease.id);
    const rest = usage.peek();
    if (rest.bytes > 0 || rest.requests > 0) await deps.api.renew(lease.id, usage.take()).catch(() => undefined);
    await deps.api.stop(lease.id).catch(() => false);
    if (threw) throw thrown;
    return { ok: true, value: value as T };
  }
  return { run, hasStopped: (id: string) => stopped.has(id) };
}
export type LeaseRunner = ReturnType<typeof createLeaseRunner>;
