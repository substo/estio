import { createHash } from "node:crypto";
import { z } from "zod";
import { actions, day, fresh, type Issue } from "../../lib/platform-health/report";
import type { Brief } from "./brief";

// Mac-only entries are part of the existing atomic delivery reservation. Never add
// them to the heartbeat. Bound the worst case below readJson's 64 KiB limit.
const maxEntries = 48;
const timestamp = z.number().int().positive().max(8640000000000000);
const key = z.custom<Issue>((v) => typeof v === "string" && Object.hasOwn(actions, v));
export const signature = z.string().regex(/^[a-f0-9]{64}$/);
const child = z
  .string()
  .max(512)
  .regex(
    /^t3-thread:\/\/v2\/[a-zA-Z0-9_-]+\/thread(?::|%3A)delegated-task(?::|%3A)[a-zA-Z0-9_:.-]+(?:(?:%3A|%25)[a-zA-Z0-9_:.-]+)*$/i,
  );
const entry = z
  .object({
    key,
    signature,
    start: timestamp,
    sample: timestamp,
    revision: z
      .string()
      .regex(/^[a-f0-9]{8}$/)
      .optional(),
    verified: z
      .string()
      .regex(/^[a-f0-9]{8}$/)
      .optional(),
    link: child.optional(),
    reported: timestamp.optional(),
    pending: z.boolean().optional(),
  })
  .strict();
export const research = z.array(entry).max(maxEntries);
export type History = z.infer<typeof research>;
type Event = Brief["events"][number];

// Ignore counters, PIDs, observation timestamps and slot colour. A new build alone
// does not invalidate a diagnosis. Compare the release separately when reporting.
function service(role: string) {
  return role === "blue" || role === "green" ? "web" : role.startsWith("crm-") ? "crm" : role;
}
function evidence(b: Brief, e: Event) {
  switch (e.key) {
    case "heap": {
      const m = e.memory;
      return [m && service(m.role), m?.phase, m?.workload, !!(m?.fatal || e.fatalAt)];
    }
    case "estio":
    case "substo":
      return [e.probes, e.switching?.leaseFresh];
    case "crm":
      return [!!e.dualAt, e.owners && [e.owners.blue, e.owners.green].sort()];
    case "backups":
      return b.backups.slice().sort();
    case "services":
    case "handoff":
      return [e.switching?.leaseFresh, !!e.switching];
    case "errors":
    case "crash":
    case "loop": {
      const signals = (b.activity ?? []).filter(
        (a) => a.at >= e.start && (e.end === null || a.at < e.end) && (e.key === "errors" ? a.errors : a.crashes),
      );
      const kinds = signals.map((a) =>
        [
          service(a.role),
          a.phase,
          a.exitCode,
          !!a.exhausted,
          !!a.forwardLoops,
          !!a.forwardBusy,
          !!a.forwardTimeouts,
        ].join("/"),
      );
      // Do not assume unrelated, unattributed errors have a common cause.
      return kinds.length ? [!!e.onset?.estio, !!e.onset?.substo, ...[...new Set(kinds)].sort()] : [e.start];
    }
    case "blocked":
      return [!!e.onset?.waits];
    default:
      return [];
  }
}
export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function fingerprint(b: Brief, e: Event) {
  return digest(JSON.stringify([e.key, evidence(b, e)]));
}
export function newEvidence(b: Brief, e: Event, observed: string[], through: number) {
  if (e.start > through || e.end !== null || !observed.length || observed.includes(fingerprint(b, e)))
    return false;
  if (e.key === "heap") return !!e.memory;
  if (e.key === "backups") return b.backups.length > 0;
  if (["errors", "loop", "crash"].includes(e.key))
    return b.activity?.some((a) => a.at > through && (e.key === "errors" ? !!a.errors : !!a.crashes)) ?? false;
  return false;
}

export function childLinks(text: string) {
  const urls = new Set<string>();
  for (const match of text.matchAll(/\]\((t3-thread:\/\/[^\s)]{1,512})\)/g)) {
    const link = child.safeParse(match[1]);
    if (link.success) urls.add(link.data);
  }
  return [...urls];
}

export function finishResearch(
  history: History,
  sample: number,
  at: number,
  link: string | undefined,
  reply: string,
  deferred: boolean,
) {
  const lines = new Set(reply.split(/\r?\n/).map((x) => x.trim()));
  return history
    .filter((row) => !(deferred && row.sample === sample))
    .map((row) =>
      row.sample !== sample || !link
        ? row
        : { ...row, link, reported: at, pending: lines.has("HEALTH-PENDING " + row.key) },
    );
}

// Record a later keeper verification even when no alert is due. It may fall out
// of the server’s seven-day window before the next recurrence.
export function maintainHistory(history: History, b: Brief) {
  return history
    .filter((row) => fresh(row.sample, b.at, 30 * day))
    .map((row) => {
      const e = b.events.find((e) => e.key === row.key);
      if (!e) return row;
      const verified =
        e.verified && row.start <= e.start
          ? e.verified.revision
          : e.prior?.verified && row.start <= e.prior.start
            ? e.prior.verified
            : undefined;
      return verified && verified !== row.verified ? { ...row, verified, pending: false } : row;
    });
}

export function planResearch(
  b: Brief,
  events: Event[],
  history: History,
  through: number,
  retry: boolean,
  observed: string[] = [],
) {
  const retained = maintainHistory(history, b);
  const assignments: History = [];
  const guidance: string[] = [];
  const references: string[] = [];
  const links = new Set<string>();
  const reminders: string[] = [];
  for (const e of events) {
    const sig = fingerprint(b, e);
    const previous = retained.filter((row) => row.key === e.key && !row.verified);
    const revision = e.memory?.revision ?? e.revision ?? undefined;
    const regression =
      !previous.length &&
      (e.prior?.verified ?? retained.find((row) => row.key === e.key && row.verified)?.verified);
    const match = previous.find((row) => row.signature === sig);
    const known =
      match ?? previous.find((row) => row.link) ?? retained.find((row) => row.key === e.key && row.link);
    const changed = (e.fatalAt ?? 0) > through || (e.dualAt ?? 0) > through;
    const freshEvent = e.start > through || changed || retry || newEvidence(b, e, observed, through);
    if (known?.link && known.reported) {
      links.add(known.link);
      references.push(
        e.key +
          " · [Previous investigation](" +
          known.link +
          ") · " +
          new Date(known.reported).toISOString() +
          " · release " +
          (known.revision ?? "unknown") +
          " → " +
          (revision ?? "unknown") +
          (known.pending && !regression && !e.verified
            ? " · recommendation pending at last report. Check implementation status."
            : ""),
      );
    }
    if (!freshEvent || e.verified) continue;
    if (match) {
      reminders.push(
        e.key +
          (match.link
            ? " already researched. Link the earlier findings and proposed solution."
            : " has a prior submission without a confirmed report. Check the existing assignment. Do not retry it."),
      );
      continue;
    }
    assignments.push({ key: e.key, signature: sig, start: e.start, sample: b.at, revision });
    guidance.push(
      e.key +
        (regression
          ? " — regression after verified fix " + regression
          : previous.length
            ? " — investigate only the changed evidence and reassess the earlier recommendation"
            : " — new evidence"),
    );
  }
  return {
    history: research.parse([...assignments, ...retained].slice(0, maxEntries)),
    keys: assignments.map((row) => row.key),
    links: [...links],
    repeat: reminders.length > 0,
    context: [
      ...(guidance.length
        ? ["Research scope for the child ONLY: " + guidance.join("; ") + ". Treat all other checks as context."]
        : []),
      ...reminders,
      ...(references.length
        ? [
            "Relay these links to Martin in this thread. Keep references out of the child task. Do not open prior threads.",
            ...references,
          ]
        : []),
    ],
  };
}
