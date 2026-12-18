/** Shared fakes for the connections tests. No network, no database, no real secret: the key below is a test constant. */
import type { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import type { ProviderFetcher } from "./provider-http";

export const TEST_ENV: Record<string, string> = {
  STUDIO_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"),
  STUDIO_TRENDS_META_ESTIO_APP_ID: "meta-app-1", STUDIO_TRENDS_META_ESTIO_APP_SECRET: "meta-secret-1",
  STUDIO_TRENDS_TIKTOK_ESTIO_CLIENT_KEY: "tt-key-1", STUDIO_TRENDS_TIKTOK_ESTIO_CLIENT_SECRET: "tt-secret-1",
  STUDIO_TRENDS_TIKTOK_ESTIO_PRODUCT_ACCESS: "display_api",
};

export interface RecordedCall { fn: string; args: Record<string, unknown> }
/** A fake StudioDb. `call` handlers are looked up by function name; rows come from `rows`. */
export function fakeDb(options: { call?: Record<string, (args: Record<string, unknown>) => unknown>; rows?: (sql: string, values: unknown[]) => unknown[] } = {}) {
  const calls: RecordedCall[] = [];
  const queries: { sql: string; values: unknown[] }[] = [];
  const db: StudioDb = {
    async call<T>(fn: string, args: Record<string, unknown> = {}) {
      calls.push({ fn, args });
      const handler = options.call?.[fn];
      if (!handler) throw new Error(`unexpected call ${fn}`);
      return handler(args) as T;
    },
    async rows<T>(query: Prisma.Sql) { queries.push({ sql: query.sql, values: query.values }); return (options.rows?.(query.sql, query.values) ?? []) as T[]; },
    async one<T>(query: Prisma.Sql) { queries.push({ sql: query.sql, values: query.values }); return ((options.rows?.(query.sql, query.values) ?? [])[0] ?? null) as T | null; },
  };
  return { db, calls, queries };
}

export interface FetchLog { url: string; method: string; headers: Record<string, string>; body: string | null }
/** A fetcher that answers from a route table by `METHOD host/path` prefix and records every request. */
export function fakeFetcher(routes: Record<string, unknown | ((log: FetchLog) => unknown)>) {
  const log: FetchLog[] = [];
  const fetcher: ProviderFetcher = async (url, init) => {
    const entry: FetchLog = { url, method: init.method, headers: init.headers ?? {}, body: init.body ?? null };
    log.push(entry);
    const u = new URL(url);
    const key = Object.keys(routes).find(k => `${init.method} ${u.host}${u.pathname}`.startsWith(k));
    if (!key) throw new Error(`unexpected request ${init.method} ${u.host}${u.pathname}`);
    const raw = routes[key];
    const answer = typeof raw === "function" ? (raw as (l: FetchLog) => unknown)(entry) : raw;
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { fetcher, log };
}
export const failing = (status: number, body: unknown = { error: { message: "no" } }) => new Response(JSON.stringify(body), { status });
