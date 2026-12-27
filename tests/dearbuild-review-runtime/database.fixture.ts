import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { installReviewLocks, member, reviewFixture, team } from "../../lib/build/review-authority.test.fixture";
import { publication as schemaPublication, type Publication } from "../../lib/build/release-publication";
import { provisionGuidance, seedFeature } from "./signed-guidance.fixture";
import { artifact, template } from "./artifact.fixture";
import { build, publishedAt, type Slot } from "./runtime.fixture";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function setup(t: TestContext, browser: boolean | "reported" = false) {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin && process.env.NODE_ENV === "test");
  assert.ok(/^\/(private\/)?tmp\/dearbuild-suite\.[^/]+$/.test(process.cwd()));
  for (const path of ["node_modules/prisma", "node_modules/@prisma/client", "node_modules/.prisma/client"]) {
    assert.ok(realpathSync(path) === join(process.cwd(), path));
  }
  const fixture = build(t, browser === "reported" ? browser : browser ? "browser" : "review");
  const story = browser === "reported" && process.env.REVIEW_GUIDANCE_SIGNED === "1";
  const seed = await reviewFixture(t, bin, story ? true : "admission");
  const { sql } = seed;
  const guidance = story ? await provisionGuidance(t, seed) : undefined;
  const db = guidance?.app ?? seed.db;
  const url = story ? seed.url.replace("fixture@", "estio_review_app@") : seed.url;
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  if (browser === "reported") {
    sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261221150000_dearbuild_review_ingress/migration.sql");
    sql("-c", "GRANT EXECUTE ON FUNCTION review_admission.claim_ingress(text,text,bigint) TO estio_review_app");
  }
  if (guidance) await t.test("only the Library login can hold the ingress grant", guidance.checkIngress);
  sql("-c", member + `; UPDATE "BuildProjectMember" SET role='OWNER';
    GRANT USAGE ON SCHEMA studio TO estio_review_app;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO estio_review_app;
    ${browser === "reported" ? "" : 'GRANT UPDATE ON "Location" TO estio_review_app;'}
    GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator;`);
  if (browser === "reported") installReviewLocks(sql);
  const feature = story ? await seedFeature(seed) : undefined;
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
  // The actual web login cannot sample the gate or write a Review ticket.
  // The signed operation needs its own login, including in the real transaction.
  const webUrl = browser === "reported" ? url.replace("estio_review_app@", "serving@") : url;
  // The registration policy migration runs as the fixture administrator.
  // Only the web login needs the three columns read by allowed().
  sql("-c", `GRANT SELECT (realm, subject, state) ON access_request TO ${browser === "reported" ? "serving" : "estio_review_app"}`);
  if (browser === "reported") {
    sql("-c", `GRANT USAGE ON SCHEMA studio TO serving;
      GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser",
        "User", "BuildProjectMember", "BuildProject", "BuildEdition", "BuildOrigin" TO serving;
      REVOKE ALL ON "BuildReviewLaunch", "BuildReviewTicket", "BuildReviewNote" FROM serving`);
    assert.equal(sql("-Atc", "SELECT has_schema_privilege('serving','review_admission','USAGE')").toString().trim(),"f");
  }
  const ready = JSON.stringify({ database: hash(webUrl), version: 1, verified: true,
    migrationDigest: hash(schema), copyDigest: hash(snapshot) });
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  for (const client of [db, operator]) {
    const [row] = await client.$queryRaw<{ login: string; direct: boolean }[]>`
      SELECT session_user::text AS login, has_table_privilege('review_admission.gate', 'SELECT') AS direct`;
    assert.deepEqual(row, { login: client === db ? "estio_review_app" : "estio_review_operator", direct: false });
  }
  async function close() {
    const [row] = await operator.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`;
    const [closed] = await db.$queryRaw<{ sample: unknown }[]>`SELECT review_admission.sample(false) AS sample`;
    assert.equal(closed.sample, null);
    return row.token;
  }

  async function prepare(port: Slot) {
    // The second session uses an actual team assignment. The first uses
    // platform authority, which has to exclude a concurrent team insertion.
    if (process.env.REVIEW_SESSION_SIGNED === "1" && port === 3002) sql("-c", team);
    const ticket = await close();
    fixture.selectSlot(port);
    const publication: Publication = schemaPublication.parse({ revision: process.env.REVIEW_TREE, ...artifact(fixture.cwd),
      slot: port === 3001 ? "blue" : "green", at: publishedAt });
    const link = join(fixture.cwd, "../estio-app");
    rmSync(link, { force: true });
    symlinkSync(fixture.cwd, link);
    fixture.write("../.deploy-state/current-release.json", JSON.stringify({ ...publication, token: randomUUID(),
      previous: { ...publication, slot: port === 3001 ? "green" : "blue", token: randomUUID() } }));
    // Exercise the inline build on blue and the canonical prebuild on green.
    fixture.write(".next/estio-source.sha256", publication.fingerprint + (port === 3001 ? "\n" : ""));
    fixture.write(".next/estio-published", publication.revision + "\n");
    fixture.write("rendered.json", JSON.stringify({ ...publication, template }));
    fixture.write("route.json", JSON.stringify(publication));
    async function open(challenge: string) {
      // The server reports its startup observation out of band. No request
      // receives the gate's publication, and no handler reads the sample here.
      const startup = JSON.parse(readFileSync(join(fixture.cwd, "startup.json"), "utf8"));
      const marker = readFileSync(join(fixture.cwd, ".next/estio-published"), "utf8").trim();
      assert.deepEqual(startup, publication);
      const input = JSON.stringify({ published: publication, marker, activePort: port, uncached: startup });
      await operator.$executeRaw`SELECT review_admission.open_gate(${challenge}::uuid, ${input})`;
      const [row] = await db.$queryRaw<{ generation: string }[]>`
        SELECT review_admission.sample(false)->>'generation' AS generation`;
      assert.match(row.generation, /^[a-f0-9]{32}$/);
      // Hand off only the new nonce once per committed opening.
      fixture.write("opening", row.generation);
      return row.generation;
    }
    return { publication, ticket, open, close };
  }
  // Read unrelated work counts as the disposable test operator. Do not
  // grant the actual capture login access to chats or project memory.
  function assertNoWork() {
    const counts = sql("-Atc", `SELECT (SELECT count(*) FROM "BuildJob"), (SELECT count(*) FROM "BuildTalk"),
      (SELECT count(*) FROM "BuildMemoryEvent"), (SELECT count(*) FROM "BuildReviewNoteAssociation"),
      (SELECT count(*) FROM "BuildReviewGuidanceConsent"), (SELECT count(*) FROM "BuildRoutingInbox"),
      (SELECT count(*) FROM "BuildChatTurn")`);
    assert.equal(counts.toString().trim(), "0|0|0|0|0|0|0");
  }
  return { feature, guidance, fixture, db, sql, url:webUrl, ready, prepare, assertNoWork };
}
