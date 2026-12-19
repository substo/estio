import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { automationHoldMessage, type AutomationBucket, type AutomationHold, type PlatformPacing } from "../automation-policy";
import { StudioJobError } from "../worker/handlers";
import { privateDirectory, writePrivateJson } from "./config";

const hour = 3_600_000;
const minute = 60_000;
const strikeWindow = 24 * hour;
const time = z.number().int().nonnegative().max(8_640_000_000_000_000);
const stateSchema = z.object({
  version: z.literal(1),
  starts: z.object({ comments: z.array(time).max(64), media: z.array(time).max(64) }),
  last: z.object({ session: z.string().uuid(), at: time, active: z.boolean() }).nullable(),
  rateLimit: z.object({ at: time, until: time, strikes: z.number().int().min(1).max(7) }).nullable(),
  verification: z.boolean(),
}).strict();
type GuardState = z.infer<typeof stateSchema>;
const empty = (): GuardState => ({ version: 1, starts: { comments: [], media: [] }, last: null, rateLimit: null, verification: false });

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
        return stateSchema.parse(JSON.parse(await file.readFile("utf8")));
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

export function createAutomationGuard(options: {
  platform: string;
  policy: () => PlatformPacing;
  store?: AutomationStore;
  now?: () => number;
  onChange?: () => void;
}) {
  const now = options.now ?? Date.now;
  const store = options.store;
  let state = empty();
  let active = false;
  let runningSession: string | undefined;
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
    const interrupted = state.last?.active && state.last.session !== session?.id && state.last.session !== runningSession
      ? state.last.at + hour : 0;
    const config = options.policy();
    const limit = bucket === "comments" ? config.commentsPerHour : config.mediaPerHour;
    const starts = state.starts[bucket].filter(start => start > at - hour);
    const hourly = !session?.counted && starts.length >= limit ? starts[starts.length - limit] + hour : 0;
    const spaced = state.last && state.last.session !== session?.id ? state.last.at + config.spacingSeconds * 1000 : 0;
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

  return {
    refresh,
    hold,
    session: (bucket: AutomationBucket): Session => ({ id: randomUUID(), bucket, counted: false }),
    run: <T>(session: Session, signal: AbortSignal, work: () => Promise<T>) => exclusive(async () => {
      signal.throwIfAborted();
      const waiting = hold(session.bucket, session);
      if (waiting) throw paused(waiting);
      const at = now();
      for (const key of ["comments", "media"] as const) state.starts[key] = state.starts[key].filter(start => start > at - hour);
      if (!session.counted) state.starts[session.bucket].push(at);
      state.last = { session: session.id, at, active: true };
      await persist();
      session.counted = true;
      runningSession = session.id;
      try {
        signal.throwIfAborted();
        return await work();
      } catch (error) {
        if (!(error instanceof PlatformRestriction)) throw error;
        const observed = now();
        if (error.reason === "verification") {
          state.verification = true;
          pendingVerification = true;
        }
        if (error.rateLimited) {
          const prior = state.rateLimit;
          const strikes = prior && observed - prior.until < strikeWindow ? Math.min(prior.strikes + 1, 7) : 1;
          const backoff = Math.min(24 * hour, 30 * minute * 2 ** (strikes - 1));
          const until = Math.max(prior?.until ?? 0, observed + backoff, retryAfterTime(error.retryAfter, observed));
          state.rateLimit = { at: observed, until, strikes };
          pendingRestriction = state.rateLimit;
        }
        // Persist the platform restriction before letting any other operation run.
        await persist();
        options.onChange?.();
        throw paused(hold(session.bucket, { ...session, counted: false })!);
      } finally {
        state.last = { session: session.id, at: now(), active: false };
        runningSession = undefined;
        await persist();
        options.onChange?.();
      }
    }),
    resumeVerification: () => exclusive(async () => {
      if (!state.verification) return false;
      state.verification = false;
      await persist();
      options.onChange?.();
      return true;
    }),
  };
}
export type AutomationGuard = ReturnType<typeof createAutomationGuard>;
