import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  automationActivitySchema, automationCompletionSchema, completionIntervalMs, automationBuckets, automationHistoryLimit, automationHoldMessage, automationTimestamp as time,
  automationWorkloadBounds, automationWorkloadSchema, type AutomationBucket, type AutomationHold,
  type AutomationWorkload, type PlatformPacing,
} from "../automation-policy";
import { StudioJobError } from "../worker/handlers";
import { privateDirectory, writePrivateJson } from "./config";

const hour = 3_600_000;
const minute = 60_000;
const strikeWindow = 24 * hour;
const starts = z.array(time).max(64);
const last = z.object({ session: z.string().uuid(), at: time, active: z.boolean() });
const protections = {
  rateLimit: z.object({ at: time, until: time, strikes: z.number().int().min(1).max(7) }).nullable(),
  verification: z.boolean(),
};
const stateSchema = z.object({
  version: z.literal(2),
  starts: z.object({ comments: starts, background: starts, media: starts, legacyMedia: starts }),
  last: last.extend({
    workload: automationWorkloadSchema.nullable(),
    evidence: z.object({ deviceId: z.string().uuid(), completion: automationCompletionSchema }).optional(),
  }).nullable(),
  recent: z.array(automationActivitySchema.and(z.object({ deviceId: z.string().uuid().optional() }))).max(automationHistoryLimit),
  ...protections,
}).strict();
type GuardState = z.infer<typeof stateSchema>;
const storeSchema = z.union([stateSchema, z.object({
  version: z.literal(1),
  starts: z.object({ comments: starts, media: starts }),
  last: last.nullable(),
  ...protections,
}).strict().transform((old): GuardState => ({
  ...old, version: 2, starts: { comments: old.starts.comments, background: [], media: [], legacyMedia: old.starts.media },
  last: old.last && { ...old.last, workload: null }, recent: [],
}))]);
const empty = (): GuardState => ({
  version: 2, starts: { comments: [], background: [], media: [], legacyMedia: [] }, last: null, rateLimit: null, verification: false, recent: [],
});
const emptyWorkload = (): AutomationWorkload => ({ rows: 0, requests: 0, operations: 0, durationMs: 0 });

export { completionIntervalMs } from "../automation-policy";

export type AutomationStore = {
  read(): Promise<GuardState>;
  write(state: GuardState): Promise<void>;
  acquire(): Promise<(() => Promise<void>) | null>;
};

/** shlock uses the macOS PID lock protocol and recovers after an exited owner. */
export function fileAutomationStore(directory: string, platform: string): AutomationStore {
  if (!/^[a-z][a-z0-9-]*$/.test(platform)) throw new Error("invalid_automation_platform");
  const name = `automation-${platform}.json`;
  const lock = join(directory, `automation-${platform}.lock`);
  return {
    async read() {
      await privateDirectory(directory);
      const file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (!file) return empty();
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || stat.size > 8192) {
          throw new Error("unsafe_automation_file");
        }
        return storeSchema.parse(JSON.parse(await file.readFile("utf8")));
      } finally { await file.close(); }
    },
    write: state => writePrivateJson(directory, name, state),
    async acquire() {
      await privateDirectory(directory);
      try { await promisify(execFile)("/usr/bin/shlock", ["-p", String(process.pid), "-f", lock], { timeout: 5000 }); }
      catch (error) {
        if ((error as { code?: unknown }).code === 1) return null;
        throw error;
      }
      return () => unlink(lock);
    },
  };
}

export class AutomationPaused extends StudioJobError {
  constructor(readonly hold: AutomationHold, platform: string, now = Date.now()) {
    const message = automationHoldMessage(hold, platform);
    const retry = "retryAt" in hold ? Math.min(2_678_400, Math.max(1, Math.ceil((hold.retryAt - now) / 1000))) : undefined;
    super(`automation_${hold.reason}`, message, retry !== undefined, retry);
  }
}

/** A response from the platform. Keep it separate from admission decisions made on the Mac. */
export class PlatformRestriction extends Error {
  constructor(readonly reason: "rate_limit" | "verification", readonly retryAfter?: string, readonly rateLimited = reason === "rate_limit") {
    super(reason);
  }
}

export function retryAfterTime(value: string | undefined, now: number) {
  const hint = value?.trim();
  if (!hint) return 0;
  const time = /^\d+$/.test(hint) ? now + Number(hint) * 1000 : Date.parse(hint);
  return Number.isSafeInteger(time) && time > now && time <= 8_640_000_000_000_000 ? time : 0;
}

type Session = { id: string; bucket: AutomationBucket; counted: boolean };
type RecordWorkload = (work: Partial<AutomationWorkload>) => void;
export type AutomationRequest = <T>(signal: AbortSignal, work: (measure: RecordWorkload) => Promise<T>, checkLocalPolicy?: () => void) => Promise<T>;

function addWorkload(current: AutomationWorkload, added: Partial<AutomationWorkload>) {
  for (const key of ["rows", "requests", "operations", "durationMs"] as const) {
    const value = added[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    current[key] = Math.min(automationWorkloadBounds[key], current[key] + Math.round(value));
  }
}

export function createAutomationGuard(options: {
  platform: string;
  policy: () => PlatformPacing;
  deviceId?: string;
  configVersion?: () => number;
  store?: AutomationStore;
  now?: () => number;
  onChange?: () => void;
}) {
  const now = options.now ?? Date.now;
  const store = options.store;
  let state = empty();
  let active = false;
  let running: Session | undefined;
  let unreadable = Boolean(store);
  let generation = 0;
  let pendingRestriction: GuardState["rateLimit"] = null;
  let pendingVerification = false;
  let turn: Promise<unknown> = Promise.resolve();
  const mergeRestriction = (snapshot: GuardState) => {
    if (pendingRestriction && (snapshot.rateLimit?.until ?? 0) <= pendingRestriction.until) snapshot.rateLimit = pendingRestriction;
    if (pendingVerification) snapshot.verification = true;
    return snapshot;
  };
  const refresh = async () => {
    if (!store || active) return;
    const before = generation;
    const snapshot = await store.read().catch(() => null);
    if (!active && before === generation) {
      const changed = unreadable !== !snapshot || (snapshot && JSON.stringify(state) !== JSON.stringify(snapshot));
      if (snapshot) state = mergeRestriction(snapshot);
      unreadable = !snapshot;
      if (changed) options.onChange?.();
    }
  };

  function hold(bucket: AutomationBucket, session?: Session): AutomationHold | null {
    if (unreadable) return { reason: "storage" };
    if (state.verification) return { reason: "verification" };
    const at = now();
    const rateLimit = state.rateLimit?.until ?? 0;
    // Keep an extra quiet period after a process exits without recording the end of a request.
    const interrupted = state.last?.active && state.last.session !== session?.id && state.last.session !== running?.id
      ? state.last.at + hour : 0;
    const config = options.policy();
    const limit = {
      comments: config.commentsPerHour, background: config.backgroundPerHour, media: config.mediaPerHour,
    }[bucket];
    const legacy = bucket === "comments" ? [] : state.starts.legacyMedia;
    const windowEnd = (history: number[], cap: number | null | undefined) => {
      if (cap == null || session?.counted) return 0;
      const starts = history.filter(start => start > at - hour).sort((a, b) => b - a);
      return starts.length >= cap ? starts[cap - 1] + hour : 0;
    };
    const hourly = Math.max(windowEnd([...state.starts[bucket], ...legacy], limit), bucket === "comments" ? 0
      : windowEnd([...state.starts.background, ...state.starts.media, ...legacy], config.legacySharedMediaPerHour));
    const spaced = state.last && !state.last.active && state.last.session !== session?.id
      ? state.last.at + completionIntervalMs(config, state.last.workload) : 0;
    const retryAt = Math.max(rateLimit, interrupted, hourly, spaced);
    if (rateLimit > at) return { reason: "rate_limit", retryAt };
    if (interrupted > at) return { reason: "interrupted", retryAt };
    if (hourly > at && hourly >= spaced) return { reason: "hourly_limit", retryAt };
    if (spaced > at) return { reason: "minimum_spacing", retryAt };
    return null;
  }

  const paused = (hold: AutomationHold) => new AutomationPaused(hold, options.platform, now());
  const persist = async () => {
    try {
      await store?.write(state);
      pendingRestriction = null;
      pendingVerification = false;
    }
    catch {
      unreadable = true;
      options.onChange?.();
      throw paused({ reason: "storage" });
    }
  };
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = turn.then(async () => {
      active = true;
      generation++;
      let release: (() => Promise<void>) | null | undefined;
      try {
        try {
          release = await store?.acquire();
          if (store && release) state = mergeRestriction(await store.read());
        } catch {
          unreadable = true;
          options.onChange?.();
          throw paused({ reason: "storage" });
        }
        if (release === null) throw paused({ reason: "busy", retryAt: now() + 5000 });
        unreadable = false;
        return await work();
      } finally {
        try { await release?.(); } finally { active = false; generation++; }
      }
    });
    turn = next.catch(() => undefined);
    return next;
  };

  const record = (activity: GuardState["recent"][number]) => {
    state.recent = [{ ...activity, deviceId: options.deviceId }, ...state.recent].slice(0, automationHistoryLimit);
  };
  return {
    refresh,
    hold,
    running: () => running?.bucket ?? null,
    // Admission history is shared by the macOS account. Only publish observations
    // recorded by this pairing, never the local device stamp or another Mac's work.
    recent: () => state.recent.filter(item => item.deviceId === options.deviceId)
      .map(item => automationActivitySchema.parse(item)),
    completion: () => {
      if (unreadable || (state.last?.active && !running)) return null;
      const evidence = state.last?.evidence;
      return evidence && evidence.deviceId === options.deviceId ? evidence.completion : null;
    },
    job: <T>(bucket: AutomationBucket, signal: AbortSignal, work: (request: AutomationRequest) => Promise<T>) => exclusive(async () => {
      signal.throwIfAborted();
      const session: Session = { id: randomUUID(), bucket, counted: false };
      const workload = emptyWorkload();
      let stopped: AutomationPaused | undefined;
      let completed = false;
      let operations: Promise<unknown> = Promise.resolve();
      const request: AutomationRequest = (operationSignal, perform, checkLocalPolicy) => {
        const checkSignals = () => {
          signal.throwIfAborted();
          operationSignal.throwIfAborted();
        };
        const next = operations.then(async () => {
          checkSignals();
          if (stopped) throw stopped;
          const waiting = hold(bucket, session);
          if (waiting) throw paused(waiting);
          checkLocalPolicy?.();
          const at = now();
          const previousLast = state.last;
          const previousStarts = state.starts[bucket];
          if (!session.counted) {
            for (const key of [...automationBuckets, "legacyMedia"] as const) state.starts[key] = state.starts[key].filter(start => start > at - hour);
            state.starts[bucket] = [...state.starts[bucket], at].slice(-64);
          }
          state.last = { session: session.id, at, active: true, workload: null, evidence: previousLast?.evidence };
          await persist();
          // Admission is durable before launching the tool. A gate or lease can change
          // while disk I/O is pending. Undo this start if the tool has not run.
          try {
            checkSignals();
            checkLocalPolicy?.();
          } catch (error) {
            state.last = previousLast;
            state.starts[bucket] = previousStarts;
            await persist();
            throw error;
          }
          if (!session.counted) {
            session.counted = true;
            running = session;
            options.onChange?.();
          }
          const startedAt = now();
          try {
            return await perform(added => addWorkload(workload, added));
          } catch (error) {
            if (!(error instanceof PlatformRestriction)) throw error;
            const observed = now();
            if (error.rateLimited) {
              const prior = state.rateLimit;
              const strikes = prior && observed - prior.until < strikeWindow ? Math.min(prior.strikes + 1, 7) : 1;
              const backoff = Math.min(24 * hour, 30 * minute * 2 ** (strikes - 1));
              const until = Math.max(prior?.until ?? 0, observed + backoff, retryAfterTime(error.retryAfter, observed));
              state.rateLimit = { at: observed, until, strikes };
              pendingRestriction = state.rateLimit;
              record({ event: "rate_limit", at: observed, bucket, retryAt: until });
            }
            if (error.reason === "verification") {
              state.verification = true;
              pendingVerification = true;
              record({ event: "verification", at: observed, bucket });
            }
            stopped = paused(hold(bucket)!);
            await persist();
            options.onChange?.();
            throw stopped;
          } finally {
            addWorkload(workload, { durationMs: now() - startedAt });
          }
        });
        operations = next.catch(() => undefined);
        return next;
      };
      try {
        const result = await work(request);
        completed = true;
        return result;
      } finally {
        await operations;
        if (session.counted) {
          const finished = Math.max(state.last?.at ?? 0, now());
          state.last = { session: session.id, at: finished, active: false, workload };
          if (options.deviceId && options.configVersion) {
            const { minIntervalSeconds, maxIntervalSeconds } = options.policy();
            state.last.evidence = { deviceId: options.deviceId, completion: {
              at: finished, bucket, workload, configVersion: options.configVersion(), minIntervalSeconds, maxIntervalSeconds,
            } };
          }
          if (!stopped) record({ event: completed ? "completed" : "failed", at: finished, bucket, workload });
          running = undefined;
          await persist();
          options.onChange?.();
        }
      }
    }),
    resumeVerification: () => exclusive(async () => {
      if (!state.verification) return false;
      state.verification = false;
      record({ event: "verification_resumed", at: now() });
      await persist();
      options.onChange?.();
      return true;
    }),
  };
}
export type AutomationGuard = ReturnType<typeof createAutomationGuard>;
