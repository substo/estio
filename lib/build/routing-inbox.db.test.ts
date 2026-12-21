import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { associationUrl } from "../auth/association-request";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { RoutingOperation } from "./routing-inbox";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", editionKey = "estio";
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123Z", slot: "blue" } as const;
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const ledger = "SELECT pg_advisory_xact_lock(741903211)";
const threadDigest = (id: string) => createHash("sha256").update("private-thread-" + id).digest("hex");
type Attempt = Extract<RoutingOperation, { action: "attempt" }>;

test("one Library inbox event and one unresolved attempt on private PostgreSQL", { skip: !bin, timeout: 60000 }, async t => {
  const { db, sql, pg, dir, url, socket, admin, request, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { libraryRoutingInbox } = await import("./routing-inbox");
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity: confirm, readPageFeatures } = await import("./product-identity-store");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  for (const [name, value] of Object.entries({ DEARBUILD_OWNER_MEMORY_ENABLED: "1",
    DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") })) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  run(`INSERT INTO "User" (id) VALUES ('other');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
  const make = (body: object = {}) => request({ url: associationUrl, headers, body: JSON.stringify(body) });
  const call = (op: RoutingOperation) => libraryRoutingInbox(make(), op);
  const save = async (reviewerId = admin.internalUserId, substo = false) => {
    const eventId = randomUUID();
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId, comment: "  Preserve private notes  ",
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
      projectId, reviewerId, editionKey: substo ? "substo" : editionKey, origin: substo ? "https://substo.com" : origin,
      environment: "production", sessionVerifier: "d".repeat(64), release,
    });
    assert.ok(data);
    const row = await db.buildReviewNote.create({ data });
    return { projectId, editionKey, eventId, recordedAt: row.recordedAt.toISOString() } as const;
  };
  const event = await save(), other = await save(), foreign = await save("other"), substo = await save(undefined, true);
  const { eventId } = event;
  const inspect = () => call({ ...event, action: "inspect" });
  const recover = () => call({ ...event, action: "recover" });
  const propose = (name: string, purpose: string) => ({ id: "feature-" + randomUUID(), app: editionKey,
    primaryArea: "Studio" as const, pageId, pageRevision: 1, name, purpose } as const);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const add = propose("Import video", "Add video URLs"), find = propose("Search sources", "Find sources by title");
  await confirm(make(), { action: "create-feature-from-page", ...add }, admin);
  const comparison = await readPageFeatures(make(), { action: "review-page-features", ...find }, admin);
  await confirm(make(), { action: "create-feature-from-page", ...find,
    distinctPurpose: { confirmation: "different-purpose", review: comparison } }, admin);
  const talk = (id: string, feature: string, app = "estio") => ({
    projectId, id, state: "idle", title: "private-title", threadId: "private-thread-" + id,
    messages: [{ text: "private transcript" }],
    plan: { at: release.at, subject: { id: feature, app, revision: 1 }, items: [], runId: "", started: [] },
  });
  await db.buildTalk.createMany({ data: [talk("add", add.id), talk("find", find.id), talk("opposite", add.id, "substo")] });
  const fileChoice = async (target: string | null, id = eventId, disposition = "request") => {
    const choices = await libraryNoteAssociation(make({ action: "review", eventId: id }));
    assert.ok(choices?.status === "review");
    const option = choices.options.find(o => (o.target?.id ?? null) === target);
    assert.ok(option);
    const saved = await libraryNoteAssociation(make({ ...option, eventId: id, disposition }));
    assert.ok(saved?.status === "saved");
    return saved.revision;
  };
  const attempt = (classificationRevision = 1, talkId = "add", previousReceiptId: string | null = null): Attempt => ({
    ...event, action: "attempt", history: previousReceiptId ? "verified-rejection" : "verified-unsent",
    attempt: { attemptId: randomUUID(), historyProofId: randomUUID(), previousReceiptId, classificationRevision,
      talkId, threadDigest: threadDigest(talkId), workerId: "fixture-mac", policyRevision: 4 },
  });
  const report = (input: Attempt, outcome: "rejected" | "confirmed") => ({
    ...event, action: "receipt", attempt: input.attempt, receiptId: randomUUID(), outcome,
  } as const);
  const protectedRows = () => Promise.all([
    db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), db.buildReviewTicket.findMany(),
    db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildJob.findMany(), db.buildMemoryEvent.findMany(),
    db.buildControl.findMany(), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }), db.buildProjectMember.findMany({ orderBy: { userId: "asc" } }),
  ]);
  const before = await protectedRows();
  const held = { state: "held", attempt: null, receipt: null };

  await t.test("pilot filing and delivery reads do not authorize an inbox write", async () => {
    const keys = ["DEARBUILD_OWNER_LOOKUP_ONLY", "DEARBUILD_OWNER_HISTORY_ENABLED",
      "DEARBUILD_OWNER_ROUTING_READ_ENABLED", "DEARBUILD_OWNER_FILING_ENABLED"];
    const previous = keys.map(key => process.env[key]);
    try {
      for (const key of keys) process.env[key] = "1";
      await assert.rejects(recover(), BuildForbidden);
      assert.equal(await db.buildRoutingInbox.count(), 0);
    } finally {
      keys.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    }
  });

  await t.test("interrupted save, exact receipt, original author and edition, concurrent idempotent recovery", async () => {
    assert.equal(await inspect(), null);
    assert.equal(await call(attempt()), null);
    for (const patch of [foreign, substo, { recordedAt: release.at }, { eventId: randomUUID() }]) {
      assert.equal(await call({ ...event, ...patch, action: "recover" }), null);
    }
    for (const patch of [{ projectId: "other" }, { editionKey: "substo" }, { extra: true }, { eventId: "bad" }]) {
      await assert.rejects(call({ ...event, action: "recover", ...patch } as RoutingOperation), BuildForbidden);
    }
    await assert.rejects(db.buildRoutingInbox.create({ data: { projectId, eventId: substo.eventId } }), /Invalid routing scope/);
    await assert.rejects(db.$transaction(async tx => {
      await tx.buildRoutingInbox.create({ data: { projectId, eventId } });
      throw new Error("interrupted");
    }), /interrupted/);
    assert.equal(await db.buildRoutingInbox.count(), 0);
    assert.deepEqual(await Promise.all([recover(), recover(), recover()]), [held, held, held]);
    assert.equal(await db.buildRoutingInbox.count(), 1);
    assert.deepEqual(await call({ ...other, action: "recover" }), held);
    assert.equal(await db.buildRoutingInbox.count(), 2);
    assert.deepEqual(await inspect(), held);
    assert.equal(await call(attempt()), null);
  });

  await t.test("a second project cannot recover even a colliding observation", async () => {
    await assert.rejects(db.$transaction(async tx => {
      await tx.$executeRawUnsafe('ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only"');
      const projectId = "other-project";
      await tx.buildProject.create({ data: { id: projectId, name: "Synthetic only" } });
      await tx.buildProjectMember.create({ data: { projectId, userId: admin.internalUserId, role: "OWNER" } });
      await tx.buildEdition.create({ data: { projectId, key: editionKey } });
      await tx.buildOrigin.create({ data: { projectId, editionKey, origin, environment: "production" } });
      const note = await tx.buildReviewNote.findFirstOrThrow({ where: { eventId } });
      await tx.buildReviewNote.create({ data: { ...note, projectId } });
      await tx.buildRoutingInbox.create({ data: { projectId, eventId } });
    }), /BuildRoutingInbox_projectId_check/);
    assert.equal(await db.buildProject.count(), 1);
    assert.deepEqual(await inspect(), held);
  });

  await t.test("new attempts require explicit proof, filed request and exact current graph and discussion", async () => {
    assert.equal(await fileChoice(add.id), 1);
    assert.equal(await fileChoice(add.id, other.eventId, "idea"), 1);
    assert.equal(await call({ ...attempt(), ...other }), null);
    for (const patch of [{ historyProofId: undefined }, { attemptId: "invalid" }, { policyRevision: 0 },
      { workerId: "" }, { talkId: "execution-mirror" }, { threadDigest: undefined }]) {
      const first = attempt();
      await assert.rejects(call({ ...first, attempt: { ...first.attempt, ...patch } } as Attempt), BuildForbidden);
    }
    await assert.rejects(call({ ...attempt(), history: undefined } as unknown as Attempt), BuildForbidden);
    assert.equal(await call({ ...attempt(), history: "verified-rejection" }), null);
    for (const input of [attempt(2), attempt(1, "find"), attempt(1, "absent"), attempt(1, "opposite")]) {
      assert.equal(await call(input), null);
      await assert.rejects(db.buildRoutingAttempt.create({ data: { ...input.attempt, eventId, projectId, sequence: 1 } }),
        /Invalid routing destination/);
    }
    const { edgeId } = await db.buildReviewNoteAssociation.findFirstOrThrow({ where: { eventId } });
    assert.ok(edgeId);
    await db.buildEdge.update({ where: { id: edgeId }, data: { kind: "depends" } });
    assert.equal(await call(attempt()), null);
    await db.buildEdge.update({ where: { id: edgeId }, data: { kind: "contains" } });
    await db.$executeRaw`UPDATE "BuildTalk" SET "threadId"='changed' WHERE id='add'`;
    assert.equal(await call(attempt()), null);
    await db.$executeRaw`UPDATE "BuildTalk" SET "threadId"='private-thread-add' WHERE id='add'`;
    assert.equal(await db.buildRoutingAttempt.count(), 0);
  });

  await t.test("a removal committed while waiting invalidates the snapshot, including a direct stale insert", async () => {
    const first = await db.buildReviewNoteAssociation.findFirstOrThrow({ where: { eventId } });
    const stale = attempt();
    assert.equal(await blocked(ledger, () => call(stale), async tx => {
      const { recordedAt, ...choice } = first;
      await tx.buildReviewNoteAssociation.create({ data: { ...choice, expectedRevision: 1, revision: 2,
        changeId: randomUUID(), featureId: null, featureRevision: null, edgeId: null, edgeSource: null, edgeRevision: null } });
    }), null);
    await assert.rejects(db.buildRoutingAttempt.create({ data: { ...stale.attempt, projectId, eventId, sequence: 1 } }),
      /Invalid routing destination/);
    assert.equal(await call(attempt(2)), null);
    assert.equal(await fileChoice(add.id), 3);
    assert.equal(await call(stale), null);
    await assert.rejects(blocked(ledger, () => call(attempt(3)), async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD' WHERE id='private-admin'`;
    }), BuildForbidden);
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN' WHERE id='private-admin'`);
    assert.equal(await db.buildRoutingAttempt.count(), 0);
  });

  const initial = attempt(3);
  await t.test("one competing writer wins. A lost reply never proves rejection", async () => {
    await assert.rejects(db.$transaction(async tx => {
      await tx.buildRoutingAttempt.create({ data: { ...initial.attempt, eventId, projectId, sequence: 1 } });
      throw new Error("interrupted attempt");
    }), /interrupted attempt/);
    assert.deepEqual(await inspect(), held);
    const results = await blocked(ledger, () => Promise.all([call(initial), call(attempt(3))]), async () => {});
    const won = results.filter(Boolean);
    assert.equal(won.length, 1);
    const current = await inspect();
    assert.equal(current?.state, "uncertain");
    assert.deepEqual(won[0], current);
    assert.ok(current?.attempt);
    const { projectId: project, eventId: id, recordedAt, sequence, ...binding } = current.attempt;
    initial.attempt = binding;
    assert.equal(project, projectId);
    assert.equal(id, eventId);
    assert.equal(sequence, 1);
    assert.deepEqual(await call(initial), current);
    assert.deepEqual(await recover(), current);
    assert.equal(await call(attempt(3)), null);
    assert.equal(await call(attempt(3, "add", randomUUID())), null);
    assert.equal(await call({ ...initial, attempt: { ...binding, workerId: "other" } }), null);
    assert.equal(await db.buildRoutingAttempt.count(), 1);
    assert.equal(await db.buildRoutingReceipt.count(), 0);
    assert.doesNotMatch(JSON.stringify(current), /private-|Preserve|transcript/);
  });

  const rejection = report(initial, "rejected");
  const second = attempt(3, "add", rejection.receiptId);
  await t.test("only the exact rejection permits an explicit retry. Stale reports cannot finish its successor", async () => {
    assert.equal(await call(second), null);
    await assert.rejects(db.buildRoutingAttempt.create({ data: { ...second.attempt, eventId, projectId, sequence: 2 } }),
      /Missing routing rejection/);
    await assert.rejects(db.$transaction(async tx => {
      await tx.buildRoutingReceipt.create({ data: { projectId, attemptId: initial.attempt.attemptId,
        receiptId: rejection.receiptId, outcome: "rejected" } });
      throw new Error("interrupted receipt");
    }), /interrupted receipt/);
    assert.equal((await inspect())?.state, "uncertain");
    const rejected = await call(rejection);
    assert.equal(rejected?.state, "rejected");
    assert.deepEqual(await call(rejection), rejected);
    assert.equal(await call({ ...rejection, outcome: "confirmed" }), null);
    assert.equal(await call(attempt(3)), null);
    assert.equal(await call(attempt(3, "add", randomUUID())), null);
    await assert.rejects(call({ ...second, attempt: { ...second.attempt, historyProofId: initial.attempt.historyProofId } }),
      BuildForbidden);
    const [a, b] = await Promise.all([call(second), call(second)]);
    assert.equal(a?.state, "uncertain");
    assert.deepEqual(a, b);
    assert.equal(a?.attempt?.sequence, 2);
    assert.equal(await call(rejection), null);
    assert.equal(await call(report(initial, "confirmed")), null);
    assert.equal(await call(initial), null);
    const ack = report(second, "confirmed");
    for (const patch of [{ classificationRevision: 1 }, { talkId: "find" }, { workerId: "other" },
      { threadDigest: "f".repeat(64) }, { policyRevision: 3 }, { previousReceiptId: null },
      { historyProofId: randomUUID() }, { attemptId: randomUUID() }]) {
      assert.equal(await call({ ...ack, attempt: { ...ack.attempt, ...patch } }), null);
    }
    assert.equal(await call({ ...ack, ...other }), null);
    await assert.rejects(call({ ...ack, receiptId: rejection.receiptId }), BuildForbidden);
    await assert.rejects(call({ ...ack, outcome: "timeout" } as unknown as RoutingOperation), BuildForbidden);
    assert.deepEqual(await inspect(), a);
    assert.equal(await db.buildRoutingAttempt.count(), 2);
    assert.equal(await db.buildRoutingReceipt.count(), 1);
  });

  await t.test("correction and explicit removal retain the possible send and exact historical confirmation", async () => {
    const pending = await inspect();
    assert.equal(await fileChoice(find.id), 4);
    assert.deepEqual(await recover(), pending);
    assert.equal(await call(attempt(4, "find")), null);
    assert.equal(await call(attempt(4, "find", rejection.receiptId)), null);
    assert.equal(await fileChoice(null), 5);
    assert.deepEqual(await inspect(), pending);
    const ack = report(second, "confirmed");
    const result = await call(ack);
    assert.equal(result?.state, "confirmed");
    assert.equal(result?.attempt?.talkId, "add");
    assert.equal(result?.attempt?.classificationRevision, 3);
    assert.deepEqual(await call(ack), result);
    assert.equal(await call(report(second, "rejected")), null);
    assert.equal(await fileChoice(find.id), 6);
    assert.equal(await call(attempt(6, "find", ack.receiptId)), null);
    assert.equal(await call(attempt(6, "find")), null);
    await assert.rejects(db.buildRoutingAttempt.create({ data: { ...attempt(6, "find", ack.receiptId).attempt,
      projectId, eventId, sequence: 3 } }), /Missing routing rejection/);
    assert.deepEqual(await recover(), result);
    assert.equal(await db.buildReviewNoteAssociation.count({ where: { eventId } }), 6);
    assert.deepEqual(await protectedRows(), before);
  });

  await t.test("SQL enforces project, event, unique receipt, predecessor and immutable evidence after restore", async () => {
    const tables = ["BuildRoutingInbox", "BuildRoutingAttempt", "BuildRoutingReceipt"];
    const dump = dir + "/routing.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    pg("createdb", ...socket, "restored");
    pg("pg_restore", ...socket, "-e", "-d", "restored", dump);
    const restored = new PrismaClient({ datasourceUrl: url.replace("/postgres?", "/restored?") });
    t.after(() => restored.$disconnect());
    const snapshot = (client: PrismaClient) => Promise.all([
      client.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }),
      client.buildReviewNoteAssociation.findMany({ orderBy: [{ eventId: "asc" }, { revision: "asc" }] }),
      client.buildRoutingInbox.findMany({ orderBy: { eventId: "asc" } }),
      client.buildRoutingAttempt.findMany({ orderBy: { sequence: "asc" } }),
      client.buildRoutingReceipt.findMany({ orderBy: { receiptId: "asc" } }),
    ]);
    const evidence = await snapshot(db);
    assert.deepEqual(evidence.map(rows => rows.length), [4, 7, 2, 2, 2]);
    for (const client of [db, restored]) {
      assert.equal(await client.buildReviewTicket.count(), 0);
      assert.deepEqual(await snapshot(client), evidence);
      for (const table of tables) {
        await assert.rejects(client.$executeRawUnsafe(`DELETE FROM "${table}"`), /append only/);
        await assert.rejects(client.$executeRawUnsafe(`UPDATE "${table}" SET "recordedAt"=now()`), /append only/);
      }
      await assert.rejects(client.$executeRawUnsafe('TRUNCATE "BuildRoutingInbox","BuildRoutingAttempt","BuildRoutingReceipt","BuildRoutingDispatch"'),
        /append only/);
      const data = { projectId, attemptId: initial.attempt.attemptId, outcome: "confirmed", receiptId: randomUUID() };
      await assert.rejects(client.buildRoutingReceipt.create({ data }), { code: "P2002" });
      await assert.rejects(client.buildRoutingReceipt.create({ data: { ...data, projectId: "other" } }));
      await assert.rejects(client.buildRoutingReceipt.create({ data: { ...data, attemptId: randomUUID() } }), { code: "P2003" });
      await assert.rejects(client.buildRoutingAttempt.create({ data: {
        ...attempt(6, "find", rejection.receiptId).attempt, projectId, eventId, sequence: 4,
      } }), /Missing routing rejection/);
      assert.deepEqual(await snapshot(client), evidence);
    }
    assert.equal(network.mock.callCount(), 0);
  });
});
