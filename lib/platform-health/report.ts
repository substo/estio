import { z } from "zod";

export const minute = 60_000,
  day = 1440 * minute,
  interval = 5 * minute;
export const roles = ["blue", "green", "studio", "scraper", "relay", "crm-blue", "crm-green"] as const;
export type Role = (typeof roles)[number];
const count = z.number().finite().nonnegative();
const pct = count.max(100);
const slot = z.enum(["blue", "green"]);
const revision = z.string().regex(/^[a-f0-9]{8}$/);
export const release = z.object({ slot, revision, at: count });
export const workloads = ["api", "page", "cron", "forward", "whatsapp", "sms", "lid", "contacts", "property"] as const;
const diagnostics = {
  work: z.array(z.object({ name: z.enum(workloads), started: count, active: count, peak: count })).max(workloads.length).optional(),
  phase: z.enum(["serving", "draining", "candidate", "inactive", "unknown"]).optional(),
  processRevision: revision.optional(),
  pid: count.optional(),
  limit: count.optional(),
  gcCount: count.optional(),
  gcMs: count.optional(),
  forwardLoops: count.optional(),
  forwardBusy: count.optional(),
  forwardTimeouts: count.optional(),
  exitCode: z.number().int().optional(),
  peakPid: count.optional(),
  peakAt: count.optional(),
};
export const service = z.object({
  ...diagnostics,
  queueState: z.enum(["active", "paused", "handover", "unknown"]).optional(),
  role: z.enum(roles),
  online: z.boolean(),
  since: count,
  restarts: count,
  crashes: count,
  planned: z.boolean(),
  peak: count.nullable(),
  heap: count.nullable(),
  rss: count.nullable(),
  lag: count.nullable(),
  errors: count,
  exhausted: count,
  incomplete: z.boolean(),
});
export type Service = z.infer<typeof service>;
export const statement = z.object({
  id: z.string().regex(/^[a-f0-9]{12}$/),
  calls: count,
  ms: count,
  blocks: count,
  rows: count,
});
export const database = z.object({
  bytes: count,
  connections: count,
  limit: count.positive(),
  active: count,
  waiting: count,
  locks: count,
  slow: count,
  transactions: count.nullable(),
  reads: count.nullable(),
  latency: count,
  reset: z.boolean(),
  statements: z.array(statement).max(5).nullable(),
  baseline: z.boolean(),
});
export const host = z.object({
  cpu: pct.nullable(),
  load: count,
  cores: count.positive(),
  memory: count,
  available: count,
  swap: count,
  swapped: count,
  disk: count.positive(),
  free: count,
  oom: count.nullable(),
});
export const actions = {
  host: "Host readings unavailable. Check the collector.",
  disk: "Under 8 GiB free. Review disk growth and crash dump retention.",
  critical: "Under 5 GiB free. Hold releases and drills. Inspect disk use immediately.",
  pressure: "Sustained CPU or load pressure. Compare active queries and worker load.",
  memory: "Low available memory or heavy swap use. Inspect web heap and worker memory.",
  oom: "Kernel memory kill detected. Check service restarts and memory limits.",
  postgres: "PostgreSQL unavailable. Check the loopback service and runtime receipt.",
  connections: "At least 80% of connections used. Inspect pooling and idle sessions.",
  blocked: "Lock waits or queries over 5 seconds. Check contention and fingerprints.",
  estio: "Estio health check failed. Check Caddy and the active slot.",
  substo: "Substo home check failed. Check its domain and Caddy route.",
  redis: "Redis check failed. Check the queue service before resuming workers.",
  services: "Process list or serving release unavailable. Check PM2 and the manifest.",
  web: "Active web slot offline. Check release and service readiness.",
  studio: "Studio worker offline. Check readiness and leases before restarting.",
  crm: "CRM queues unavailable. Check the serving worker and queue handoff.",
  scraper: "Scraper offline. Check queue connectivity.",
  relay: "Viewing relay offline. Verify the relay service.",
  crash: "Unexpected restart. Review service history and heap pressure.",
  loop: "Repeated restarts. Investigate the crash loop before retrying.",
  heap: "Heap exhaustion or high retained heap. Review memory trends and recent workload.",
  errors: "Application failures detected. Check the affected site and process below.",
  media: "Media checks incomplete or failed. Check R2 access and missing objects.",
  backups: "Backup checks need attention. Open Backups & recovery.",
  gap: "Sampling interrupted. Check cron and collector duration.",
} as const;
export type Issue = keyof typeof actions;
const issue = z.custom<Issue>((v) => typeof v === "string" && Object.hasOwn(actions, v));
// Keep the published and linked slots separate while deployment changes traffic.
export const switchEvidence = z.object({ published: slot, linked: slot, revision, leaseFresh: z.boolean() });
export const sample = z.object({
  switching: switchEvidence.optional(),
  at: count,
  release: release.nullable(),
  host: host.nullable(),
  db: database.nullable(),
  services: z.array(service).max(roles.length).nullable(),
  estio: z.boolean(),
  substo: z.boolean(),
  redis: z.boolean(),
  estioErrors: count,
  substoErrors: count,
  truncated: z.boolean(),
});
export type Sample = z.infer<typeof sample>;
export function issues(s: Sample, prior: Sample | null, media: boolean, backups: boolean) {
  const keys: Issue[] = [];
  const h = s.host,
    d = s.db;
  const busy = (v: typeof h) => v && ((v.cpu ?? 0) >= 90 || v.load >= v.cores * 1.5);
  if (!h) keys.push("host");
  else {
    if (h.free < 5 * 2 ** 30) keys.push("critical");
    else if (h.free < 8 * 2 ** 30) keys.push("disk");
    if (busy(h) && prior && s.at - prior.at <= 2 * interval && busy(prior.host)) keys.push("pressure");
    if (h.available < h.memory * 0.1 || (h.swap && h.swapped >= h.swap * 0.8)) keys.push("memory");
    if (h.oom) keys.push("oom");
  }
  if (!d) keys.push("postgres");
  else {
    if (d.connections >= d.limit * 0.8) keys.push("connections");
    if (d.locks || d.slow) keys.push("blocked");
  }
  for (const key of ["estio", "substo", "redis"] as const) if (!s[key]) keys.push(key);
  if (!s.services || !s.release) keys.push("services");
  else
    for (const role of [s.release.slot, "studio", "scraper", "relay"] as const) {
      if (!s.services.some((v) => v.role === role && v.online))
        keys.push(role === s.release.slot ? "web" : (role as Issue));
    }
  if (s.release && s.services) {
    const crm = s.services.find(v => v.role === "crm-" + s.release?.slot);
    const legacy = s.services.find(v => (v.role === "blue" || v.role === "green") && v.role !== s.release?.slot);
    const handover = crm?.queueState === "handover" && legacy?.online && legacy.phase === "draining";
    const unexpected = s.services.some(v => v.role !== crm?.role && v.queueState === "active");
    if (!crm?.online || (crm.queueState !== "active" && !handover) || unexpected) keys.push("crm");
  }
  if (s.services?.some((v) => v.crashes >= 3)) keys.push("loop");
  else if (s.services?.some((v) => v.crashes)) keys.push("crash");
  if (s.services?.some((v) => v.exhausted || (v.online && (v.peak ?? 0) >= 1500))) keys.push("heap");
  if (s.estioErrors + s.substoErrors > 0 || s.services?.some((v) => v.errors)) keys.push("errors");
  if (media) keys.push("media");
  if (backups) keys.push("backups");
  if (prior && s.at - prior.at > 2 * interval) keys.push("gap");
  return keys;
}
const point = z.object({
  at: count,
  cpu: pct.nullable(),
  ram: count.nullable(),
  swap: count.nullable(),
  load: count.nullable(),
  disk: count.nullable(),
  db: count.nullable(),
  connections: count.nullable(),
  waits: count.nullable(),
  reads: count.nullable(),
  active: count.nullable(),
  heap: count.nullable(),
  errors: count,
  restarts: count,
  estio: count,
  substo: count,
});
export type Point = z.infer<typeof point>;
export function project(s: Sample): Point {
  const h = s.host,
    d = s.db;
  return {
    at: s.at,
    cpu: h?.cpu ?? null,
    ram: h ? h.memory - h.available : null,
    swap: h?.swapped ?? null,
    load: h?.load ?? null,
    disk: h ? h.disk - h.free : null,
    db: d?.bytes ?? null,
    connections: d?.connections ?? null,
    waits: d?.waiting ?? null,
    active: d?.active ?? null,
    reads: d?.reads ?? null,
    heap: s.services?.find((v) => v.role === s.release?.slot)?.heap ?? null,
    errors: (s.services ?? []).reduce((n, v) => n + v.errors + v.exhausted, 0),
    restarts: (s.services ?? []).reduce((n, v) => n + v.crashes, 0),
    estio: s.estioErrors + Number(!s.estio),
    substo: s.substoErrors + Number(!s.substo),
  };
}
// Never store response bodies, redirect targets or exception text.
const probeFailure = z.union([
  z.number().int().min(100).max(599),
  z.enum(["timeout", "network error", "invalid response"]),
]);
export type ProbeFailure = z.infer<typeof probeFailure>;
export type ProbeFailures = Partial<Record<"estio" | "substo", [ProbeFailure, ProbeFailure]>>;
const event = z.object({
  probes: z.tuple([probeFailure, probeFailure]).optional(),
  switching: switchEvidence.optional(),
  key: issue,
  start: count,
  end: count.nullable(),
  revision: revision.nullable(),
});
const activity = z.object({
  ...diagnostics,
  at: count,
  since: count.optional(),
  restarts: count.optional(),
  revision: revision.nullable(),
  role: z.enum(roles),
  planned: z.boolean(),
  crashes: count,
  errors: count,
  exhausted: count,
  peak: count.nullable(),
});
export const report = z.object({
  activity: z.array(activity).max(80),
  latest: sample,
  points: z.array(point).max(2016),
  events: z.array(event).max(100),
  delivered: count.nullable(),
  notifyFailed: z.boolean(),
  duration: count,
});
export type Report = z.infer<typeof report>;
export function advance(last: Report | null, s: Sample, keys: Issue[], failures: ProbeFailures = {}): Report {
  const events = (last?.events ?? [])
    .filter((e) => e.end === null || e.end > s.at - 7 * day)
    .map((e) => (e.end === null && !keys.includes(e.key) ? { ...e, end: s.at } : e));
  for (const key of keys)
    if (!events.some((e) => e.key === key && e.end === null))
      events.unshift({
        key,
        start: s.at,
        end: null,
        revision: s.release?.revision ?? null,
        ...(key === "estio" || key === "substo" ? { probes: failures[key] } : {}),
        ...(s.switching && ["services", "crash", "loop", "estio", "substo"].includes(key)
          ? { switching: s.switching }
          : {}),
      });
  const points = (last?.points ?? []).filter((p) => p.at > s.at - 7 * day && p.at < s.at);
  points.push(project(s));
  const recent = (s.services ?? [])
    .filter((p) => p.crashes || p.errors || p.exhausted || p.planned || (p.peak ?? 0) >= 1500)
    .map((p) => activity.parse({
      ...p, at: s.at,
      revision: p.processRevision ?? (p.phase && p.phase !== "serving" ? null : s.release?.revision ?? null),
    }));
  const activityLog = [...recent, ...(last?.activity ?? []).filter((v) => v.at > s.at - 7 * day)].slice(0, 80);
  return {
    latest: s,
    activity: activityLog,
    points: points.slice(-2016),
    events: events.sort((a, b) => Number(!!a.end) - Number(!!b.end)).slice(0, 100),
    delivered: last?.delivered ?? null,
    notifyFailed: false,
    duration: 0,
  };
}
export function fresh(at: number | undefined, now: number, age = 2 * interval) {
  return at !== undefined && now >= at && now - at <= age;
}
