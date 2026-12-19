import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { TestContext } from "node:test";

// Never accept a database URL. Each test process gets its own private Unix socket.
export async function buildTestDatabase(t: TestContext, bin: string) {
  assert.equal(globalThis.prisma, undefined, "Run this fixture in a fresh test process");
  const dir = mkdtempSync("/tmp/dearbuild-test-");
  const pg = (cmd: string, ...args: string[]) => execFileSync(`${bin}/${cmd}`, args, { env: { NODE_ENV: "test", LC_ALL: "C", PATH: process.env.PATH } });
  let started = false;
  let disconnect: (() => Promise<void>) | undefined;
  t.after(async () => {
    try { await disconnect?.(); }
    finally {
      if (started) pg("pg_ctl", "-D", dir + "/db", "-m", "immediate", "-w", "stop");
      rmSync(dir, { recursive: true, force: true });
    }
  });
  pg("initdb", "-D", dir + "/db", "--username=fixture", "--encoding=UTF8", "--no-locale", "--auth=trust");
  pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55439`, "-w", "start");
  started = true;
  const sql = (...args: string[]) => pg("psql", "-X", "-h", dir, "-p", "55439", "-U", "fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args);
  sql("-c", 'CREATE TABLE "User" (id text PRIMARY KEY)');
  for (const migration of [
    "20261103120000_build_workspace",
    "20261104120000_build_talk",
    "20261219311000_dearbuild_project_foundation",
    "20261219312000_dearbuild_worker_admission",
  ]) {
    sql("-f", `prisma/migrations/${migration}/migration.sql`);
  }
  const url = `postgresql://fixture@127.0.0.1:55439/postgres?host=${encodeURIComponent(dir)}`;
  process.env.DATABASE_URL = process.env.DIRECT_URL = url;
  process.env.BUILD_RELEASE_MANIFEST = dir + "/absent";
  const { default: db } = await import("../db");
  disconnect = () => db.$disconnect();
  return { db, sql, url, dir };
}
