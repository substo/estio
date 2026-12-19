import { z } from "zod";

export const hour = 3600000;
export const prefix = "postgres-backups/estio/";
export const path = "/admin/platform/backups";
export const snapshotKey = prefix + "monitor/server.json";
export const macKey = prefix + "monitor/mac.json";
const iso = z.string().datetime();
const size = z.number().int().positive().max(4 * 1024 ** 3);
export const archiveKey = /^postgres-backups\/estio\/scheduled\/(\d{4}-\d\d-\d\d)\/\1T\d{6}\.\d{3}Z-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.tar\.age$/;
export const receipt = z.object({
  key: z.string().regex(archiveKey), bytes: size, sha256: z.string().regex(/^[a-f0-9]{64}$/), verifiedAt: iso,
});
export type Receipt = z.infer<typeof receipt>;
export const issueText = {
  missing: "No trustworthy backup receipt",
  late: "No verified backup in the last 14 hours",
  failed: "The last backup attempt failed",
  storage: "Could not confirm the latest archive in R2",
  disk: "Less than 8 GiB free on the server",
  schedule: "Backup schedule unavailable",
  monitor: "Backup monitor has not reported in 20 minutes",
  database: "Database check failed",
  review: "Older backups need a retention review",
  drill: "Restore test failed, missing or older than 30 days",
  mac: "Mac monitor has not checked in for an hour",
  mirror: "The Mac could not verify its copy",
  queue: "A backup request has waited over 30 minutes",
  delivery: "Could not confirm admin notifications",
} as const;
export type Issue = keyof typeof issueText;
export const issue = z.custom<Issue>(v => typeof v === "string" && Object.hasOwn(issueText, v));
export const drill = z.object({ at: iso, tables: z.number().int().positive(), migrations: z.number().int().positive(), media: z.number().int().nonnegative() });
export const macReport = z.object({ agent:z.unknown().optional(), allowance: z.unknown().optional(), briefs: z.unknown().optional(), at: iso, digest: z.string().regex(/^[a-f0-9]{64}$/).nullable() });
export const heartbeat = z.object({ at: iso, latest: receipt.nullable(), problems: z.array(issue) });
export const snapshot = heartbeat.extend({
  free: z.number().nonnegative(), dbBytes: z.number().nonnegative(), macAt: iso.nullable(),
  drill: drill.nullable(), recent: z.array(z.object({ at: iso, bytes: size })).max(12),
  total: z.number().int().nonnegative(), stored: z.number().nonnegative(), review: z.number().int().nonnegative(),
  reviewBytes: z.number().nonnegative(), lastFailure: iso.nullable(), schedule: z.boolean(),
  lastAlert: iso.nullable(), journalActive: z.boolean().nullable(),
});
export type Snapshot = z.infer<typeof snapshot>;

export function fresh(at: string | null | undefined, now: number, maxAge: number) {
  const age = now - Date.parse(at || "");
  return age >= 0 && age <= maxAge;
}
export function nextRun(now: number) {
  const day = Math.floor(now / (24 * hour)) * 24 * hour;
  return new Date([2,14,26].map(h => day + h * hour + 17 * 60000).find(t => t > now)!).toISOString();
}
export function problemsAt(s: Snapshot | null, now: number, requested?: string | null): Issue[] {
  const out = new Set<Issue>(s?.problems);
  if (!fresh(s?.at, now, hour / 3)) out.add("monitor");
  if (!s?.latest) out.add("missing");
  else if (!fresh(s.latest.verifiedAt, now, 14 * hour)) out.add("late");
  if (requested && !fresh(requested, now, hour / 2)) out.add("queue");
  return [...out];
}

export type Stored = { key: string; at: string; bytes: number };
// Never select manual exports, unknown formats, future objects or the current recovery point.
// Within each UTC week and month keep the newest copy. Objects can satisfy multiple rules.
export function retention(objects: Stored[], latest: string, now: number) {
  const rows = objects.filter(o => archiveKey.test(o.key) && size.safeParse(o.bytes).success &&
    iso.safeParse(o.at).success && Date.parse(o.at) <= now).sort((a,b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key));
  if (!rows.some(o => o.key === latest)) throw Error("Incomplete inventory");
  const weeks = new Set<number>(), months = new Set<string>();
  const review = rows.filter((row, i) => {
    const t = Date.parse(row.at), age = now - t;
    const week = Math.floor((t + 3 * 24 * hour) / (7 * 24 * hour)), month = row.at.slice(0,7);
    const keep = row.key === latest || i < 2 || age <= 14*24*hour ||
      (age <= 56*24*hour && !weeks.has(week)) || (age <= 366*24*hour && !months.has(month));
    weeks.add(week); months.add(month);
    return !keep;
  });
  const sum = (items: Stored[]) => items.reduce((n,r) => n + r.bytes, 0);
  return { review, bytes: sum(review), stored: sum(rows), total: rows.length, recent: rows.slice(0,12).map(({at,bytes}) => ({at,bytes})) };
}
