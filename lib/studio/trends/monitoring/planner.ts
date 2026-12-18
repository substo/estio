/**
 * Studio Trends phase 3: observation planner. Pure TypeScript, no database, no network.
 *
 * Every rule here repeats, in integer arithmetic, what `studio_trends_commit_page` and
 * `studio_trends_claim_due_monitors` compute in SQL (migration 20261219297000). SQL stays the source of truth for
 * what is stored; this module lets the worker, the adapters and the tests reason about the same numbers without a
 * database round trip, and `planner.test.ts` pins both sides to the same boundary cases.
 *
 * Rules (same as SQL):
 * - Checkpoints are 1, 3, 6, 12, 24, 48, 72 and 168 hours after publication, for every post with a publication time.
 * - The age of an observation is `floor(observedAt - publishedAt)` in whole seconds. It is null when the post has no
 *   publication time or the observation is earlier than it.
 * - An observation satisfies the checkpoint whose window `[0.85 h, 1.15 h]` (both ends included) holds its age.
 * - A check is due from `publishedAt + h` until `publishedAt + 1.15 h` (its window end). After that it is missed.
 * - An observation is a backfill when it is the first one for the post and the post is already older than 1.15 h.
 * - At first sight only checkpoints whose window end has not passed are planned. Earlier ones are not reconstructed.
 */

export const CHECKPOINT_HOURS = [1, 3, 6, 12, 24, 48, 72, 168] as const;
export type CheckpointHours = typeof CHECKPOINT_HOURS[number];

/** The most due ids one run reads. `studio_trends_begin_run` returns at most this many due checks. */
export const MAX_DUE_IDS = 50;

const HOUR_S = 3600;
const HOUR_MS = 3_600_000;
/** Tolerance in percent of the checkpoint age (±15 %). Integer math keeps the SQL boundaries exact. */
const TOLERANCE_PCT = 15;

export type PlannerTime = string | number | Date | null | undefined;

/** Epoch milliseconds, or null for a missing or unreadable time. */
export function toMs(value: PlannerTime): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Actual age in whole seconds (`floor`), or null when it is unknown or negative (observed before published). */
export function ageSeconds(publishedAt: PlannerTime, observedAt: PlannerTime): number | null {
  const published = toMs(publishedAt);
  const observed = toMs(observedAt);
  if (published === null || observed === null || observed < published) return null;
  return Math.floor((observed - published) / 1000);
}

/**
 * The planned checkpoint (hours) whose ±15 % window holds this age, or null. Both window ends are included, as in SQL:
 * `age >= h*3600*0.85 AND age <= h*3600*1.15`, written here without floating point.
 */
export function checkpointForAge(age: number | null): CheckpointHours | null {
  if (age === null || !Number.isFinite(age) || age < 0) return null;
  for (const h of CHECKPOINT_HOURS) {
    const base = h * HOUR_S;
    if (age * 100 >= base * (100 - TOLERANCE_PCT) && age * 100 <= base * (100 + TOLERANCE_PCT)) return h;
  }
  return null;
}

/** True for the first observation of a post that is already older than 1.15 h (1.15 h = 4140 s). */
export function isBackfill(age: number | null, hasEarlierObservation: boolean): boolean {
  return age !== null && age * 100 > HOUR_S * (100 + TOLERANCE_PCT) && !hasEarlierObservation;
}

export interface ObservationTiming {
  ageSeconds: number | null;
  checkpointHours: CheckpointHours | null;
  isBackfill: boolean;
}

/** What SQL stores next to an observation: `age_seconds`, `checkpoint_hours`, `is_backfill`. */
export function timingFor(input: { publishedAt: PlannerTime; observedAt: PlannerTime; hasEarlierObservation: boolean }): ObservationTiming {
  const age = ageSeconds(input.publishedAt, input.observedAt);
  return { ageSeconds: age, checkpointHours: checkpointForAge(age), isBackfill: isBackfill(age, input.hasEarlierObservation) };
}

export interface CheckpointWindow {
  checkpointHours: CheckpointHours;
  /** `publishedAt + h`: the check is due from here. */
  dueAt: string;
  /** `due + 0.15 h`: the check is missed after here. */
  windowEnd: string;
}

/** Window of one checkpoint. `0.15 h` is always a whole number of minutes for these checkpoints. */
export function checkpointWindow(publishedAt: PlannerTime, h: CheckpointHours): CheckpointWindow | null {
  const published = toMs(publishedAt);
  if (published === null) return null;
  const due = published + h * HOUR_MS;
  const end = due + (h * HOUR_MS * TOLERANCE_PCT) / 100;
  return { checkpointHours: h, dueAt: new Date(due).toISOString(), windowEnd: new Date(end).toISOString() };
}

/**
 * Checkpoints SQL plans the first time it sees a post: those whose window end is not before `now` (SQL: `now <= wend`).
 * A post without a publication time is never planned. A removed post is not planned either: pass `removed: true`.
 */
export function checkpointsToPlan(publishedAt: PlannerTime, now: PlannerTime, options: { removed?: boolean } = {}): CheckpointWindow[] {
  if (options.removed) return [];
  const nowMs = toMs(now);
  if (nowMs === null) return [];
  const out: CheckpointWindow[] = [];
  for (const h of CHECKPOINT_HOURS) {
    const window = checkpointWindow(publishedAt, h);
    if (window && nowMs <= Date.parse(window.windowEnd)) out.push(window);
  }
  return out;
}

// ---- Plan rows: due, missed, priority and selection -------------------------------------------------------------

export type PlanStatus = "planned" | "done" | "missed" | "skipped_budget";

/** One row of `studio_trends_observation_plan`, or one `dueChecks` entry of `studio_trends_begin_run` (status then `planned`). */
export interface PlanCheck {
  externalId: string;
  checkpointHours: number;
  dueAt: string;
  /** Defaults to `dueAt + 0.15 h`, the SQL definition. */
  windowEnd?: string;
  contenderId?: string;
  status?: PlanStatus;
  /** `extra` checks (samples beyond the standard checkpoints) always rank after every `common` check. Phase 3 plans only `common`. */
  kind?: "common" | "extra";
}

export function windowEndOf(check: PlanCheck): number | null {
  if (check.windowEnd !== undefined) return toMs(check.windowEnd);
  const due = toMs(check.dueAt);
  return due === null ? null : due + (check.checkpointHours * HOUR_MS * TOLERANCE_PCT) / 100;
}

export type CheckTiming = "waiting" | "due" | "missed";

/** `due` = `dueAt <= now <= windowEnd` (SQL: `due_at <= now AND window_end >= now`). A check past its window end is `missed`. */
export function checkTiming(check: PlanCheck, now: PlannerTime): CheckTiming {
  const nowMs = toMs(now);
  const due = toMs(check.dueAt);
  const end = windowEndOf(check);
  if (nowMs === null || due === null || end === null) return "waiting";
  if (nowMs > end) return "missed";
  return nowMs >= due ? "due" : "waiting";
}

const isOpen = (check: PlanCheck) => (check.status ?? "planned") === "planned";

/** Planned checks that are due now. */
export function dueChecks(checks: readonly PlanCheck[], now: PlannerTime): PlanCheck[] {
  return checks.filter(c => isOpen(c) && checkTiming(c, now) === "due");
}

/** Planned checks whose window has passed. SQL marks these `missed` on every claim and purge. */
export function missedChecks(checks: readonly PlanCheck[], now: PlannerTime): PlanCheck[] {
  return checks.filter(c => isOpen(c) && checkTiming(c, now) === "missed");
}

/**
 * Order for reading when not every check fits one run. Protected first:
 * 1. every common checkpoint before any extra sample (ordinary posts keep their standard series);
 * 2. the window that closes soonest (its check is the next one to be lost);
 * 3. the smaller checkpoint, then the external id, so the order is stable.
 */
export function prioritizeChecks(checks: readonly PlanCheck[]): PlanCheck[] {
  const rank = (c: PlanCheck) => (c.kind === "extra" ? 1 : 0);
  return [...checks].sort((a, b) => {
    const byKind = rank(a) - rank(b);
    if (byKind) return byKind;
    const byEnd = (windowEndOf(a) ?? Infinity) - (windowEndOf(b) ?? Infinity);
    if (byEnd) return byEnd < 0 ? -1 : 1;
    if (a.checkpointHours !== b.checkpointHours) return a.checkpointHours - b.checkpointHours;
    return a.externalId < b.externalId ? -1 : a.externalId > b.externalId ? 1 : 0;
  });
}

export interface DueSelection {
  /** Distinct external ids to read in this run, most urgent first. */
  ids: string[];
  /** Ids that are due but did not fit this run's batch or call allowance. They stay planned until their window ends. */
  deferredIds: string[];
  /** Due checks whose window passed before this run (SQL will mark them missed). */
  missed: PlanCheck[];
}

export interface DueSelectionOptions {
  /** Hard ceiling on ids per run. Default and maximum 50. */
  maxIds?: number;
  /** Ids one provider call can read (YouTube 50, TikTok 20). Default 50. */
  batchSize?: number;
  /** Provider calls this run may spend on reading ids. Default 1 (one batch). The budget helper tells how many calls remain. */
  maxCalls?: number;
}

/**
 * Pick at most `min(maxIds, batchSize * maxCalls, 50)` distinct ids from the planned checks that are due now, most urgent
 * first. One id can carry several due checks (a late page); it is read once and every satisfied check is closed by SQL.
 */
export function selectDueIds(checks: readonly PlanCheck[], now: PlannerTime, options: DueSelectionOptions = {}): DueSelection {
  const maxIds = clampInt(options.maxIds ?? MAX_DUE_IDS, 0, MAX_DUE_IDS);
  const batch = clampInt(options.batchSize ?? MAX_DUE_IDS, 1, MAX_DUE_IDS);
  const calls = clampInt(options.maxCalls ?? 1, 0, MAX_DUE_IDS);
  const limit = Math.min(maxIds, batch * calls);
  const ordered = prioritizeChecks(dueChecks(checks, now));
  const ids: string[] = [];
  const deferredIds: string[] = [];
  const seen = new Set<string>();
  for (const check of ordered) {
    if (seen.has(check.externalId)) continue;
    seen.add(check.externalId);
    (ids.length < limit ? ids : deferredIds).push(check.externalId);
  }
  return { ids, deferredIds, missed: missedChecks(checks, now) };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}
