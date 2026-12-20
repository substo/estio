export const heartbeatMaxAge = 2 * 60_000;
export const inventoryMaxAge = 24 * 60 * 60_000;

type StatusControl = {
  paused: boolean;
  worker?: { lastSeenAt?: unknown; scannedAt?: unknown; head?: unknown };
};
export type SnapshotTime =
  | { state: "loading" | "failed" }
  | { state: "loaded"; receivedAt: number; now: number };
type NoReading = { state: "missing" | "invalid" | "future" | "unconfirmed" };
type DatedReading = { state: "recent" | "old"; at: number };
type Reading = NoReading | DatedReading;
export type WorkspaceStatus = {
  queue: "loading" | "unconfirmed" | "unavailable" | "paused" | "enabled";
  heartbeat: Reading;
  inventory: NoReading | (DatedReading & { head: string });
};

function readTime(value: unknown, clock: Extract<SnapshotTime, { state: "loaded" }>, maxAge: number): Reading {
  if (value == null) return { state: "missing" };
  // The server writes UTC ISO timestamps. Round-trip to reject impossible dates that Date.parse normalizes.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)) return { state: "invalid" };
  const at = Date.parse(value);
  const canonical = value.length === 20 ? value.replace(/Z$/, ".000Z") : value;
  if (!Number.isFinite(at) || new Date(at).toISOString() !== canonical) return { state: "invalid" };
  if (at > clock.receivedAt) return { state: "future" };
  return { state: Math.max(clock.receivedAt, clock.now) - at < maxAge ? "recent" : "old", at };
}

export function deriveWorkspaceStatus(control: StatusControl | null, clock: SnapshotTime): WorkspaceStatus {
  if (clock.state !== "loaded" || typeof control?.paused !== "boolean") {
    const queue = clock.state === "loading" ? "loading" : clock.state === "failed" ? "unconfirmed" : "unavailable";
    return { queue, heartbeat: { state: "unconfirmed" }, inventory: { state: "unconfirmed" } };
  }
  const queue = control.paused ? "paused" : "enabled";
  const heartbeat = readTime(control.worker?.lastSeenAt, clock, heartbeatMaxAge);
  const scanned = readTime(control.worker?.scannedAt, clock, inventoryMaxAge);
  const head = control.worker?.head;
  const inventory = !("at" in scanned) ? scanned
    : typeof head === "string" && /^[a-f0-9]{40}$/.test(head) ? { ...scanned, head }
    : { state: "invalid" } as const;
  return { queue, heartbeat, inventory };
}

/** Match only work that can be affected by the queue switch or missing worker contact. */
export function pendingBlockers(
  status: WorkspaceStatus,
  jobs: { state: string; workflow?: string }[],
  talks: { state: string }[],
) {
  const queued = jobs.some(job => job.state === "approved");
  return {
    pausedQueue: status.queue === "paused" && queued,
    workerContact: status.heartbeat.state !== "recent" && status.heartbeat.state !== "unconfirmed"
      && ((queued && status.queue === "enabled")
        || jobs.some(job => ["working", "stopping"].includes(job.state) || ["queued", "running"].includes(job.workflow ?? ""))
        || talks.some(talk => ["queued", "thinking"].includes(talk.state))),
  };
}
