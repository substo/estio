import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { inventoryEvidence } from "./inventory-evidence";
import { instant } from "./release-impact-associations";
import type { Publication } from "./release-publication";
import { helperId, library, pageId, publicationFixture, scan } from "./publication-map.test.fixture";
import { scanSources } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const unknown = { status: "unknown" };

test("observe Product once per admitted publication and compare only original observations", { skip: !bin }, async t => {
  const { db, admin, session, blocked, web, projectId, run, now, publish, setup, pin } = await publicationFixture(t, bin!);
  const { observePublicationMap: observe, previewPublicationMaps: compare } = await import("./publication-map");
  const bootstrap: Publication = { slot: "green", revision: "f".repeat(40), buildId: "bootstrap",
    fingerprint: "0".repeat(64), at: now() };
  const original = await setup(1, "Add source");
  assert.ok(original);
  const blue: Publication = { slot: "blue", revision: scan(1).head, buildId: "first", fingerprint: "1".repeat(64), at: now() };
  const read = () => observe(admin, blue, scan(1));
  assert.equal(await read(), null);
  await publish(blue, bootstrap);

  await t.test("no caller can supply a historical map, foreign project, time or approval", async () => {
    assert.equal(await observe({ ...admin }, blue, scan(1)), null);
    assert.equal(await observe({ ...admin, project: { ...admin.project } }, blue, scan(1)), null);
    session.actor = {};
    assert.equal(await read(), null);
    session.actor = null;
    const oneMicrosecond = run(`SELECT to_char('${blue.at}'::timestamptz AT TIME ZONE 'UTC'
      + interval '1 microsecond','YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"')`);
    assert.equal(await observe(admin, { ...blue, at: oneMicrosecond }, scan(1)), null);
    assert.equal(await observe(admin, { ...blue, observedAt: blue.at } as Publication, scan(1)), null);
    delete process.env.BUILD_INVENTORY_EVIDENCE;
    assert.equal(await read(), null);
    process.env.BUILD_INVENTORY_EVIDENCE = inventoryEvidence("other", scan(1));
    assert.equal(await read(), null);
    pin(1);
    const partial = scanSources(blue.revision, [library], () => "");
    assert.equal(await observe(admin, blue, partial), null);
    process.env.BUILD_INVENTORY_EVIDENCE = inventoryEvidence(projectId, partial);
    assert.equal(await observe(admin, blue, partial), null);
    pin(1);
    run(`UPDATE "BuildRepository" SET identity = 'github.com/other/estio'`);
    assert.equal(await read(), null);
    run(`UPDATE "BuildRepository" SET identity = 'github.com/substo/estio'`);
  });

  await t.test("registration waits cannot hide admission replacement, a stale pin or lost authority", async () => {
    const lock = 'SELECT id FROM "BuildRepository" FOR UPDATE';
    assert.equal(await blocked(lock, read, async () => publish(blue, bootstrap)), null);
    assert.equal(await blocked(lock, read, async () => { pin(2); }), null);
    pin(1);
    assert.equal(await blocked(lock, read, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
    }), null);
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
  });

  await t.test("missing imports, stale control, mismatched local files and future publications fail closed", async () => {
    run(`UPDATE "BuildEdge" SET kind = 'reads' WHERE kind = 'uses'`);
    assert.equal(await read(), null);
    run(`UPDATE "BuildEdge" SET kind = 'uses' WHERE kind = 'reads';
      UPDATE "BuildControl" SET worker = worker || '{"head":"wrong"}'`);
    assert.equal(await read(), null);
    run(`UPDATE "BuildControl" SET worker = worker || '{"head":"${blue.revision}"}'`);
    await writeFile(web.artifact("BUILD_ID"), "other");
    assert.equal(await read(), null);
    const future = { ...blue, at: "9999-12-31T23:59:59+00:00" };
    await publish(future, bootstrap);
    assert.equal(await observe(admin, future, scan(1)), null);
    await publish(blue, bootstrap);
  });

  await t.test("a projection over the limit never selects a subset", async () => {
    run(`INSERT INTO "BuildNode" ("projectId", id, revision, spec, "updatedAt")
      SELECT "projectId", 'extra-' || n, revision, spec, now() FROM "BuildNode", generate_series(1,5000) n
      WHERE id = '${original.id}';
      INSERT INTO "BuildEdge" ("projectId", id, "fromId", "toId", kind, evidence)
      SELECT "projectId", 'extra-edge-' || n, "fromId", 'extra-' || n, kind, evidence
      FROM "BuildEdge", generate_series(1,5000) n WHERE id = '${original.edgeId}'`);
    assert.equal(await read(), null);
    run(`DELETE FROM "BuildEdge" WHERE id LIKE 'extra-edge-%';
      DELETE FROM "BuildNode" WHERE id LIKE 'extra-%'`);
  });

  const input = scan(1);
  const first = await observe(admin, blue, input);
  assert.ok(first);
  input.files.length = 0;
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.publication));
  assert.deepEqual(Object.keys(first).sort(), ["observedAt", "publication"]);
  assert.ok(instant(first.observedAt) > instant(blue.at));
  const repeat = await read();
  assert.ok(repeat);
  assert.deepEqual(await compare(admin, first, repeat), unknown);

  // Same publication and node revisions, different Product evidence.
  run(`DELETE FROM "BuildEdge" WHERE kind = 'contains' AND "projectId" = 'estio-pilot'`);
  const unlinked = await read();
  assert.ok(unlinked);
  assert.deepEqual(unlinked.publication, first.publication);
  assert.ok(unlinked.observedAt > first.observedAt);
  const correction = await setup(2, "Search Library");
  assert.ok(correction);
  assert.equal(await read(), null);
  const green: Publication = { slot: "green", revision: scan(2).head, buildId: "second", fingerprint: "2".repeat(64), at: now() };
  await publish(green, blue);
  const second = await observe(admin, green, scan(2));
  assert.ok(second);
  const result = await compare(admin, first, second);
  assert.equal(result.status, "source-comparison");

  await t.test("a later read of the same publication cannot establish the earlier link", async () => {
    const later = await compare(admin, unlinked, second);
    assert.equal(later.status, "source-comparison");
    assert.equal(later.previous.observedAt, unlinked.observedAt);
    assert.deepEqual(later.previous.gaps, ["association-unknown"]);
    assert.deepEqual(later.previous.findings.map(f => f.subjects), [[], []]);
    const repeated = await compare(admin, repeat, second);
    assert.equal(repeated.status, "source-comparison");
    assert.deepEqual(repeated.previous.findings, result.previous.findings);
    assert.deepEqual(repeated.current, result.current);
  });

  await t.test("a helper change cites each independently observed link without claiming behavior or filling gaps", async () => {
    assert.equal(result.deployment, "unknown");
    assert.equal(result.behavior, "unknown");
    assert.equal(result.linksAtPublication, "unknown");
    assert.equal(result.ownerIntent, "unassessed");
    assert.equal(result.previous.observedAt, first.observedAt);
    assert.equal(result.current.observedAt, second.observedAt);
    assert.deepEqual(result.changes.map(c => [c.fileId, c.kind]), [[helperId, "modified"]]);
    for (const [side, subject] of [[result.previous, original], [result.current, correction]] as const) {
      assert.deepEqual(side.pagePaths, [[helperId, pageId]]);
      assert.deepEqual(side.findings.map(f => f.subjects), [[subject], [subject]]);
    }
    assert.doesNotMatch(JSON.stringify(result), /private|purpose|Add source|Search Library|dearbuild-v1|\.tsx|actorId|generation/i);
    assert.deepEqual(await compare(admin, first, second), result);
    assert.deepEqual(await compare(admin, null, second), unknown);
    assert.deepEqual(await compare(admin, { ...first }, second), unknown);
    assert.deepEqual(await compare(admin, second, first), unknown);
    assert.deepEqual(await compare({ ...admin }, first, second), unknown);
    session.actor = {};
    assert.deepEqual(await compare(admin, first, second), unknown);
    session.actor = null;
    assert.equal(await db.buildEdge.count({ where: { id: original.edgeId } }), 0);
  });

  await t.test("rollback needs a new observation, preserves old comparisons and cannot revive an obsolete page binding", async () => {
    await setup(1);
    assert.equal(await read(), null);
    const rollback = { ...blue, at: now() };
    await publish(rollback, green);
    assert.equal(await read(), null);
    const third = await observe(admin, rollback, scan(1));
    assert.ok(third);
    assert.deepEqual(await compare(admin, first, third), unknown);
    const reversed = await compare(admin, second, third);
    assert.equal(reversed.status, "source-comparison");
    assert.deepEqual(reversed.current.publication, rollback);
    assert.deepEqual(reversed.current.gaps, ["association-unknown"]);
    assert.ok(reversed.current.findings.every(f => f.state === "unknown"));
    assert.deepEqual(await compare(admin, first, second), result);
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.buildEdge.count({ where: { id: correction.edgeId } }), 1);
    assert.equal(await db.buildNode.count({ where: { spec: { path: ["kind"], equals: "feature" } } }), 2);
  });
});
