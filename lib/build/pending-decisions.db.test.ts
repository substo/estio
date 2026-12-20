import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { pendingDecisions, pendingDecisionsRequest, pendingDecisionLimit } from "./pending-decisions-api";
import { ownerMemoryPage, type OwnerMemoryTarget } from "./product-memory-api";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const estio = { subjectId: "library-import", kind: "feature", app: "estio", nodeRevision: 2 } as const;
const substo = { ...estio, app: "substo" } as const;
const shared = { ...estio, app: "both" } as const;
const search = { ...estio, subjectId: "library-search" };
const empty = { status: "complete", items: [] };
const denied = { status: "denied" };
const limit = { status: "incomplete", reason: "limit" };

test("strict pending references exclude selectors, private fields, duplicates and misleading coverage", () => {
  const request = { action: "pending-decisions" };
  assert.deepEqual(pendingDecisionsRequest.parse(request), request);
  for (const extra of [{ projectId: "other" }, { actor: {} }, { app: "both" }, { target: estio }, { command: {} }])
    assert.equal(pendingDecisionsRequest.safeParse({ ...request, ...extra }).success, false);
  const a = { target: estio, kind: "goal", recordId: "a", eventId: "e", revision: 1, position: 2 };
  const b = { ...a, recordId: "b", eventId: "f", position: 3 };
  const valid = { status: "complete", items: [a, b] };
  assert.deepEqual(pendingDecisions.parse(valid), valid);
  for (const patch of [
    { actorId: "private" }, { items: undefined }, { status: "truncated" }, { status: "incomplete", reason: "limit" },
    { items: [b, a] }, { items: [a, a] }, { items: [a, { ...b, position: 2 }] },
    { items: [a, { ...b, eventId: "e" }] }, { items: [a, { ...b, target: { ...estio, nodeRevision: 3 } }] },
    ...[{ kind: "feedback" }, { revision: 0 }, { position: 1 }, { text: "private" }, { eventId: "bad/id" },
      { target: { ...estio, kind: "process" } }, { target: { ...estio, name: "private" } },
      { target: { ...estio, nodeRevision: 2 ** 31 } }].map(change => ({ items: [{ ...a, ...change }] })),
  ]) assert.equal(pendingDecisions.safeParse({ ...valid, ...patch }).success, false);
});

test("pending owner proposals on disposable PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-admin");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { readPendingDecisions } = await import("./pending-decisions");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const { writeOwnerMemory, readOwnerMemory } = await import("./product-memory-store");
  const post = () => new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  });
  const read = () => readPendingDecisions(admin);
  const previous = process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    else process.env.DEARBUILD_OWNER_MEMORY_ENABLED = previous;
  });
  const route = async (status: 200 | 503 = 200) => {
    const response = await POST(new Request("https://estio.co/api/build/product-memory", {
      method: "POST", headers: { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" },
      body: JSON.stringify({ action: "pending-decisions" }),
    }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result: unknown = await response.json();
    return status === 200 ? pendingDecisions.parse(result) : result;
  };
  const state = () => Promise.all([
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildControl.findMany(), db.buildJob.findMany(), db.buildTalk.findMany(), db.buildEdge.findMany(),
  ]);
  await t.test("only an issued, still authorized Estio administrator can read even an empty project", async () => {
    assert.deepEqual(await readPendingDecisions({ ...admin }), denied);
    assert.deepEqual(await readPendingDecisions(null as never), denied);
    session.host = "substo.com";
    assert.deepEqual(await read(), denied);
    session.host = "estio.co";
    session.actor = {};
    assert.deepEqual(await read(), denied);
    session.actor = null;
    assert.deepEqual(await read(), empty);
    assert.equal(await db.buildControl.count(), 0);
  });

  const base = { name: "Library", app: "both", product: "studio", purpose: "Save URL", intent: "Keep notes",
    journey: "Add", observed: "Ready", sourceRefs: [], sourceRevision: "r1", checks: [], coverage: "inferred", freshness: "unknown" };
  const page = "file-0123456789abcdef01234567";
  await db.buildNode.createMany({ data: [page, estio.subjectId, search.subjectId].map(id => ({
    id, projectId, spec: { ...base, kind: id === page ? "page" : "feature" },
  })) });
  const common = { primaryArea: "Studio" as const, aliases: [], priorKeys: [] };
  for (const [target, name] of [[shared, "Add source"], [search, "Search saved sources"]] as const) {
    await confirm(post(), { ...common, action: "confirm-feature", id: target.subjectId, revision: 1, name, app: target.app });
    await db.buildEdge.create({ data: { projectId, fromId: page, toId: target.subjectId, kind: "contains",
      evidence: { source: "owner", revision: "r1", coverage: "confirmed" } } });
  }
  const operation = { subjectId: newProcessId(), kind: "process", nodeRevision: 1, app: "substo" } as const;
  await confirm(post(), { ...common, action: "assign-process", id: operation.subjectId, revision: 0,
    name: "Import", purpose: "Import video", app: operation.app });
  const write = (target: OwnerMemoryTarget, command: Parameters<typeof writeOwnerMemory>[1]["command"]) =>
    writeOwnerMemory(post(), { target, command });
  const note = (target: OwnerMemoryTarget, key: string) => write(target, {
    action: "feedback", submissionId: "private-" + key, recordId: key + "-note", eventId: key + "-capture",
    expectedRevision: 0, text: libraryFeedback.text, reason: "private-original",
  });
  const draft = (target: OwnerMemoryTarget, recordId: string, key = recordId, kind: "decision" | "goal" = "decision") =>
    write(target, { action: "draft", kind, recordId, eventId: recordId + "-draft", expectedRevision: 0,
      feedbackRevision: 1, feedbackRecordId: key + "-note", reason: "private-reason", text: libraryRules.previous });
  const edit = (expectedRevision: number) => write(estio, { action: "edit", recordId: "import", expectedRevision,
    eventId: "edit-" + expectedRevision, feedbackRevision: 1, feedbackRecordId: "import-note",
    reason: "private-edit", text: expectedRevision === 2 ? libraryRules.current : libraryRules.proposed });

  await t.test("feedback and completed reviews never become pending guidance", async () => {
    await note(estio, "import");
    assert.deepEqual(await read(), empty);
    await draft(estio, "import");
    await write(estio, { action: "accept", recordId: "import", eventId: "accepted", expectedRevision: 1,
      draftEventId: "import-draft", activeRevision: null, reason: "private-accept" });
    assert.deepEqual(await read(), empty);
    await edit(2);
    await write(estio, { action: "supersede", recordId: "import", eventId: "replaced", expectedRevision: 3,
      draftEventId: "edit-2", activeRevision: 2, reason: "private-replace" });
    assert.deepEqual(await read(), empty);
    await edit(4);
    await write(estio, { action: "dismiss", recordId: "import", eventId: "dismissed", expectedRevision: 5,
      draftEventId: "edit-4", activeRevision: 4, reason: "private-dismiss" });
    assert.deepEqual(await read(), empty);
  });
  for (let i = 0; i < 13; i++) await note(estio, "padding-" + i);
  await edit(6);
  await edit(7);
  for (const [target, key] of [[substo, "substo"], [shared, "shared"], [search, "search"], [operation, "process"]] as const) {
    await note(target, key);
    await draft(target, key, key, key === "search" ? "goal" : "decision");
  }
  await confirm(post(), { ...common, action: "confirm-feature", id: estio.subjectId, revision: 2,
    name: "Import video", app: "both", aliases: ["Add source"] });
  const reference = (target: OwnerMemoryTarget, recordId: string) => ({
    target: target.subjectId === estio.subjectId ? { ...target, nodeRevision: 3 } : target,
    kind: recordId === "search" ? "goal" : "decision", recordId, eventId: recordId + "-draft", revision: 1, position: 2,
  });
  const latest = { ...reference(estio, "import"), eventId: "edit-7", revision: 8, position: 22 };
  const expected = { status: "complete", items: [latest, reference(operation, "process"), reference(search, "search"),
    reference(shared, "shared"), reference(substo, "substo")] };
  await t.test("one latest edit, both editions, shared, assigned process and separate features after rename", async () => {
    const before = await state();
    const start = performance.now();
    assert.deepEqual(await read(), expected);
    t.diagnostic(`${before[0].length} events, one local read ${(performance.now() - start).toFixed(1)} ms`);
    assert.deepEqual(await route(), expected);
    const fresh = ownerMemoryPage.parse(await readOwnerMemory({ ...latest.target, afterPosition: latest.position - 1 }, admin));
    const [head] = fresh.items;
    assert.ok(head.head && head.status === "draft" && head.eventId === latest.eventId && head.revision === latest.revision);
    assert.equal(head.activeRevision, 4);
    assert.ok(fresh.related.some(row => row.current && row.text === libraryRules.current));
    assert.deepEqual(await state(), before);
  });

  async function duringWait(change: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    let pending!: ReturnType<typeof read>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "BuildMemoryEvent" IN ACCESS EXCLUSIVE MODE`;
      pending = read();
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await change(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected a PostgreSQL lock wait");
    });
    return pending;
  }
  await t.test("demotion and reassignment to another admin during a blocked read deny the original actor", async () => {
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`), denied);
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.deepEqual(await duringWait(async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId"='old' WHERE id='private-admin'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
    }), denied);
    assert.deepEqual(await read(), denied);
    sql("-c", `DELETE FROM "User" WHERE id='replacement'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await read(), expected);
  });

  // Exercise invalid restorations on copies only. Keep the migration constraints intact.
  sql("-c", `ALTER TABLE "BuildNode" RENAME TO original_nodes;
    CREATE TABLE "BuildNode" AS TABLE original_nodes;
    ALTER TABLE "BuildMemoryEvent" RENAME TO original_events;
    CREATE TABLE "BuildMemoryEvent" AS TABLE original_events`);
  const reset = (fault = "") => sql("-c", `TRUNCATE "BuildNode", "BuildMemoryEvent";
    INSERT INTO "BuildNode" TABLE original_nodes;
    INSERT INTO "BuildMemoryEvent" TABLE original_events; ${fault}`);
  await t.test("a concurrent committed draft appears only on the next snapshot", async () => {
    reset(`DELETE FROM "BuildMemoryEvent" WHERE "eventId"='shared-draft'`);
    const earlier = await read();
    assert.deepEqual(earlier, { ...expected, items: expected.items.filter(i => i.recordId !== "shared") });
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`INSERT INTO "BuildMemoryEvent" SELECT * FROM original_events WHERE "eventId"='shared-draft'`), earlier);
    assert.deepEqual(await read(), expected);
  });
  await t.test("foreign collisions stay outside both reads, including the budgets", async () => {
    reset(`UPDATE "BuildNode" SET "projectId"='foreign';
      INSERT INTO "BuildNode" TABLE original_nodes;
      UPDATE "BuildMemoryEvent" SET "projectId"='foreign', text='foreign';
      INSERT INTO "BuildMemoryEvent" TABLE original_events;
      INSERT INTO "BuildMemoryEvent" SELECT e.* FROM "BuildMemoryEvent" e, generate_series(1,1100)
        WHERE e."projectId"='foreign' AND e."eventId"='substo-draft'`);
    assert.deepEqual(await read(), expected);
    sql("-c", `DELETE FROM "BuildMemoryEvent" WHERE "projectId"='estio-pilot'`);
    assert.deepEqual(await read(), empty);
  });
  await t.test("bad identities, scope, missing events and substituted evidence cannot report an empty list", async () => {
    for (const fault of [
      `DELETE FROM "BuildNode" WHERE id='library-import'`,
      `INSERT INTO "BuildNode" SELECT * FROM original_nodes WHERE id='library-import'`,
      `UPDATE "BuildNode" SET revision=2 WHERE id='library-import'`,
      `UPDATE "BuildNode" SET spec=spec-'productIdentity' WHERE id='library-import'`,
      `UPDATE "BuildNode" SET spec=spec || '{"app":"estio"}' WHERE id='library-import'`,
      `DELETE FROM "BuildMemoryEvent" WHERE "eventId"='padding-2-capture'`,
      `UPDATE "BuildMemoryEvent" SET app='unknown' WHERE "eventId"='shared-draft'`,
      `UPDATE "BuildMemoryEvent" SET text='changed' WHERE "eventId"='substo-capture'`,
      `UPDATE "BuildMemoryEvent" SET actor='agent' WHERE "eventId"='edit-7'`,
      `UPDATE "BuildMemoryEvent" SET "sourceId"='bad' WHERE "eventId"='dismissed'`,
      `DELETE FROM "BuildMemoryEvent" WHERE "eventId"<>'search-capture'; UPDATE "BuildMemoryEvent" SET text='bad'`,
    ]) {
      reset(fault);
      assert.deepEqual(await read(), { status: "incomplete", reason: "evidence" }, fault);
    }
    assert.deepEqual(await route(), { status: "incomplete", reason: "evidence" });
    reset(`ALTER TABLE "BuildMemoryEvent" RENAME TO unavailable`);
    assert.deepEqual(await read(), { status: "unavailable", reason: "read-failed" });
    assert.deepEqual(await route(503), { error: "Product memory unavailable" });
    sql("-c", 'ALTER TABLE unavailable RENAME TO "BuildMemoryEvent"');
  });
  await t.test("budget exhaustion never replays prefixes or emits an empty success", async () => {
    reset(`INSERT INTO "BuildMemoryEvent" SELECT e.* FROM original_events e, generate_series(1,1024)
      WHERE e."eventId"='shared-capture'`);
    assert.deepEqual(await read(), limit);
    assert.deepEqual(await route(), limit);
    reset(`INSERT INTO "BuildNode" SELECT n.* FROM original_nodes n, generate_series(1,128) WHERE id='library-search'`);
    assert.deepEqual(await read(), limit);
    reset(`UPDATE "BuildNode" SET spec=spec || jsonb_build_object('name',repeat('x',131072)) WHERE id='library-search'`);
    assert.deepEqual(await read(), limit);
    reset();
  });
  await t.test("output limit follows stable record order after verifying all journals", async () => {
    for (let i = pendingDecisionLimit; i >= 1; i--) {
      await draft(search, "a-" + String(i).padStart(2, "0"), "search");
      if (i === expected.items.length + 1) {
        const full = pendingDecisions.parse(await read());
        assert.equal(full.status, "complete");
        assert.equal(full.items.length, pendingDecisionLimit);
      }
    }
    const before = await state();
    const result = pendingDecisions.parse(await read());
    assert.equal(result.status, "truncated");
    assert.deepEqual(result.items.map(i => i.recordId),
      Array.from({ length: pendingDecisionLimit }, (_, i) => "a-" + String(i + 1).padStart(2, "0")));
    assert.deepEqual(await route(), result);
    assert.deepEqual(await state(), before);
    sql("-c", `UPDATE "BuildMemoryEvent" SET text='bad' WHERE "eventId"='substo-draft'`);
    assert.deepEqual(await read(), { status: "incomplete", reason: "evidence" });
  });
});
