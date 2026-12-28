import "server-only";
import { PrismaClient } from "@prisma/client";
import { closedReviewCheckOnly, reportedReviewMode, reviewEnabled } from "../auth/dearbuild-review-http";
import { databaseUrl } from "../database-url";
import db from "../db";

const role = "estio_review_app";
let pool: { source: string; password: string; client: PrismaClient } | undefined;

// The login that locks admission must also own the actual Note transaction.
// Never change the application-wide datasource or borrow the operator login.
export function reviewDatabase() {
  const mode = reportedReviewMode();
  if (mode === "legacy" && !pool && process.env.DEARBUILD_REVIEW_CHECK_ONLY === undefined) return db;
  if (mode !== "reported" || !reviewEnabled()) throw Error("Review database unavailable");
  return privatePool();
}

// Never expose the database client to a check-only caller.
export async function checkReviewAdmissionClosed() {
  if (!closedReviewCheckOnly() && !reviewEnabled()) return false;
  const client = privatePool();
  const [row] = await client.$queryRaw<{ ready: boolean; closed: boolean }[]>`
    SELECT review_access.ready() AS ready, review_admission.sample(true) IS NULL AS closed`;
  return row?.ready === true && row.closed === true;
}

function privatePool() {
  const source = process.env.DATABASE_URL;
  const password = process.env.DEARBUILD_REVIEW_DB_PASSWORD;
  if (!source || !password ||
      !/^[0-9a-f]{64}$/.test(password) || password === process.env.DEARBUILD_REPORTED_LAUNCH_KEY ||
      password === process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY)
    throw Error("Review database unavailable");
  if (pool) {
    if (pool.source !== source || pool.password !== password) throw Error("Restart Review before changing credentials");
    return pool.client;
  }
  const url = new URL(databaseUrl(source, process.env.NODE_ENV !== "production"));
  const keys = [...url.searchParams.keys()];
  if (!url.username || url.username === role || url.password === password || url.hash ||
      url.hostname.endsWith(".pooler.supabase.com") || !url.pathname.slice(1) ||
      new Set(keys).size !== keys.length ||
      keys.some(k => !["host","schema","sslmode","connection_limit","connect_timeout","pool_timeout"].includes(k)) ||
      (url.searchParams.has("host") && !url.searchParams.get("host")!.startsWith("/")) ||
      (url.searchParams.has("schema") && url.searchParams.get("schema") !== "public"))
    throw Error("Review requires a direct database connection");
  url.username = role;
  url.password = password;
  url.searchParams.set("connection_limit","4");
  pool = { source, password, client: new PrismaClient({ datasourceUrl: url.href }) };
  return pool.client;
}
