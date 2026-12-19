import { execFileSync } from "node:child_process";
import { z } from "zod";
import { database, statement } from "../../lib/platform-health/report";

export type Query = (sql: string) => unknown;
// The caller first validates the serving receipt. Never pass a URI in argv.
export function runtimeQuery(): Query {
  const u = new URL(process.env.DATABASE_URL!);
  if (u.hostname !== "127.0.0.1" || u.port !== "5432" || u.username !== "estio_app" || u.pathname !== "/estio")
    throw Error();
  return (sql) =>
    JSON.parse(
      execFileSync("/usr/lib/postgresql/17/bin/psql", ["-XwqAt", "-v", "ON_ERROR_STOP=1"], {
        input: sql,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"],
        maxBuffer: 256 * 1024,
        timeout: 4000,
        env: {
          NODE_ENV: "production",
          PGHOST: u.hostname,
          PGPORT: u.port,
          PGDATABASE: "estio",
          PGUSER: u.username,
          PGPASSWORD: decodeURIComponent(u.password),
          PGCONNECT_TIMEOUT: "2",
          PGAPPNAME: "system-health",
          PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=1500 -c lock_timeout=300",
        },
      }),
    );
}

const totals = `SELECT json_build_object('bytes',pg_database_size(datname),'connections',
 (SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend'),
 'limit',current_setting('max_connections')::int,'active',a.active,'waiting',a.waiting,'locks',a.locks,'slow',a.slow,
 'transactions',xact_commit+xact_rollback,'reads',blks_read,'epoch',concat(pg_postmaster_start_time(),stats_reset))
 FROM pg_stat_database CROSS JOIN (
 SELECT count(*) AS active, count(wait_event_type) AS waiting,
 count(*) FILTER(WHERE wait_event_type='Lock') AS locks,
 count(*) FILTER(WHERE clock_timestamp()-query_start>interval '5 seconds') AS slow
 FROM pg_stat_activity WHERE datname=current_database() AND usename=current_user AND state='active' AND pid<>pg_backend_pid()
 ) a WHERE datname=current_database()`;
// PostgreSQL 17 discards statement text inside the extension. Include the per-entry
// reset time so an evicted or selectively reset fingerprint starts a new baseline.
const top = `SELECT coalesce(json_agg(t),'[]') FROM (
 SELECT left(encode(sha256(queryid::text::bytea),'hex'),12) AS id, calls,total_exec_time AS ms,
 shared_blks_read AS blocks,rows,stats_since::text AS since
 FROM extensions.pg_stat_statements(false)
 WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND userid=current_user::regrole AND toplevel AND queryid IS NOT NULL
 ORDER BY greatest(total_exec_time,shared_blks_read,rows/100.0) DESC,queryid LIMIT 256
 ) t`;
const counter = statement.extend({ since: z.string().max(64) });
export const baseline = z.object({
  transactions: z.number(),
  reads: z.number(),
  epoch: z.string().max(128),
  entries: z.array(counter).max(256).nullable(),
});
type Baseline = z.infer<typeof baseline>;
export function deltas(now: Baseline, old: Baseline | null) {
  const valid = old && old.epoch === now.epoch && old.transactions <= now.transactions && old.reads <= now.reads;
  const entries = new Map(((valid && old.entries) || []).map((x) => [x.id, x]));
  const statements =
    now.entries
      ?.flatMap((x) => {
        const p = entries.get(x.id);
        if (
          !p ||
          x.since !== p.since ||
          x.calls <= p.calls ||
          x.ms < p.ms ||
          x.blocks < p.blocks ||
          x.rows < p.rows
        )
          return [];
        const calls = x.calls - p.calls,
          ms = Math.round((x.ms - p.ms) / calls),
          blocks = x.blocks - p.blocks,
          rows = x.rows - p.rows;
        if (ms < 250 && !(calls >= 3 && (blocks >= 1024 || rows >= 10000))) return [];
        return [{ id: x.id, calls, ms, blocks, rows }];
      })
      .sort((a, b) => b.ms * b.calls - a.ms * a.calls)
      .slice(0, 5) ?? null;
  return {
    transactions: valid ? now.transactions - old.transactions : null,
    reads: valid ? now.reads - old.reads : null,
    reset: !!old && !valid,
    statements,
    baseline: !valid || !old.entries,
  };
}
export function postgres(query: Query, old: Baseline | null) {
  const start = Date.now();
  const data = query(totals) as Omit<Baseline, "entries">;
  const latency = Date.now() - start;
  let entries = null;
  try {
    entries = z.array(counter).max(256).parse(query(top));
  } catch {
    /* Missing extension or read privilege. */
  }
  const next = baseline.parse({ ...data, entries });
  return { next, db: database.parse({ ...data, latency, ...deltas(next, old) }) };
}
