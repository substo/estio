import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { BuildForbidden } from "./project-access";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const headers = { host: "estio.co", origin: "https://estio.co" };
const post = () => new Request("https://estio.co/api/build", { method: "POST", headers });
const subjectId = "synthetic-import-video";
const feature = { kind: "feature", name: "Add source", app: "both", product: "studio", purpose: "Add video",
  intent: "Keep notes", journey: "Paste URL", observed: "Ready", sourceRefs: [], sourceRevision: "r1",
  freshness: "unknown", checks: [], coverage: "inferred" };
const feedback = (key: string) => ({
  action: "feedback", submissionId: key + "-submission", recordId: key + "-feedback", eventId: key + "-capture",
  reason: "Original feedback on Library → Add source.", expectedRevision: 0, text: libraryFeedback.text,
} as const);
const note = feedback("estio");
const recordId = "estio-duplicate";
const draft = { action: "draft", kind: "decision", eventId: "estio-draft", recordId, expectedRevision: 0,
  feedbackRecordId: note.recordId, feedbackRevision: 1, text: libraryRules.previous, reason: "Ask before import." } as const;
const accept = { action: "accept", eventId: "estio-accept", recordId, expectedRevision: 1,
  draftEventId: draft.eventId, activeRevision: null, reason: "Confirm the initial preference." } as const;
const edit = { action: "edit", eventId: "estio-edit", recordId, expectedRevision: 2,
  feedbackRecordId: note.recordId, feedbackRevision: 1, text: libraryRules.current, reason: "Preserve human notes." } as const;
const replace = { action: "supersede", eventId: "estio-supersede", recordId, expectedRevision: 3,
  draftEventId: edit.eventId, activeRevision: 2, reason: "One source with notes intact." } as const;
const alternative = { ...edit, eventId: "estio-alternative", expectedRevision: 4, text: libraryRules.proposed };
const dismiss = { action: "dismiss", eventId: "estio-dismiss", recordId, expectedRevision: 5,
  draftEventId: alternative.eventId, activeRevision: 4, reason: "Keep the human notes." } as const;

test("private first-party memory on a disposable PostgreSQL socket", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-admin");
  const { readOwnerMemory: read, writeOwnerMemory: write } = await import("./product-memory-store");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const projectId = admin.project.projectId;
  type Input = Parameters<typeof write>[1];
  type Target = Input["target"];
  const estio: Target = { subjectId, nodeRevision: 2, kind: "feature", app: "estio" };
  const submit = (command: Input["command"], target = estio) => write(post(), { target, command });
  const denied = /Product memory/;
  const legacy = { memory: [{ pinned: true, text: "Existing memory" }] };
  await db.buildControl.create({ data: { projectId, worker: legacy } });
  await db.buildNode.create({ data: { projectId, id: subjectId, spec: feature } });
  const approval = { action: "confirm-feature", id: subjectId, name: feature.name, primaryArea: "Studio",
    revision: 1, app: "both", aliases: [], priorKeys: [] } as const;
  const count = () => db.buildMemoryEvent.count();

  await t.test("the gate precedes scope, command and receipt access", async () => {
    const before = { ...session };
    for (const invalid of [{ actor: {} }, { host: "substo.com" }, { host: "tenant.example" }, { userId: "" }]) {
      Object.assign(session, invalid);
      await assert.rejects(read(null as never), BuildForbidden);
      await assert.rejects(write(post(), null as never), BuildForbidden);
      Object.assign(session, before);
    }
    for (const request of [new Request(post().url, { headers }), new Request(post(), { headers: { host: headers.host } }),
      new Request(post(), { headers: { ...headers, origin: "https://substo.com" } }),
      new Request(post(), { headers: { ...headers, "x-forwarded-host": "tenant.example", origin: "https://tenant.example" } }),
      new Request("https://substo.com", { method: "POST", headers: { host: "substo.com", origin: "https://substo.com" } })]) {
      await assert.rejects(write(request, { target: estio, command: note }), BuildForbidden);
    }
    await assert.rejects(write(new Request(post().url + "?projectId=pilot", post()), { target: estio, command: note }));
    await assert.rejects(read({ ...estio, projectId } as Target), denied);
    await assert.rejects(submit(note, { ...estio, nodeRevision: 1 }), denied);
    assert.equal(await count(), 0);
  });

  await confirm(post(), { ...approval, aliases: [], priorKeys: [] });
  const process = newProcessId();
  await confirm(post(), { action: "assign-process", id: process, revision: 0, name: "Import", purpose: "Import video",
    primaryArea: "Studio", app: "estio", aliases: [], priorKeys: [] });
  const operation: Target = { kind: "process", subjectId: process, app: "estio", nodeRevision: 1 };

  await t.test("only confirmed subjects in the correct edition and revision qualify", async () => {
    assert.deepEqual((await read(operation)).items, []);
    for (const target of [{ ...operation, app: "both" }, { ...operation, app: "substo" }, { ...estio, kind: "process" },
      { ...estio, subjectId: "missing" }, { ...estio, nodeRevision: 1 }, { ...estio, projectId: "other" }] as Target[]) {
      await assert.rejects(read(target), denied);
      await assert.rejects(submit(note, target), denied);
    }
    for (const patch of [{ actorId: "forged" }, { actor: "agent" }, { sourceId: "talk" }, { projectId },
      { source: "feedback" }, { at: new Date().toISOString() }, { history: [] }, { evidence: {} }, { text: " " },
      { text: "a".repeat(4001) }, { text: "x\0y" }, { text: "\uD800" }, { action: "record", kind: "check" }]) {
      await assert.rejects(submit({ ...note, ...patch } as typeof note), denied);
    }
    await assert.rejects(submit(draft), /verified adapter/);
    assert.equal(await count(), 0);
  });

  await t.test("simultaneous owner captures retain one exact source and one receipt", async () => {
    const start = Date.now();
    const results = await Promise.all([submit(note), submit(note)]);
    const first = results.find(r => !r.duplicate)!;
    assert.ok(first);
    assert.deepEqual(results.find(r => r.duplicate), { ...first, duplicate: true });
    const row = await db.buildMemoryEvent.findFirstOrThrow();
    assert.equal(row.actorId, "private-admin");
    assert.equal(row.actor, "owner");
    assert.equal(row.source, "feedback");
    assert.equal(row.sourceId, row.evidenceSourceId);
    assert.notEqual(row.sourceId, note.submissionId);
    assert.equal(row.text, libraryFeedback.text);
    assert.equal(row.at.toISOString(), first.at);
    assert.ok(row.at.getTime() >= start && row.at.getTime() <= Date.now());
    for (const patch of [{ text: note.text.trim() }, { reason: "Other" }, { submissionId: "other" },
      { eventId: "new", recordId: "another" }]) await assert.rejects(submit({ ...note, ...patch }), denied);
    sql("-c", `INSERT INTO "User" VALUES ('second','estio','PLATFORM_ADMIN','second-clerk')`);
    session.userId = "second-clerk";
    await assert.rejects(submit(note), denied);
    session.userId = "clerk";
    assert.equal(await count(), 1);
    assert.doesNotMatch(JSON.stringify(results), /private-admin|owner-v1|clerk|submission|text/);
  });

  await t.test("Library review binds the draft, exact evidence and accepted predecessor", async () => {
    await submit(draft);
    assert.ok((await read(estio)).items.every(r => !r.current));
    await assert.rejects(submit({ ...accept, draftEventId: "different" }), denied);
    await assert.rejects(submit({ ...accept, text: "changed" } as typeof accept), denied);
    const original = await submit(accept);
    await assert.rejects(submit({ ...edit, feedbackRecordId: recordId }), /verified adapter/);
    await submit(edit);
    await assert.rejects(submit({ ...replace, activeRevision: 1 }), denied);
    await assert.rejects(submit({ ...accept, eventId: "second", draftEventId: edit.eventId, expectedRevision: 3 }), denied);
    assert.equal((await read(estio)).items.find(r => r.current)?.text, libraryRules.previous);
    await submit(replace);
    await submit(alternative);
    assert.deepEqual(await submit(accept), { ...original, duplicate: true });
    await assert.rejects(submit({ ...accept, draftEventId: edit.eventId }), denied);
    await assert.rejects(submit({ ...replace, reason: "different" }), denied);
    await assert.rejects(submit({ ...dismiss, activeRevision: 2 }), denied);
    const view = await read(estio);
    assert.equal(view.items[0].text, libraryFeedback.text);
    assert.deepEqual(view.items.filter(r => r.current).map(r => [r.recordId, r.revision, r.text, r.feedback]),
      [[recordId, 4, libraryRules.current, { recordId: note.recordId, revision: 1 }]]);
    assert.equal(view.items.at(-1)?.text, libraryRules.proposed);
    assert.equal(view.items.at(-1)?.status, "draft");
    assert.equal(view.items.at(-1)?.activeRevision, 4);
    assert.doesNotMatch(JSON.stringify(view), /private-admin|clerk|owner-v1|actorId|sourceId/);
    assert.equal(await count(), 6);
  });

  await t.test("shared, Substo and process records cannot reuse IDs, originals or citations", async () => {
    const substo: Target = { ...estio, app: "substo" };
    const shared: Target = { ...estio, app: "both" };
    for (const target of [substo, shared, operation]) {
      const other = feedback("other");
      for (const patch of [{ eventId: note.eventId }, { recordId: note.recordId }, { submissionId: note.submissionId }])
        await assert.rejects(submit({ ...other, ...patch }, target), denied);
      await assert.rejects(submit(draft, target), /verified adapter/);
      assert.deepEqual((await read(target)).items, []);
    }
    await submit(feedback("shared"), shared);
    await submit(feedback("process"), operation);
    await submit(feedback("substo"), substo);
    const separate = { ...draft, recordId: "substo-duplicate", eventId: "substo-draft",
      feedbackRecordId: "substo-feedback", text: libraryRules.substo };
    await submit(separate, substo);
    await submit({ ...accept, eventId: "substo-accept", recordId: separate.recordId, draftEventId: separate.eventId }, substo);
    const view = await read(substo);
    assert.deepEqual(view.items.filter(r => r.current).map(r => [r.text, r.revision]), [[libraryRules.substo, 2]]);
    assert.equal(view.items.length, 3);
    assert.equal((await read(estio)).items.length, 6);
    assert.equal((await read(shared)).items.length, 1);
  });

  await t.test("competing goal edits have one winner and one stale request", async () => {
    const goal = { ...draft, kind: "goal", recordId: "goal", eventId: "goal-draft", feedbackRecordId: "process-feedback" } as const;
    await submit(goal, operation);
    const update = { ...edit, recordId: goal.recordId, eventId: "goal-a", expectedRevision: 1, feedbackRecordId: goal.feedbackRecordId };
    const results = await Promise.allSettled([submit(update, operation), submit({ ...update, eventId: "goal-b", text: "Other" }, operation)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const view = await read(operation);
    assert.equal(view.items.length, 3);
    assert.equal(view.items.at(-1)?.kind, "goal");
    assert.ok(view.items.every(r => !r.current));
    await assert.rejects(submit({ ...accept, recordId: goal.recordId, draftEventId: goal.eventId }, operation), denied);
  });

  type Tx = Prisma.TransactionClient;
  async function blocked(lock: (tx: Tx) => Promise<unknown>, run: () => Promise<unknown>, during: (tx: Tx) => Promise<unknown>) {
    let pending!: Promise<unknown>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      await lock(tx);
      pending = run();
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await during(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected a PostgreSQL lock wait");
    });
    return pending;
  }
  const lockNode = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${subjectId} FOR UPDATE`;
  const lockBuild = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
  const lockProject = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE`;

  await t.test("revocation before replay or during insertion denies reads, receipts and writes", async () => {
    const before = await read(estio);
    for (const [lock, run] of [[lockBuild, () => submit(dismiss)], [lockNode, () => read(estio)],
      [lockNode, () => submit(note)], [lockProject, () => submit(dismiss)]] as const) {
      await assert.rejects(blocked(lock, run, tx =>
        tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-admin'`), BuildForbidden);
      await assert.rejects(submit(note), BuildForbidden);
      await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-admin'`;
      assert.deepEqual(await read(estio), before);
    }
    await assert.rejects(blocked(lockProject, () => submit(dismiss), tx =>
      tx.$executeRaw`UPDATE "User" SET "clerkId" = 'replacement' WHERE id = 'private-admin'`), BuildForbidden);
    await db.$executeRaw`UPDATE "User" SET "clerkId" = 'clerk' WHERE id = 'private-admin'`;
    assert.deepEqual(await read(estio), before);
  });

  await t.test("a failed supersession rolls back and discloses no PostgreSQL detail", async () => {
    const before = await read(estio);
    sql("-c", `CREATE FUNCTION fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'sensitive fixture detail'; END $$;
      CREATE TRIGGER fixture_abort AFTER INSERT ON "BuildMemoryEvent" FOR EACH ROW EXECUTE FUNCTION fixture_fail()`);
    await assert.rejects(submit({ ...dismiss, action: "supersede" }), { message: "Product memory unavailable" });
    sql("-c", 'DROP TRIGGER fixture_abort ON "BuildMemoryEvent"');
    assert.deepEqual(await read(estio), before);
    await submit(dismiss);
    const view = await read(estio);
    assert.equal(view.items.at(-1)?.status, "dismissed");
    assert.equal(view.items.find(r => r.current)?.revision, 4);
  });

  await t.test("rename during a wait rejects stale access and keeps the original citation", async () => {
    const before = await read(estio);
    await assert.rejects(blocked(lockNode, () => submit(feedback("stale")), tx =>
      tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1,
        spec = jsonb_set(spec, '{name}', '"Import video"') WHERE id = ${subjectId}`), denied);
    await assert.rejects(read(estio), denied);
    await assert.rejects(submit(note), denied);
    estio.nodeRevision++;
    assert.deepEqual((await read(estio)).items, before.items);
    assert.equal((await submit(note)).duplicate, true);
    await confirm(post(), { ...approval, revision: estio.nodeRevision, name: "Import video", aliases: ["Add source"], priorKeys: [] });
    estio.nodeRevision++;
    assert.deepEqual((await read(estio)).items, before.items);
  });

  await t.test("pages use durable position and replay every earlier record", async () => {
    for (let i = 0; i < 14; i++) await submit(feedback("page-" + i));
    const page = await read(estio);
    assert.equal(page.items.length, 20);
    assert.equal(page.nextPosition, 20);
    const last = await read({ ...estio, afterPosition: page.nextPosition });
    assert.equal(last.items.length, 1);
    assert.equal(last.items[0].position, 21);
    assert.equal(last.nextPosition, null);
    await assert.rejects(read({ ...estio, afterPosition: 22 }), denied);
    assert.deepEqual((await db.buildControl.findFirstOrThrow()).worker, legacy);
    assert.deepEqual(await Promise.all([db.buildTalk.count(), db.buildJob.count(), db.buildEdge.count()]), [0, 0, 0]);
  });

  // Restore only data into a private copy. Never modify the migrated journal.
  await t.test("a restored snapshot preserves the server view and winning receipt after a unique-index wait", async () => {
    const { pg, dir, socket } = fixture;
    const before = await read(estio);
    const last = await read({ ...estio, afterPosition: 20 });
    const dump = dir + "/memory.dump";
    pg("pg_dump", ...socket, "-Fc", "-a", "-t", 'public."BuildMemoryEvent"', "-f", dump, "postgres");
    sql("-c", `ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_original;
      CREATE TABLE "BuildMemoryEvent" (LIKE fixture_original INCLUDING ALL)`);
    pg("pg_restore", ...socket, "-e", "-a", "-d", "postgres", dump);
    assert.deepEqual(await read(estio), before);
    assert.deepEqual(await read({ ...estio, afterPosition: 20 }), last);
    const final = feedback("page-13");
    const receipt = await submit(final);
    assert.equal(receipt.duplicate, true);
    const concurrent = (command: Input["command"]) => {
      sql("-c", `DELETE FROM "BuildMemoryEvent" WHERE "eventId" = 'page-13-capture'`);
      return blocked(tx => tx.$executeRaw`INSERT INTO "BuildMemoryEvent"
        SELECT * FROM fixture_original WHERE "eventId" = ${final.eventId}`, () => submit(command), async () => {});
    };
    assert.deepEqual(await concurrent(final), receipt);
    await assert.rejects(concurrent({ ...final, text: "different" }), denied);
    assert.deepEqual(await read({ ...estio, afterPosition: 20 }), last);
    sql("-c", 'DROP TABLE "BuildMemoryEvent"; ALTER TABLE fixture_original RENAME TO "BuildMemoryEvent"');
  });

  await t.test("gaps, substituted snapshots and malformed data fail closed even outside the page", async () => {
    sql("-c", `ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_original;
      CREATE TABLE "BuildMemoryEvent" AS TABLE fixture_original`);
    for (const fault of [
      `DELETE FROM "BuildMemoryEvent" WHERE "eventId" = 'page-1-capture'`,
      `UPDATE "BuildMemoryEvent" SET text = 'substituted' WHERE "eventId" = 'estio-capture'`,
      `UPDATE "BuildMemoryEvent" SET "actorId" = 'second' WHERE "eventId" = 'estio-draft'`,
      `UPDATE "BuildMemoryEvent" SET "sourceId" = 'unverified' WHERE "eventId" = 'estio-accept'`,
      `UPDATE "BuildMemoryEvent" SET "evidenceRevision" = 1 WHERE "eventId" = 'estio-accept'`,
      `UPDATE "BuildMemoryEvent" SET actor = 'agent' WHERE "eventId" = 'estio-draft'`,
      `UPDATE "BuildMemoryEvent" SET "expectedRevision" = 1 WHERE "eventId" = 'estio-supersede'`,
      `UPDATE "BuildMemoryEvent" SET text = '' WHERE "eventId" = 'page-13-capture'`,
    ]) {
      sql("-c", `TRUNCATE "BuildMemoryEvent"; INSERT INTO "BuildMemoryEvent" TABLE fixture_original; ${fault}`);
      await assert.rejects(read({ ...estio, afterPosition: 20 }), /unavailable/);
      await assert.rejects(submit(note), /unavailable/);
      await assert.rejects(submit(feedback("must-fail")), /unavailable/);
      assert.equal((await read(operation)).items.length, 3);
    }
    sql("-c", 'DROP TABLE "BuildMemoryEvent"; ALTER TABLE fixture_original RENAME TO "BuildMemoryEvent"');
    assert.equal((await read(estio)).items.find(r => r.current)?.revision, 4);
  });

  await t.test("foreign confirmed subjects and colliding events stay outside the pilot", async () => {
    const before = await read(estio);
    // Copies allow otherwise impossible collisions without changing pilot constraints.
    sql("-c", `ALTER TABLE "BuildNode" RENAME TO fixture_nodes;
      CREATE TABLE "BuildNode" AS TABLE fixture_nodes;
      ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_original;
      CREATE TABLE "BuildMemoryEvent" AS TABLE fixture_original;
      INSERT INTO "BuildNode" (id, "projectId", revision, spec, "updatedAt")
        SELECT 'foreign-feature', 'foreign', revision, spec, "updatedAt"
        FROM fixture_nodes WHERE id = 'synthetic-import-video';
      UPDATE "BuildMemoryEvent" SET "projectId" = 'foreign', text = 'foreign evidence';
      INSERT INTO "BuildMemoryEvent" TABLE fixture_original`);
    const foreign = { ...estio, subjectId: "foreign-feature" };
    await assert.rejects(read(foreign), denied);
    await assert.rejects(submit(feedback("outside"), foreign), denied);
    assert.deepEqual(await read(estio), before);
    assert.equal((await submit(note)).duplicate, true);
  });
});
