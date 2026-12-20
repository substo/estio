import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { getAdminProject } from "./project-access";
import type { PublicationRecord } from "./publication-map-evidence";
import { helperId, pageId, publicationFixture, scan } from "./publication-map.test.fixture";
import type { Publication } from "./release-publication";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const table = "publication_history.observation";
const id = () => randomUUID();
const key = (name: string) => ({ id: name, key: createSecretKey(randomBytes(32)) });
const keys = { active: key("history"), verifyOnly: [] };
const request = () => new Request("https://estio.co/dearbuild", { method: "POST",
  headers: { host: "estio.co", origin: "https://estio.co" } });

test("private Product observation history", { skip: !bin }, async t => {
  const { db, sql, admin, blocked, session, web, projectId, run, pin, operator, close, now, publish, setup, dir, pg, socket } =
    await publicationFixture(t, bin!);
  const { retainPublicationMap: retain, loadPublicationMap: load, previewPublicationMaps: compare } = await import("./publication-map");
  const { validatePublicationRecord } = await import("./publication-map-evidence");
  const { writeOwnerMemory } = await import("./product-memory-store");
  const { confirmProductIdentity } = await import("./product-identity-store");
  sql("-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220090000_dearbuild_publication_map/migration.sql");
  assert.equal(run(`SELECT NOT has_table_privilege('estio_review_app','${table}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_schema_privilege('serving','publication_history','USAGE')`), "t");
  run(`GRANT USAGE ON SCHEMA publication_history TO estio_review_app;
    GRANT SELECT, INSERT ON ${table} TO estio_review_app;
    CREATE POLICY reader ON ${table} FOR SELECT TO estio_review_app USING (true);
    CREATE POLICY writer ON ${table} FOR INSERT TO estio_review_app WITH CHECK (true)`);
  const count = () => Number(run(`SELECT count(*) FROM ${table}`));
  const body = (uuid: string): PublicationRecord => JSON.parse(run(`SELECT body FROM ${table} WHERE observation_id = '${uuid}'`));
  const bootstrap: Publication = { slot: "green", revision: "f".repeat(40), buildId: "bootstrap",
    fingerprint: "0".repeat(64), at: now() };
  const original = await setup(1, "Add source");
  assert.ok(original);
  const target = { subjectId: original.id, kind: "feature", app: "estio", nodeRevision: 1 } as const;
  const memory = () => db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
  run(`GRANT UPDATE (id) ON "BuildProject", "BuildNode" TO estio_review_app;
    GRANT INSERT ON "BuildMemoryEvent" TO estio_review_app;
    GRANT INSERT, UPDATE ON "BuildControl" TO estio_review_app`);
  for (const command of [
    { action: "feedback", eventId: "note", recordId: "note", submissionId: "first", expectedRevision: 0,
      text: "Keep annotations.", reason: "Private reason." },
    { action: "draft", eventId: "draft", recordId: "rule", kind: "decision", feedbackRecordId: "note",
      feedbackRevision: 1, expectedRevision: 0, text: "Preserve notes.", reason: "Do not lose edits." },
    { action: "accept", eventId: "accepted", recordId: "rule", expectedRevision: 1, draftEventId: "draft",
      activeRevision: null, reason: "Keep the decision." },
  ] as const) await writeOwnerMemory(request(), { target, command }, admin);
  run(`REVOKE UPDATE (id) ON "BuildProject", "BuildNode" FROM estio_review_app;
    REVOKE INSERT ON "BuildMemoryEvent" FROM estio_review_app;
    REVOKE INSERT, UPDATE ON "BuildControl" FROM estio_review_app`);
  const decisions = await memory();
  assert.equal(decisions.at(-1)?.action, "accept");
  const blue: Publication = { slot: "blue", revision: scan(1).head, buildId: "first", fingerprint: "1".repeat(64), at: now() };
  const ids = Array.from({ length: 5 }, id);
  const [firstId, absentId, conflictId, secondId, rollbackId] = ids;
  const save = (uuid: string) => retain(admin, keys, uuid, blue, scan(1));
  const read = (uuid: string) => load(admin, keys, uuid);
  await publish(blue, bootstrap);

  await t.test("only current authorized writes commit, including after lock waits", async () => {
    const reader = await getAdminProject();
    assert.ok(reader);
    assert.equal(await retain(reader, keys, firstId, blue, scan(1)), null);
    assert.equal(await save("bad-id"), null);
    assert.equal(await save("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"), null);
    const lock = 'SELECT id FROM "BuildRepository" FOR UPDATE';
    assert.equal(await blocked(lock, () => save(firstId), () => publish(blue, bootstrap)), null);
    // Pause the INSERT after the map statement. All checks must still run.
    run(`CREATE FUNCTION hold_map() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(559011); RETURN NEW; END $$;
      CREATE TRIGGER hold BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION hold_map()`);
    const hold = "SELECT pg_advisory_xact_lock(559011)";
    assert.equal(await blocked(hold, () => save(firstId), async () => { pin(2); }), null);
    pin(1);
    assert.equal(await blocked(hold, () => save(firstId), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
    }), null);
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'; DROP TRIGGER hold ON ${table}`);
    assert.equal(count(), 0);
  });

  const [first, retry] = await Promise.all([save(firstId), save(firstId)]);
  assert.ok(first);
  assert.deepEqual(retry, first);
  assert.equal(count(), 1);
  const firstRecord = body(firstId);
  await t.test("only exact requests recover a receipt, with verified scope and versioned completeness", async () => {
    assert.deepEqual(firstRecord.previous, bootstrap);
    assert.deepEqual(firstRecord.current, blue);
    assert.equal(firstRecord.observedAt, first.observedAt);
    assert.equal(firstRecord.generation, run("SELECT replace(generation::text, '-', '') FROM review_admission.gate"));
    assert.match(first.observedAt, /\.\d{6}Z$/);
    assert.deepEqual(firstRecord.scan, scan(1));
    assert.equal(firstRecord.evidence, process.env.BUILD_INVENTORY_EVIDENCE);
    assert.deepEqual(firstRecord.complete, { pages: 1, nodes: 2, edges: 1 });
    assert.equal(firstRecord.edges[0].id, original.edgeId);
    assert.doesNotMatch(JSON.stringify(firstRecord), /Private|actorId|aliases|priorKeys|purpose|annotations|Preserve notes|clerk|token/i);
    assert.deepEqual(Object.keys(first).sort(), ["observedAt", "publication"]);
    const reordered = scan(1);
    reordered.files.reverse();
    assert.equal(await retain(admin, keys, firstId, blue, reordered), null);
    await web.publish(blue, { ...bootstrap, buildId: "different" });
    assert.equal(await save(firstId), null);
    await web.publish(blue, bootstrap);
    assert.deepEqual(await save(firstId), first);
    assert.equal(await load(admin, { active: key("history"), verifyOnly: [] }, firstId), null);
    assert.deepEqual(await load(admin, { active: key("new"), verifyOnly: [keys.active] }, firstId), first);
    run(`GRANT SELECT ON ${table} TO serving`);
    assert.equal(await read(firstId), null);
    run(`REVOKE SELECT ON ${table} FROM serving`);
    assert.equal(await read(id()), null);
    assert.equal(await load({ ...admin }, keys, firstId), null);
    session.actor = {};
    assert.equal(await read(firstId), null);
    session.actor = null;
    run(`UPDATE "BuildRepository" SET identity = 'github.com/other/estio'`);
    assert.equal(await read(firstId), null);
    run(`UPDATE "BuildRepository" SET identity = 'github.com/substo/estio'`);
    assert.equal(await blocked('SELECT id FROM "BuildRepository" FOR UPDATE', () => read(firstId), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`;
    }), null);
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
    for (const change of [
      { version: 2 }, { validation: 2 }, { scanner: "other" }, { generation: "" }, { previous: null },
      { environment: "preview" }, { evidence: "foreign" }, { edges: [] }, { nodes: firstRecord.nodes.slice(1) },
      { repository: { ...firstRecord.repository, identity: "other" } },
      { nodes: firstRecord.nodes.map(n => ({ ...n, projectId: "foreign" })) },
      { edges: [{ ...firstRecord.edges[0], projectId: "foreign" }] },
      { edges: [{ ...firstRecord.edges[0], toId: "missing" }] },
      { scan: { ...firstRecord.scan, files: firstRecord.scan.files.slice(1) } },
    ]) assert.throws(() => validatePublicationRecord(projectId, { ...firstRecord, ...change }));
    assert.throws(() => validatePublicationRecord("foreign", firstRecord));
    assert.deepEqual(body(firstId), firstRecord);
  });

  // Preserve a reversed sibling too. Never drop it to manufacture one winner.
  run(`INSERT INTO "BuildEdge" ("projectId", id, "fromId", "toId", kind, evidence)
    SELECT "projectId", 'reverse', "toId", "fromId", kind, evidence FROM "BuildEdge" WHERE id = '${original.edgeId}'`);
  const conflicting = await save(conflictId);
  assert.ok(conflicting);
  assert.equal(body(conflictId).edges.length, 2);
  run(`DELETE FROM "BuildEdge" WHERE kind = 'contains'`);
  const absent = await save(absentId);
  assert.ok(absent);
  assert.equal(body(absentId).edges.length, 0);
  assert.deepEqual(await save(firstId), first);
  assert.equal(count(), 3);

  await t.test("admission and operator locks survive a deferred commit and a lost reply", async () => {
    const duplicateId = id();
    run(`CREATE CONSTRAINT TRIGGER hold_commit AFTER INSERT ON ${table} DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION hold_map()`);
    let closing!: Promise<string>;
    let revoking!: Promise<number>;
    const receipt = await blocked("SELECT pg_advisory_xact_lock(559011)", () => save(duplicateId), async () => {
      closing = close();
      revoking = db.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD'`.then(n => n);
      for (let i = 0; i < 80; i++) {
        const waits = run(`SELECT count(DISTINCT w.usename) FROM pg_stat_activity w
          JOIN pg_stat_activity b ON b.pid = ANY(pg_blocking_pids(w.pid))
          WHERE b.usename = 'estio_review_app' AND b.query LIKE 'COMMIT%'
            AND w.usename IN ('estio_review_app','estio_review_operator')`);
        if (waits === "2") {
          assert.equal(count(), 3);
          // Simulate loss of the original request after the final locked
          // checks. Do not rely on the post-commit recheck winning a race.
          session.actor = {};
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Both writers must wait for the capturing transaction");
    });
    await Promise.all([closing, revoking]);
    assert.equal(receipt, null);
    session.actor = null;
    assert.equal(await read(duplicateId), null);
    run(`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'; DROP TRIGGER hold_commit ON ${table}`);
    const recovered = await read(duplicateId);
    assert.ok(recovered && recovered.observedAt > absent.observedAt);
    assert.deepEqual(body(duplicateId), { ...body(absentId), observedAt: recovered.observedAt });
  });
  await publish(blue, bootstrap);
  assert.equal(await save(firstId), null);
  assert.deepEqual(await read(firstId), first);

  // The owner renames the same feature. The fixture supplies a new, explicit
  // page binding after reconciliation. No name or route transfers a link.
  await setup(2);
  run(`GRANT UPDATE ON "BuildNode" TO estio_review_app;
    GRANT INSERT, UPDATE ON "BuildControl" TO estio_review_app`);
  const rename = await confirmProductIdentity(request(), { action: "confirm-feature", id: original.id, revision: 1,
    app: "both", primaryArea: "Studio", name: "Import video", aliases: ["Old private alias"], priorKeys: [] }, admin);
  assert.equal(rename.revision, 2);
  run(`REVOKE UPDATE ON "BuildNode" FROM estio_review_app;
    REVOKE INSERT, UPDATE ON "BuildControl" FROM estio_review_app;
    INSERT INTO "BuildEdge" ("projectId", id, "fromId", "toId", kind, evidence)
    SELECT "projectId", 'corrected', id, '${original.id}', 'contains',
      jsonb_build_object('source','Owner described feature','coverage','confirmed',
        'revision',id || ':' || revision || ':' || (spec->>'sourceRevision'))
    FROM "BuildNode" WHERE id = '${pageId}'`);
  const green: Publication = { slot: "green", revision: scan(2).head, buildId: "second", fingerprint: "2".repeat(64), at: now() };
  await publish(green, blue);
  assert.equal(await retain(admin, keys, firstId, green, scan(2)), null);
  const second = await retain(admin, keys, secondId, green, scan(2));
  assert.ok(second);
  const originalResult = await compare(admin, first, second);
  const emptyResult = await compare(admin, absent, second);
  const conflictResult = await compare(admin, conflicting, second);
  await t.test("one permanent feature, two observed revisions, independent gaps and no delivery claim", async () => {
    assert.equal(originalResult.status, "source-comparison");
    assert.equal(originalResult.deployment, "unknown");
    assert.equal(originalResult.behavior, "unknown");
    assert.equal(originalResult.ownerIntent, "unassessed");
    assert.equal(originalResult.linksAtPublication, "unknown");
    assert.deepEqual(originalResult.changes.map(c => c.fileId), [helperId]);
    const corrected = { ...original, revision: 2, edgeId: "corrected" };
    assert.deepEqual(originalResult.previous.findings.map(f => f.subjects), [[original], [original]]);
    assert.deepEqual(originalResult.current.findings.map(f => f.subjects), [[corrected], [corrected]]);
    for (const gap of [emptyResult, conflictResult]) {
      assert.equal(gap.status, "source-comparison");
      assert.deepEqual(gap.previous.gaps, ["association-unknown"]);
      assert.deepEqual(gap.previous.findings.map(f => f.subjects), [[], []]);
    }
    const identity = (uuid: string) => body(uuid).nodes.find(n => n.id === original.id)!.spec.productIdentity!;
    assert.equal(identity(firstId).name, "Add source");
    assert.equal(identity(secondId).name, "Import video");
    assert.deepEqual(identity(secondId).confirmations.map(c => c.revision), [1, 2]);
    assert.doesNotMatch(JSON.stringify(body(secondId)), /Old private alias|previousName|actorId|purpose/i);
    assert.doesNotMatch(JSON.stringify(originalResult), /Add source|Import video|dearbuild-v1|generation|\.tsx/);
  });

  await setup(1);
  const rollback = { ...blue, at: now() };
  await publish(rollback, green);
  const third = await retain(admin, keys, rollbackId, rollback, scan(1));
  assert.ok(third);
  const reversed = await compare(admin, second, third);
  assert.equal(reversed.status, "source-comparison");
  assert.deepEqual(reversed.current.gaps, ["association-unknown"]);
  assert.deepEqual(await compare(admin, first, third), { status: "unknown" });
  assert.equal(count(), 6);
  assert.deepEqual(await memory(), decisions);
  assert.equal(await db.buildJob.count(), 0);
  const expected = [originalResult, emptyResult, conflictResult, reversed];
  const fresh = (database: string) => JSON.parse(execFileSync(process.execPath,
    ["--import", "tsx", "lib/build/publication-map-process.test.fixture.ts"], { encoding: "utf8",
      input: JSON.stringify({ dir, database, ids, key: keys.active.key.export().toString("hex") }) }));
  await t.test("a new process after rollback and database restart recovers only historical evidence", async () => {
    await close();
    await Promise.all([operator.$disconnect(), db.$disconnect()]);
    pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-m", "fast", "-w", "restart");
    assert.deepEqual(fresh("postgres"), expected);
    assert.deepEqual(await compare(admin, await read(firstId), await read(secondId)), originalResult);
  });

  await t.test("private restore without Product grants, mutation refusal and changed evidence", async () => {
    const dump = dir + "/history.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "restored");
    const restored = (query: string) => pg("psql", "-XqAt", ...socket, "-d", "restored", "-v", "ON_ERROR_STOP=1",
      "-c", query).toString().trim();
    const restore = (...schemas: string[]) => pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error",
      "--no-acl", "-d", "restored", ...schemas.map(s => "--schema=" + s), dump);
    restored("CREATE SCHEMA studio");
    restore("public", "studio");
    restored(`GRANT SELECT, UPDATE (id) ON "User", "BuildRepository" TO estio_review_app`);
    const unknown = Array.from({ length: 4 }, () => ({ status: "unknown" }));
    assert.deepEqual(fresh("restored"), unknown);
    restored("CREATE SCHEMA publication_history AUTHORIZATION fixture_owner");
    restore("publication_history");
    restored(`REVOKE ALL ON ${table} FROM estio_review_app;
      GRANT USAGE ON SCHEMA publication_history TO estio_review_app;
      GRANT SELECT ON ${table} TO estio_review_app;
      REVOKE ALL ON "BuildNode","BuildEdge","BuildControl" FROM estio_review_app`);
    assert.equal(restored(`SELECT NOT has_table_privilege('estio_review_app','"BuildNode"','SELECT')
      AND NOT has_table_privilege('estio_review_app','${table}','INSERT,UPDATE,DELETE,TRUNCATE')
      AND to_regnamespace('review_admission') IS NULL`), "t");
    assert.deepEqual(fresh("restored"), expected);
    const snapshot = 'SELECT jsonb_agg(to_jsonb(e) ORDER BY position) FROM "BuildMemoryEvent" e';
    assert.equal(restored(snapshot), run(snapshot));
    assert.equal(restored('SELECT count(*) FROM "BuildJob"'), "0");
    for (const statement of [`DELETE FROM ${table}`, `UPDATE ${table} SET body = body`, `TRUNCATE ${table}`])
      assert.throws(() => restored(statement), /append only/);
    restored(`ALTER TABLE ${table} DISABLE TRIGGER immutable;
      UPDATE ${table} SET body = jsonb_set(body::jsonb, '{edges}', '[]')::text WHERE observation_id = '${firstId}';
      ALTER TABLE ${table} ENABLE TRIGGER immutable`);
    assert.deepEqual(fresh("restored"), [unknown[0], ...expected.slice(1)]);
    // A valid record and matching seal under a different UUID must fail too.
    restored(`ALTER TABLE ${table} DISABLE TRIGGER immutable;
      UPDATE ${table} a SET body = b.body, seal = b.seal FROM ${table} b
      WHERE a.observation_id = '${firstId}' AND b.observation_id = '${absentId}';
      ALTER TABLE ${table} ENABLE TRIGGER immutable`);
    assert.deepEqual(fresh("restored"), [unknown[0], ...expected.slice(1)]);
    assert.deepEqual(fresh("postgres"), expected);
  });
});
