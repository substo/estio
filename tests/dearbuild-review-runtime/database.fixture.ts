import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { member, reviewFixture } from "../../lib/build/review-authority.test.fixture";
import { build } from "./runtime.fixture";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function setup(t: TestContext, browser = false) {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin && process.env.NODE_ENV === "test");
  assert.ok(/^\/(private\/)?tmp\/dearbuild-suite\.[^/]+$/.test(process.cwd()));
  for (const path of ["node_modules/prisma", "node_modules/@prisma/client", "node_modules/.prisma/client"]) {
    assert.ok(realpathSync(path) === join(process.cwd(), path));
  }
  const fixture = build(t, browser);
  const { db, sql, url } = await reviewFixture(t, bin);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  sql("-c", member + `; UPDATE "BuildProjectMember" SET role='OWNER';
    CREATE TABLE fixture_admission (generation text, publication jsonb, opened boolean);`);
  // Production Studio checks recovery on every access. Exercise the real empty-ledger branch.
  const ledger = readFileSync("prisma/migrations/20261219235000_knowledge_v2_erasure_ledger/migration.sql", "utf8");
  const storage = readFileSync("prisma/migrations/20261219237000_knowledge_v2_erasure_storage/migration.sql", "utf8");
  const requests = ledger.match(/CREATE TABLE studio\.studio_knowledge_erasure_requests [\s\S]*?\n\);/)?.[0];
  const tables = storage.match(/CREATE TABLE studio\.studio_knowledge_erasure_installation [\s\S]*?(?=\nREVOKE)/)?.[0];
  const check = storage.match(/CREATE FUNCTION studio\.studio_assert_knowledge_erasure_ready\([\s\S]*?END \$\$;/)?.[0];
  assert.ok(requests && tables && check);
  sql("-c", [requests, tables, check].join("\n"));
  const migration = "prisma/migrations/20261028100000_studio_schema/migration.sql";
  const schema = readFileSync(migration, "utf8");
  fixture.write(migration, schema);
  // Bind the isolated readiness file to the actual fixture URL, migration and checked seed.
  const snapshot = sql("-Atc", `SELECT u.id, l.id, m.role, (SELECT count(*) FROM studio.platform_profile_deletions)
    FROM "User" u JOIN "BuildProjectMember" m ON u.id=m."userId" CROSS JOIN "Location" l
    WHERE u."platformRole"='PLATFORM_ADMIN' AND l."isPlatformMaster" AND u."authRealm"=l."authRealm"`).toString().trim();
  assert.ok(snapshot === "private-admin|private-location|OWNER|0");
  const ready = JSON.stringify({ database: hash(url), version: 1, verified: true,
    migrationDigest: hash(schema), copyDigest: hash(snapshot) });
  const buildId = readFileSync(join(fixture.cwd, ".next/BUILD_ID"), "utf8").trim();
  return { fixture, db, sql, url, ready, buildId };
}
