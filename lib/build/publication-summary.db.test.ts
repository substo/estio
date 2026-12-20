import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { getAdminProject } from "./project-access";
import { pageId, publicationFixture, scan } from "./publication-map.test.fixture";
import { publicationSummaryFor } from "./publication-summary-api";
import type { Publication } from "./release-publication";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const scope = { edition: "estio", deployment: "unknown", behavior: "unknown", linksAtPublication: "unknown",
  ownerIntent: "unassessed" };
const missing = { ...scope, status: "missing-comparison" };
const feature = (name: string, revision: number) => ({
  name, revision, evidence: [{ source: "dependency", link: "owner-described" }],
});

test("authorized historical feature summary", { skip: !bin }, async t => {
  const { admin, db, sql, session, blocked, run, now, publish, setup, close } = await publicationFixture(t, bin!);
  const { observePublicationMap: observe, retainPublicationMap, loadPublicationMap,
    summarizePublicationMaps: summarize } = await import("./publication-map");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const reader = await getAdminProject();
  assert.ok(reader);
  const bootstrap: Publication = { slot: "green", revision: "f".repeat(40), buildId: "bootstrap",
    fingerprint: "0".repeat(64), at: now() };
  const original = await setup(1, "Add source");
  assert.ok(original);
  // One shared page has independently scoped features. Also prepare two
  // competing Estio candidates, one of which has the very same display name.
  run(`UPDATE "BuildNode" SET spec = spec || '{"app":"estio"}' WHERE id = '${original.id}';
    INSERT INTO "BuildNode" ("projectId", id, revision, spec, "updatedAt")
    SELECT "projectId", sibling.id, revision, spec || jsonb_build_object('app', sibling.app, 'name', sibling.name), now()
    FROM "BuildNode" n CROSS JOIN (VALUES ('other-edition','substo','Browse library'),
      ('competing','estio','Other purpose'), ('namesake','estio','Add source')) sibling(id, app, name)
    WHERE n.id = '${original.id}'`);
  const link = (id: string) => run(`INSERT INTO "BuildEdge" ("projectId", id, "fromId", "toId", kind, evidence)
    SELECT "projectId", 'private-edge-${id}', id, '${id}', 'contains',
      jsonb_build_object('source','Owner described feature','coverage','confirmed',
        'revision',id || ':' || revision || ':' || (spec->>'sourceRevision'))
    FROM "BuildNode" WHERE id = '${pageId}'`);
  link("other-edition");
  const blue: Publication = { slot: "blue", revision: scan(1).head, buildId: "private-blue",
    fingerprint: "1".repeat(64), at: now() };
  await publish(blue, bootstrap);
  sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220090000_dearbuild_publication_map/migration.sql");
  run(`GRANT USAGE ON SCHEMA publication_history TO estio_review_app;
    GRANT SELECT, INSERT ON publication_history.observation TO estio_review_app;
    CREATE POLICY reader ON publication_history.observation FOR SELECT TO estio_review_app USING (true);
    CREATE POLICY writer ON publication_history.observation FOR INSERT TO estio_review_app WITH CHECK (true)`);
  const keys = { active: { id: "history", key: createSecretKey(randomBytes(32)) }, verifyOnly: [] };
  const uuid = randomUUID();
  const saved = await retainPublicationMap(admin, keys, uuid, blue, scan(1));
  assert.ok(saved);
  link("competing");
  const ambiguous = await observe(reader, blue, scan(1));
  assert.ok(ambiguous);
  run(`DELETE FROM "BuildEdge" WHERE "toId" IN ('competing','${original.id}')`);
  const absent = await observe(reader, blue, scan(1));
  assert.ok(absent);

  run(`DELETE FROM "BuildEdge" WHERE kind = 'contains'`);
  await setup(2);
  run(`GRANT UPDATE ON "BuildNode" TO estio_review_app;
    GRANT INSERT, UPDATE ON "BuildControl" TO estio_review_app`);
  await confirmProductIdentity(new Request("https://estio.co/dearbuild", { method: "POST",
    headers: { host: "estio.co", origin: "https://estio.co" } }), {
    action: "confirm-feature", id: original.id, revision: 1, app: "estio", primaryArea: "Studio",
    name: "Import video", aliases: ["Secret alias"], priorKeys: [],
  }, admin);
  run(`REVOKE UPDATE ON "BuildNode" FROM estio_review_app;
    REVOKE INSERT, UPDATE ON "BuildControl" FROM estio_review_app`);
  link(original.id);
  link("other-edition");
  const green: Publication = { slot: "green", revision: scan(2).head, buildId: "private-green",
    fingerprint: "2".repeat(64), at: now() };
  await publish(green, blue);
  const second = await observe(reader, green, scan(2));
  assert.ok(second);
  run(`DELETE FROM "BuildEdge" WHERE "toId" = '${original.id}'`);
  const laterAbsent = await observe(reader, green, scan(2));
  assert.ok(laterAbsent);
  link("namesake");
  const sameName = await observe(reader, green, scan(2));
  assert.ok(sameName);
  run(`DELETE FROM "BuildEdge" WHERE "toId" = 'namesake'`);
  link(original.id);
  await setup(1);
  const rollback = { ...blue, at: now() };
  await publish(rollback, green);
  const third = await observe(reader, rollback, scan(1));
  assert.ok(third);
  const repeat = { ...rollback, slot: "green" as const, at: now() };
  await publish(repeat, rollback);
  const fourth = await observe(reader, repeat, scan(1));
  assert.ok(fourth);

  // No current Product, open admission gate or inventory pin is available.
  await close();
  delete process.env.BUILD_INVENTORY_EVIDENCE;
  run(`REVOKE SELECT ON "BuildNode", "BuildEdge", "BuildControl" FROM estio_review_app;
    REVOKE INSERT ON publication_history.observation FROM estio_review_app`);
  const first = await loadPublicationMap(reader, keys, uuid);
  assert.deepEqual(first, saved);
  const read = () => summarize(reader, first, second, "estio");
  const earlier = feature("Add source", 1), later = feature("Import video", 2);
  const expected = { ...scope, status: "possible-impact", features: [{ earlier, later }],
    earlier: { observedAt: first.observedAt, gaps: [] }, later: { observedAt: second.observedAt, gaps: [] } };

  await t.test("one identity keeps both names after reload and rollback, without private evidence", async () => {
    const result = await read();
    assert.deepEqual(result, expected);
    assert.deepEqual(publicationSummaryFor("estio").parse(JSON.parse(JSON.stringify(result))), expected);
    assert.deepEqual(await summarize(reader, saved, second, "estio"), expected);
    assert.doesNotMatch(JSON.stringify(result), /secret|private|alias|purpose|edge|feature-|file-|revisionHash|\.tsx?|[0-9a-f]{24}|Browse library/i);
    assert.equal(JSON.stringify(result).includes(uuid), false);
    assert.equal(await summarize(reader, first, second, "both" as "estio"), null);
  });

  await t.test("competition stays in its own edition and absence never supplies the other name", async () => {
    const other = feature("Browse library", 1);
    assert.deepEqual(await summarize(reader, ambiguous, second, "substo"), {
      ...expected, edition: "substo", earlier: { observedAt: ambiguous.observedAt, gaps: [] },
      features: [{ earlier: other, later: other }],
    });
    for (const [observation, gap] of [[ambiguous, "ambiguous"], [absent, "link-unknown"]] as const) {
      assert.deepEqual(await summarize(reader, observation, second, "estio"), {
        ...expected, status: "incomplete", earlier: { observedAt: observation.observedAt, gaps: [gap] },
        features: [{ earlier: null, later }],
      });
    }
    assert.deepEqual(await summarize(reader, first, sameName, "estio"), {
      ...expected, later: { observedAt: sameName.observedAt, gaps: [] },
      features: [{ earlier, later: null }, { earlier: null, later: earlier }],
    });
    assert.deepEqual(await summarize(reader, absent, laterAbsent, "estio"), {
      ...scope, status: "incomplete", features: [],
      earlier: { observedAt: absent.observedAt, gaps: ["link-unknown"] },
      later: { observedAt: laterAbsent.observedAt, gaps: ["link-unknown"] },
    });
  });

  await t.test("rollback with a stale binding differs from identical sources and a missing comparison", async () => {
    // Green retained blue's source prefix. As the first side of this pair it
    // has no preceding scan to corroborate it. The rollback binding is stale.
    assert.deepEqual(await summarize(reader, second, third, "estio"), {
      ...scope, status: "incomplete", features: [],
      earlier: { observedAt: second.observedAt, gaps: ["link-unknown"] },
      later: { observedAt: third.observedAt, gaps: ["link-unknown"] },
    });
    assert.deepEqual(await read(), expected);
    assert.deepEqual(await summarize(reader, third, fourth, "estio"), {
      ...scope, status: "no-source-change", features: [], earlier: { observedAt: third.observedAt, gaps: [] },
      later: { observedAt: fourth.observedAt, gaps: [] },
    });
    for (const pair of [[null, second], [first, null], [second, first], [first, third], [{ ...first }, second]] as const)
      assert.deepEqual(await summarize(reader, pair[0], pair[1], "estio"), missing);
  });

  await t.test("a copied actor, lost session, repository change or revocation during a wait returns no observations", async () => {
    assert.deepEqual(await summarize({ ...reader }, first, second, "estio"), missing);
    session.actor = {};
    assert.deepEqual(await read(), missing);
    session.actor = null;
    run(`UPDATE "BuildRepository" SET identity = 'github.com/other/estio'`);
    assert.deepEqual(await read(), missing);
    run(`UPDATE "BuildRepository" SET identity = 'github.com/substo/estio'`);
    assert.deepEqual(await blocked('SELECT id FROM "BuildRepository" FOR UPDATE', read, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
    }), missing);
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
    assert.deepEqual(await read(), expected);
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.buildMemoryEvent.count(), 0);
    assert.equal(run("SELECT count(*) FROM publication_history.observation"), "1");
  });
});
