import { z } from "zod";
import {
  actions,
  ownership,
  queueOwners,
  database,
  fresh,
  minute,
  interval,
  report,
  sample,
  service,
  type Issue,
  type Report,
} from "../../lib/platform-health/report";
import { issue as backupIssue, issueText, type Issue as BackupIssue } from "../../lib/platform-backups/policy";

const labels: Record<Issue, string> = {
  host: "Host readings unavailable",
  disk: "Low disk space",
  critical: "Critical disk space",
  pressure: "High server load",
  memory: "Memory pressure",
  oom: "Kernel memory kill",
  postgres: "Database check failed",
  connections: "Database connection pressure",
  blocked: "Slow or blocked queries",
  estio: "Estio check failed",
  substo: "Substo check failed",
  redis: "Redis check failed",
  handoff: "Deployment handoff overdue",
  services: "Service status unknown",
  web: "Active web process offline",
  studio: "Studio worker offline",
  crm: "CRM queues unavailable",
  scraper: "Scraper offline",
  relay: "Viewing relay offline",
  crash: "Unexpected restart",
  loop: "Repeated restarts",
  heap: "High or exhausted JavaScript heap",
  errors: "Application errors",
  media: "Media verification issue",
  backups: "Backup checks failed",
  gap: "Monitoring gap",
};
const priority: Issue[] = [
  "estio",
  "substo",
  "web",
  "postgres",
  "critical",
  "loop",
  "oom",
  "redis",
  "heap",
  "errors",
];
// Retain the first bad sample for checks that may clear between two Mac polls.
const onset = report.shape.points.element
  .pick({
    cpu: true,
    ram: true,
    swap: true,
    load: true,
    disk: true,
    connections: true,
    waits: true,
    active: true,
    heap: true,
    errors: true,
    restarts: true,
    estio: true,
    substo: true,
  })
  .partial();
const checks = report.shape.events.element
  .pick({
    memory: true,
    owners: true,
    prior: true,
    verified: true,
    fatalAt: true,
    dualAt: true,
    key: true,
    start: true,
    end: true,
    switching: true,
    probes: true,
  })
  .extend({ revision: report.shape.events.element.shape.revision.optional(), onset: onset.optional() });
export const brief = sample
  .pick({
    at: true,
    rollout: true,
    release: true,
    host: true,
    estio: true,
    substo: true,
    redis: true,
    estioErrors: true,
    substoErrors: true,
    truncated: true,
  })
  .extend({
    owners: ownership.optional(),
    db: database
      .pick({ connections: true, limit: true, locks: true, slow: true, waiting: true, latency: true })
      .nullable(),
    services: z
      .array(
        service.pick({
          role: true,
          crashes: true,
          errors: true,
          exhausted: true,
          phase: true,
          peak: true,
          forwardLoops: true,
          forwardBusy: true,
          forwardTimeouts: true,
        }),
      )
      .max(7),
    events: z.array(checks).max(48),
    activity: report.shape.activity.element.array().max(8).optional(),
    backups: z.array(backupIssue).max(16),
    baseline: report.shape.points.element.pick({ at: true, disk: true, ram: true }).nullable(),
  })
  .refine(
    (b) =>
      b.at < 8640000000000000 &&
      (!b.release || b.release.at < 8640000000000000) &&
      b.events.every((e) => e.start <= b.at && (e.end === null || (e.end >= e.start && e.end <= b.at))),
  );
export type Brief = z.infer<typeof brief>;
export type Kind = "incident" | "recovery" | "test";
export function summarize(r: Report, backups: BackupIssue[] = []): Brief {
  const events = r.events.filter((e) => e.end === null);
  const closed = r.events.filter((e) => e.end !== null).sort((a, b) => b.end! - a.end!);
  for (const e of closed) if (!events.some((other) => other.key === e.key)) events.push(e);
  // Use one continuous window only. A gap or missing host sample breaks the comparison.
  let baseline = null;
  for (let i = r.points.length - 2; i >= 0; i--) {
    const p = r.points[i];
    if (
      p.at >= r.points[i + 1].at ||
      r.points[i + 1].at - p.at > 2 * interval ||
      r.latest.at - p.at > 60 * minute ||
      p.disk === null ||
      p.ram === null
    )
      break;
    baseline = p;
  }
  return brief.parse({
    baseline,
    activity: r.activity.filter((a) => fresh(a.at, r.latest.at, 60 * minute)).slice(0, 8),
    ...r.latest,
    owners: queueOwners(r.latest),
    events,
    backups,
    services:
      r.latest.services?.filter((s) => s.crashes || s.errors || s.exhausted || (s.peak ?? 0) >= 1500) ?? [],
  });
}

const rank = (key: Issue) => (priority.includes(key) ? priority.indexOf(key) : priority.length);
export function openChecks(b: Brief) {
  return b.events
    .filter((e) => e.end === null)
    .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
}
const utc = (n: number) => new Date(n).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const gib = (n: number) => (n / 2 ** 30).toFixed(2) + " GiB";
const probe = (ok: boolean) => (ok ? "responding" : "check failed");
export function describe(b: Brief, kind: Kind, prior: string) {
  const open = openChecks(b);
  const cleared = b.events.filter((e) => e.end !== null && prior.split(",").includes(e.key));
  const main = kind === "recovery" ? cleared : open;
  const headline = main.length
    ? " - " + labels[main[0].key] + (main.length > 1 ? " +" + (main.length - 1) : "")
    : "";
  const subject = kind === "test" ? "Test" : (kind === "recovery" ? "Recovered" : "Alert") + headline;
  const lines = [
    kind === "test"
      ? "This is a delivery test. It did not trigger an incident."
      : kind === "recovery"
        ? "The monitored checks have returned to normal."
        : "System Health needs attention.",
    `${utc(b.at)} | Estio ${probe(b.estio)} | Substo ${probe(b.substo)}`,
    ...(!b.estio || !b.substo
      ? ["A failed probe can indicate an access problem. It does not confirm a complete outage."]
      : []),
    "",
  ];
  function addProbes(e: Brief["events"][number]) {
    if (!e.probes || (e.key !== "estio" && e.key !== "substo")) return;
    const [first, second] = e.probes.map((reason) => {
      if (typeof reason === "number") return "returned HTTP " + reason;
      if (reason === "timeout") return "timed out";
      return reason === "network error" ? "failed with a network error" : "returned an invalid response";
    });
    lines.push(`The first check ${first}. The retry after five seconds ${second}.`);
  }
  for (const [i, e] of open.entries()) {
    lines.push(`${i + 1}. ${actions[e.key]} First seen ${utc(e.start)}.`);
    addProbes(e);
    if (e.key === "backups") for (const k of b.backups) lines.push("- " + issueText[k] + ".");
  }
  for (const e of cleared) {
    const duration = Math.round((e.end! - e.start) / minute);
    lines.push(`Cleared at ${utc(e.end!)} - ${labels[e.key]} (observed for ${duration} min).`);
    addProbes(e);
  }
  if (kind === "recovery") lines.push("Check for a repeat before closing the incident.");
  const h = b.host,
    d = b.db;
  const cpu = h?.cpu == null ? "unknown" : h.cpu + "%";
  lines.push(
    "",
    "Latest readings",
    h
      ? `Free disk ${gib(h.free)}. Available memory ${gib(h.available)}. Swap used ${gib(h.swapped)}. CPU ${cpu}. Load ${h.load.toFixed(2)} on ${h.cores} cores.`
      : "Host readings unavailable.",
    (d
      ? `PostgreSQL ${d.latency} ms, ${d.connections}/${d.limit} connections, ${d.locks} lock waits, ${d.slow} over 5 s.`
      : "Database reading unavailable.") +
      " Redis " +
      probe(b.redis) +
      ".",
    `Recorded request errors for Estio ${b.estioErrors}, Substo ${b.substoErrors}.` +
      (b.truncated ? " Log coverage is incomplete." : ""),
  );
  const priorHost = b.baseline;
  if (
    h &&
    priorHost &&
    priorHost.disk !== null &&
    priorHost.ram !== null &&
    priorHost.at < b.at &&
    fresh(priorHost.at, b.at, 60 * minute)
  ) {
    const delta = (bytes: number) => {
      const mb = Math.round(bytes / 2 ** 20);
      return mb === 0 ? "changed by less than 1 MiB" : (mb > 0 ? "rose by " : "fell by ") + Math.abs(mb) + " MiB";
    };
    lines.push(
      `Over ${Math.round((b.at - priorHost.at) / minute)} min, disk use ${delta(h.disk - h.free - priorHost.disk)} and memory use ${delta(h.memory - h.available - priorHost.ram)}.`,
    );
  }
  for (const p of b.services) {
    lines.push(
      `${p.role} had ${p.crashes} unexpected restarts, ${p.errors} errors, ${p.exhausted} heap failures` +
        (p.peak === null ? "." : `, peak heap ${p.peak} MiB.`) +
        (p.phase ? ` Slot state: ${p.phase}.` : ""),
    );
    if (p.forwardLoops || p.forwardBusy || p.forwardTimeouts) {
      lines.push(
        `Server Actions on ${p.role} had ${p.forwardLoops ?? 0} blocked repeat forwards, ${p.forwardBusy ?? 0} capacity refusals and ${p.forwardTimeouts ?? 0} header timeouts.`,
      );
    }
  }
  if (b.release)
    lines.push(`Active release ${b.release.revision} (${b.release.slot}), published ${utc(b.release.at)}.`);
  if (b.owners && [...open, ...cleared].some((e) => e.key === "crm" || e.key === "handoff"))
    lines.push("Current CRM workers · blue " + b.owners.blue + " · green " + b.owners.green + ".");
  for (const e of [...open, ...cleared]) {
    if (e.owners) lines.push("CRM at onset · blue " + e.owners.blue + " · green " + e.owners.green + ".");
    if (e.fatalAt) lines.push("Heap exhaustion confirmed at " + utc(e.fatalAt) + ".");
    if (e.dualAt) lines.push("Both CRM workers claimed ownership at " + utc(e.dualAt) + ".");
    if (e.prior)
      lines.push(
        labels[e.key] +
          " also occurred at " +
          utc(e.prior.start) +
          " on " +
          (e.prior.revision ?? "an unknown revision") +
          ".",
      );
  }
  const transition = [...open, ...cleared].find((e) => e.switching)?.switching;
  if (transition) {
    lines.push(
      `At the alert, the live link pointed to ${transition.linked} while the manifest still named ${transition.published} (${transition.revision}).`,
    );
    lines.push(
      transition.leaseFresh
        ? "A deployment heartbeat matched. Check publication and process restart counters before treating this as a crash."
        : "No matching recent deployment heartbeat. Verify the serving slot and release manifest.",
    );
  }
  return { subject, lines };
}

// An optional extension must never invalidate the backup monitor's 4 KiB receipt.
export function withBrief<T extends object>(receipt: T, r: Report | null, now: number, backups: BackupIssue[]) {
  if (!r || !fresh(r.latest.at, now)) return receipt;
  const health = summarize(r, backups);
  const starts = new Map(r.points.map((p) => [p.at, p]));
  for (const e of health.events) {
    if (e.end !== null && !fresh(e.end, now, 60 * minute)) continue;
    const p = starts.get(e.start);
    if (!p) continue;
    switch (e.key) {
      case "memory":
      case "oom":
      case "heap":
        e.onset = { ram: p.ram, swap: p.swap, heap: p.heap, restarts: p.restarts };
        break;
      case "disk":
      case "critical":
        e.onset = { disk: p.disk };
        break;
      case "pressure":
        e.onset = { cpu: p.cpu, load: p.load, active: p.active };
        break;
      case "blocked":
      case "connections":
        e.onset = { connections: p.connections, active: p.active, waits: p.waits };
        break;
      case "crash":
      case "loop":
      case "errors":
        e.onset = { restarts: p.restarts, errors: p.errors, heap: p.heap, estio: p.estio, substo: p.substo };
        break;
    }
  }
  const value = { ...receipt, health };
  // Prefer active incidents to historical context if a receipt is near the size limit.
  const fits = () => Buffer.byteLength(JSON.stringify(value)) <= 4096;
  if (fits()) return value;
  health.events = health.events.filter((e) => e.end === null || fresh(e.end, now, 60 * minute));
  // Remove redundant service summaries before discarding incident-time evidence.
  if (!fits() && health.activity?.length)
    health.services = health.services.filter(
      (s) => !health.activity?.some((a) => a.role === s.role && a.at === health.at),
    );
  if (!fits()) for (const a of health.activity ?? []) delete a.work;
  while (health.activity?.length && !fits()) health.activity.pop();
  if (!fits()) for (const e of health.events) delete e.onset;
  if (!fits()) for (const e of health.events) delete e.probes;
  while (!fits() && health.events.at(-1)?.end != null) health.events.pop();
  if (!fits()) health.services = [];
  if (!fits()) delete health.rollout;
  if (!fits()) for (const e of health.events) delete e.prior;
  return fits() ? value : receipt;
}
