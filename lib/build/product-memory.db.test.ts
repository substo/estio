import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient, type BuildMemoryEvent, type Prisma } from "@prisma/client";
import { readProductMemory, reviseProductMemory, type ProductMemoryEvent, type ProductMemoryScope } from "./product-memory";
import { createLibraryHistory, libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const legacyClient = process.env.DEARBUILD_TEST_LEGACY_CLIENT;
const pilot = "estio-pilot";
type Journal = { scope: ProductMemoryScope; events: ProductMemoryEvent[] };

// Remap only fresh, private fixture copies. BuildNode still has a global primary key.
function pilotJournal({ scope, events }: Journal): Journal {
  assert.equal(scope.projectId, "synthetic-library-pilot");
  return {
    scope: { ...scope, projectId: pilot, subjects: scope.subjects.map(s => ({ ...s, projectId: pilot })) },
    events: events.map(e => ({ ...e, projectId: pilot })),
  };
}

// A test codec only. No database rows are trusted as validated events.
function row({ change, at, ...event }: ProductMemoryEvent, index: number): BuildMemoryEvent {
  const evidence = "evidence" in change ? change.evidence : undefined;
  return {
    ...event, at: new Date(at), position: BigInt(index + 1),
    eventId: change.eventId, recordId: change.recordId, expectedRevision: change.expectedRevision,
    action: change.action, reason: change.reason, kind: "kind" in change ? change.kind : null,
    text: "text" in change ? change.text : null, supersedes: "supersedes" in change ? change.supersedes : null,
    evidenceSourceId: evidence?.kind === "source" ? evidence.id : null,
    sourceRevision: evidence?.kind === "source" ? evidence.revision : null,
    evidenceRecordId: evidence?.kind === "memory" ? evidence.recordId : null,
    evidenceRevision: evidence?.kind === "memory" ? evidence.revision : null,
  };
}

async function replay(db: Prisma.TransactionClient, { scope, events }: Journal) {
  const { subjects, ...where } = scope;
  const rows = await db.buildMemoryEvent.findMany({ where, orderBy: { position: "asc" } });
  const history = rows.map(({ projectId, subjectId, app, actor, actorId, source, sourceId, at, revision,
    position, eventId, recordId, action, reason, expectedRevision, kind, text, evidenceRecordId, evidenceRevision,
    evidenceSourceId, sourceRevision, supersedes }, index) => {
    assert.equal(position, BigInt(index + 1));
    return { projectId, subjectId, app, actor, actorId, source, sourceId, at: at.toISOString(), revision,
      change: { eventId, recordId, action, reason, expectedRevision,
        ...(kind !== null && { kind }), ...(supersedes !== null && { supersedes }),
        ...(text !== null && { text, evidence: evidenceRecordId === null
          ? { kind: "source", id: evidenceSourceId, revision: sourceRevision }
          : { kind: "memory", recordId: evidenceRecordId, revision: evidenceRevision } }),
      } };
  });
  assert.deepEqual(history, events);
  const result = readProductMemory({ ...where, subjects }, history as ProductMemoryEvent[]);
  assert.deepEqual(result, readProductMemory(scope, events));
  return result;
}

test("permanent DearBuild memory on a private socket", { skip: !bin }, async t => {
  const { db, sql, dir, url, pg, socket } = await buildTestDatabase(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const fixture = createLibraryHistory();
  const estio = pilotJournal(fixture.estio), substo = pilotJournal(fixture.substo), adjacent = pilotJournal(fixture.adjacent);
  const journals = [estio, substo, adjacent];
  const { subjectId } = estio.scope;
  const [feedback, draft, accept, edit, supersede] = estio.events.map(row);
  const [proposal] = substo.events.map(row);
  const create = (data: BuildMemoryEvent) => db.buildMemoryEvent.create({ data });
  const reject = (data: BuildMemoryEvent, error: RegExp) => assert.rejects(create(data), error);
  const unique = /Unique constraint/;
  const original = { memory: [{ pinned: true, text: "Keep me" }] };
  await db.buildControl.create({ data: { projectId: pilot, worker: original } });
  await db.buildNode.createMany({ data: [subjectId, adjacent.scope.subjectId].map(id => ({
    projectId: pilot, id, spec: { kind: "feature", app: "both" },
  })) });
  sql("-c", `CREATE ROLE journal LOGIN;
    GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "BuildMemoryEvent" TO journal;
    GRANT TRUNCATE ON "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview" TO journal;
    CREATE ROLE legacy LOGIN;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk" TO legacy`);
  const socketUrl = (name: string, role: string) => url.replace("fixture@", role + "@").replace("/postgres?", "/" + name + "?");
  const client = (name: string) => new PrismaClient({ datasourceUrl: socketUrl(name, "journal") });

  await t.test("rollback leaves the scope empty and releases the position, IDs and feedback source", async () => {
    await assert.rejects(db.$transaction(async tx => {
      await tx.buildMemoryEvent.create({ data: feedback });
      await tx.buildMemoryEvent.create({ data: { ...draft, evidenceRevision: 2 } });
    }), /Invalid memory citation/);
    assert.equal(await db.buildMemoryEvent.count(), 0);
    await reject({ ...feedback, position: BigInt(2) }, /Missing memory position/);
    await reject({ ...feedback, subjectId: "absent" }, /Foreign key/);
    await reject({ ...feedback, app: "all" }, /BuildMemoryEvent_app_check/);
    await reject({ ...feedback, sourceRevision: null }, /BuildMemoryEvent_body/);
    await reject({ ...feedback, kind: null }, /BuildMemoryEvent_command/);
    await reject({ ...feedback, expectedRevision: 1 }, /expectedRevision/);
    await reject({ ...draft, position: BigInt(1), evidenceRecordId: draft.recordId }, /Invalid memory citation/);
    await assert.rejects(db.buildMemoryEvent.createMany({ data: [
      { ...draft, position: BigInt(1) }, { ...feedback, position: BigInt(2) },
    ] }), /Invalid memory citation/);
  });

  await t.test("a stale competing append loses, exact retries replay the first receipt", async () => {
    const writer = client("postgres");
    try {
      await writer.buildMemoryEvent.create({ data: feedback });
      const race = await Promise.allSettled([create(draft), writer.buildMemoryEvent.create({ data: draft })]);
      assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
      const loser = race.find(r => r.status === "rejected");
      assert.ok(loser?.status === "rejected" && loser.reason.code === "P2002");
      await writer.buildMemoryEvent.createMany({ data: estio.events.map(row).slice(2) });
      for (const journal of [substo, adjacent]) await writer.buildMemoryEvent.createMany({ data: journal.events.map(row) });
      const { revisions, current } = await replay(writer, estio);
      assert.equal(revisions[0].text, libraryFeedback.text);
      assert.deepEqual(current.map(r => [r.text, r.revision]), [[libraryRules.current, 4]]);
      const { actor, actorId, source, sourceId, change } = revisions[1].event;
      const server = { actor, actorId, source, sourceId, at: "2026-12-20T01:00:00.001Z" };
      const history = revisions.map(r => r.event);
      assert.deepEqual(reviseProductMemory(estio.scope, history, server, change), { duplicate: true, event: history[1] });
      assert.throws(() => reviseProductMemory(estio.scope, history, { ...server, actorId: "other" }, change), /Conflicting/);
    } finally { await writer.$disconnect(); }
  });

  const next = BigInt(7);
  const fresh = { ...draft, position: next, recordId: "new", eventId: "another" };
  await t.test("exact ownership, references, predecessor order and shared scope", async () => {
    for (const scope of [
      { subjectId, app: "both", position: BigInt(1) },
      { subjectId, app: "substo", position: BigInt(3) },
      { subjectId: adjacent.scope.subjectId, app: "estio", position: BigInt(3) },
    ]) {
      await reject({ ...fresh, ...scope }, /Invalid memory citation/);
      await reject({ ...edit, ...scope, eventId: "move" }, /Invalid memory predecessor/);
      await reject({ ...proposal, ...scope, recordId: draft.recordId, eventId: "reuse" }, unique);
      await reject({ ...proposal, ...scope, recordId: "new", eventId: accept.eventId }, unique);
      await reject({ ...feedback, ...scope, recordId: "new", eventId: "new" }, unique);
    }
    await reject({ ...fresh, evidenceRevision: 2 }, /Invalid memory citation/);
    await reject({ ...fresh, at: new Date(feedback.at.getTime() - 1) }, /Invalid memory citation/);
    await reject({ ...edit, position: next, eventId: "gap", revision: 7, expectedRevision: 6 }, /Invalid memory predecessor/);
    await reject({ ...edit, position: next, eventId: "stale" }, unique);
    await reject({ ...edit, position: next, recordId: feedback.recordId, revision: 2, expectedRevision: 1 }, /Invalid memory predecessor/);
    const review = { ...supersede, eventId: "review", position: next, revision: 6, expectedRevision: 5,
      at: new Date("2026-12-19T10:06:00Z") };
    for (const supersedes of [1, 3, 5, 6, 9]) {
      await reject({ ...review, supersedes }, /Invalid memory supersession/);
    }
    await reject(review, unique); // Revision 2 already has a successor.
    await reject({ ...review, action: "accept", supersedes: null }, unique);
    await reject({ ...review, text: "replacement" }, /BuildMemoryEvent_body/);
    await reject({ ...review, supersedes: 4, at: feedback.at }, /Invalid memory predecessor/);
    await assert.rejects(db.buildNode.delete({ where: { id: subjectId } }), /Foreign key/);
    await assert.rejects(db.buildNode.update({ where: { id: subjectId }, data: { id: "moved" } }), /Foreign key/);
  });

  await t.test("concurrent drafts compete for one head, tied clocks retain append order", async () => {
    const scope = { ...estio.scope, app: "both" as const };
    const { actor, actorId, source, sourceId, change } = substo.events[0];
    const server = { actor, actorId, source, sourceId, at: "2026-12-19T10:00:00.123Z" };
    const choices = ["one", "two"].map(key => reviseProductMemory(scope, [], server,
      { ...change, recordId: "shared", eventId: "z-" + key, reason: "  " + key + "\r\n" }).event);
    const results = await Promise.allSettled(choices.map(event => create(row(event, 0))));
    const winner = results.findIndex(r => r.status === "fulfilled");
    assert.ok(winner >= 0);
    const loser = results[1 - winner];
    assert.ok(loser.status === "rejected" && loser.reason.code === "P2002");
    const events = [choices[winner]];
    assert.throws(() => reviseProductMemory(scope, events, server, choices[1 - winner].change), /Stale/);
    const cited = reviseProductMemory(scope, events, server, {
      action: "draft", eventId: "a-later", recordId: "second", expectedRevision: 0, kind: "goal",
      text: "Shared rule", reason: "Equal time", evidence: { kind: "memory", recordId: "shared", revision: 1 },
    }).event;
    await create(row(cited, 1));
    events.push(cited);
    const shared = { scope, events };
    journals.push(shared);
    assert.deepEqual((await replay(db, shared)).current, []);
  });

  await t.test("foreign IDs can repeat only under a matching project and node in a rolled-back fixture", async () => {
    const { foreign } = fixture;
    const projectId = foreign.scope.projectId;
    const id = "foreign-library";
    const second = async (tx: Prisma.TransactionClient) => {
      await tx.$executeRawUnsafe('ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only"');
      await tx.buildProject.create({ data: { id: projectId, name: "Synthetic only" } });
      await tx.buildNode.create({ data: { projectId, id, spec: {} } });
    };
    const other = { ...foreign.scope, subjectId: id,
      subjects: foreign.scope.subjects.map(s => ({ ...s, nodeId: id })) };
    const events = foreign.events.map(e => ({ ...e, subjectId: id }));
    await assert.rejects(db.$transaction(async tx => {
      await second(tx);
      await tx.buildMemoryEvent.createMany({ data: events.map(row) });
      assert.equal((await replay(tx, { scope: other, events })).current[0].text, libraryRules.otherProject);
      await tx.buildMemoryEvent.create({ data: { ...feedback, projectId, subjectId: id } });
      throw new Error("rollback foreign fixture");
    }), /rollback foreign fixture/);
    for (const [data, error] of [
      [{ ...proposal, projectId }, /Foreign key/],
      [{ ...feedback, subjectId: id, eventId: "bad", recordId: "bad", sourceId: "bad" }, /Foreign key/],
      [{ ...fresh, projectId, subjectId: id, position: BigInt(1) }, /Invalid memory citation/],
      [{ ...accept, projectId, subjectId: id, position: BigInt(1) }, /Invalid memory predecessor/],
    ] as const) {
      await assert.rejects(db.$transaction(async tx => {
        await second(tx);
        await tx.buildMemoryEvent.create({ data });
      }), error);
    }
    assert.equal(await db.buildProject.count(), 1);
    await assert.rejects(db.buildProject.create({ data: { id: projectId, name: "Rejected" } }), /BuildProject_pilot_only/);
  });

  await t.test("restored journal replays exactly and rejects runtime mutation", async () => {
    const replacement = reviseProductMemory(estio.scope, estio.events, {
      actor: "owner", actorId: "synthetic-owner", source: "review", sourceId: "review-3", at: "2026-12-19T10:06:00.123Z",
    }, {
      action: "supersede", eventId: "review", recordId: draft.recordId, expectedRevision: 5, supersedes: 4,
      reason: "Synthetic append after recovery.",
    }).event;
    const dump = dir + "/memory.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "restored");
    pg("pg_restore", ...socket, "-e", "-d", "restored", dump);
    for (const name of ["postgres", "restored"]) {
      const writer = client(name);
      try {
        await assert.rejects(writer.buildMemoryEvent.updateMany({ data: { reason: "replaced" } }), /append only/);
        await assert.rejects(writer.buildMemoryEvent.deleteMany(), /append only/);
        await assert.rejects(writer.$executeRawUnsafe('TRUNCATE "BuildMemoryEvent"'), /foreign key constraint/);
        await assert.rejects(writer.$executeRawUnsafe('TRUNCATE "BuildMemoryEvent", "BuildReviewGuidanceConsent", "BuildReviewGuidanceReview"'), /append only/);
        await assert.rejects(writer.buildMemoryEvent.create({ data: { ...fresh, evidenceRevision: 4 } }), /Invalid memory citation/);
        await assert.rejects(writer.buildMemoryEvent.create({
          data: { ...feedback, position: next, eventId: "new", recordId: "new" },
        }), unique);
        assert.equal(await writer.buildMemoryEvent.count(), 12);
        for (const journal of journals) await replay(writer, journal);
        await writer.$transaction(async tx => {
          await tx.buildMemoryEvent.create({ data: row(replacement, estio.events.length) });
          if (name === "postgres") {
            await assert.rejects(db.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${pilot} FOR UPDATE NOWAIT`,
              /55P03|could not obtain lock/);
          }
        });
        const after = await replay(writer, { ...estio, events: [...estio.events, replacement] });
        assert.deepEqual(after.current.map(r => r.revision), [6]);
      } finally { await writer.$disconnect(); }
    }
  });

  await t.test("pre-project client retains original access and pinned memory", { skip: !legacyClient }, async () => {
    const { PrismaClient: Legacy } = require(legacyClient!) as typeof import("@prisma/client");
    for (const name of ["postgres", "restored"]) {
      const old = new Legacy({ datasourceUrl: socketUrl(name, "legacy") });
      try {
        assert.equal("buildProject" in old, false);
        const control = await old.buildControl.update({ where: { id: "build" }, data: { revision: { increment: 1 } } });
        assert.deepEqual(control.worker, original);
        await old.buildNode.update({ where: { id: subjectId }, data: { revision: { increment: 1 } } });
        await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildMemoryEvent"'), /permission denied/);
      } finally { await old.$disconnect(); }
    }
  });
});
