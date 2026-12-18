/**
 * Studio Trends phase 1: retention clocks.
 *
 * The clock for a stored datum is its observation time, never the refresh or grant time.
 * Refreshing a value today never extends the life of an older snapshot.
 */
import type { CapabilityGrant } from "./contract";

const DAY_MS = 86_400_000;

export function addDays(iso: string, days: number): string {
  const start = Date.parse(iso);
  if (!Number.isFinite(start)) throw new RangeError("Invalid ISO timestamp.");
  if (!Number.isFinite(days) || days < 0) throw new RangeError("Days must be a non-negative number.");
  return new Date(start + days * DAY_MS).toISOString();
}

/** observedAt + the grant's retention limit. null when the grant allows no storage. */
export function observationDeleteBy(grant: Pick<CapabilityGrant, "retentionMaxDays">, observedAtIso: string): string | null {
  if (grant.retentionMaxDays === null) return null;
  return addDays(observedAtIso, grant.retentionMaxDays);
}

/**
 * A derived value lives no longer than its earliest input. null when the list is empty
 * or any input is null: a value derived from non-storable input cannot be stored.
 */
export function derivedDeleteBy(inputDeleteBys: readonly (string | null)[]): string | null {
  if (inputDeleteBys.length === 0) return null;
  let earliest: string | null = null;
  let earliestMs = Infinity;
  for (const value of inputDeleteBys) {
    if (value === null) return null;
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return null;
    if (ms < earliestMs) { earliestMs = ms; earliest = new Date(ms).toISOString(); }
  }
  return earliest;
}

/**
 * True when the datum must be deleted now. A null deleteBy means nothing may be stored,
 * so a stored datum with a null deleteBy counts as past due. An unreadable date counts as past due.
 */
export function isPastDeleteBy(deleteBy: string | null, now: Date): boolean {
  if (deleteBy === null) return true;
  const ms = Date.parse(deleteBy);
  if (!Number.isFinite(ms)) return true;
  return ms <= now.getTime();
}
