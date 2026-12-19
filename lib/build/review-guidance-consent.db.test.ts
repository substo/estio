import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import type { BuildMemoryEvent, Prisma, PrismaClient } from "@prisma/client";
import { origin, reviewFixture } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const previous = process.env.DEARBUILD_TEST_PRE_CONSENT_CLIENT;
const projectId = "estio-pilot", authorId = "private-admin", editionKey = "estio";
const eventId = randomUUID(), featureId = "feature-import", second = "feature-search";
const pageId = "file-" + "a".repeat(24), head = "b".repeat(40), sourceRevision = head + ":" + "c".repeat(64);
const filing = { projectId, eventId, authorId, editionKey, disposition: "request",
  reason: "Private filing reason", outcome: "Private filing outcome", inventoryHead: head, pageId,
  pageRevision: 1, pageSourceRevision: sourceRevision, evidenceDigest: "library-v1:" + "d".repeat(64) };

function choice(revision: number, id: string | null) {
  return { ...filing, revision, expectedRevision: revision - 1, changeId: randomUUID(), featureId: id,
    featureRevision: id ? 2 : null, edgeId: id && "contains-" + id,
    edgeSource: id && "fixture", edgeRevision: id && "v1" };
}

// Independent encoding of the reviewed fields. No timestamps, session data or private copy.
function consent(f: BuildMemoryEvent, d: BuildMemoryEvent, consentId = randomUUID(), policyVersion = 1, audience = "project") {
  const classificationRevision = 1, featureRevision = 2;
  const fields = [policyVersion, audience, projectId, consentId, authorId, editionKey, eventId,
    classificationRevision, featureId, featureRevision, f.sourceId, f.eventId, f.recordId, f.revision,
    f.text, f.reason, d.eventId, d.recordId, d.revision, d.kind, d.text, d.reason];
  return { projectId, consentId, authorId, editionKey, eventId, classificationRevision, featureId, featureRevision,
    feedbackEventId: f.eventId, draftEventId: d.eventId, policyVersion, audience,
    consentDigest: "guidance-v1:" + createHash("sha256").update(JSON.stringify(fields)).digest("hex") };
}

test("private Library consent binds both immutable histories", { skip: !bin }, async t => {
  const { db, sql, pg, socket, dir, url, admin, blocked } = await reviewFixture(t, bin!);
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { writeOwnerMemory, readOwnerMemory } = await import("./product-memory-store");
  const post = () => new Request(origin + "/api/build", { method: "POST", headers: { host: "estio.co", origin } });
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER');
    CREATE ROLE pre_consent LOGIN;
    GRANT SELECT ON "BuildReviewNote", "BuildReviewNoteAssociation", "BuildMemoryEvent" TO pre_consent`);
  const original = await db.buildReviewNote.create({ data: {
    projectId, eventId, reviewerId: authorId, editionKey, origin, environment: "production",
    releaseRevision: head, buildId: "fixture", sourceFingerprint: "a".repeat(64), requestFingerprint: "e".repeat(64),
    captureBinding: "f".repeat(64), comment: "Private observation", goal: "Private goal",
    routeTemplate: "/studio/library", kind: "page", viewportClass: "wide",
  } });
  await db.buildNode.create({ data: { projectId, id: pageId,
    spec: { kind: "page", app: "both", route: "/studio/library", sourceRevision } } });
  for (const id of [featureId, second]) {
    const name = id === featureId ? "Add source" : "Find source";
    await db.buildNode.create({ data: { projectId, id, spec: { name, kind: "feature", app: "both", product: "studio",
      purpose: name, intent: name, journey: name, observed: "fixture", sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], coverage: "inferred" } } });
    await confirmProductIdentity(post(), { action: "confirm-feature", id, revision: 1, name,
      app: "both", primaryArea: "Studio", aliases: [], priorKeys: [] }, admin);
    await db.buildEdge.create({ data: { projectId, id: "contains-" + id, fromId: pageId, toId: id,
      kind: "contains", evidence: { coverage: "confirmed", source: "fixture", revision: "v1" } } });
  }
  const first = await db.buildReviewNoteAssociation.create({ data: choice(1, featureId) });
  const empty = dir + "/before-memory.dump";
  pg("pg_dump", ...socket, "-Fc", "-f", empty, "postgres");

  // Save actual writer rows as test vectors, then rewind only this disposable database.
  const target = { subjectId: featureId, nodeRevision: 2, kind: "feature", app: "estio" } as const;
  const pair = async (scope: Parameters<typeof writeOwnerMemory>[1]["target"]) => {
    const feedback = { action: "feedback", submissionId: randomUUID(), eventId: randomUUID(), recordId: randomUUID(),
      expectedRevision: 0, text: '  Duplicate, "URL"\r\n📝 ', reason: "Check Café and Cafe\u0301." } as const;
    const draft = { action: "draft", eventId: randomUUID(), recordId: randomUUID(), expectedRevision: 0,
      feedbackRecordId: feedback.recordId, feedbackRevision: 1, kind: "decision", text: "Reuse the source.",
      reason: "Keep annotations.\tDo not replace them." } as const;
    const save = async (command: typeof feedback | typeof draft) => {
      await writeOwnerMemory(post(), { target: scope, command }, admin);
      return db.buildMemoryEvent.findUniqueOrThrow({ where: { projectId_eventId: { projectId, eventId: command.eventId } } });
    };
    return [await save(feedback), await save(draft)] as const;
  };
  const [f, d] = await pair(target), [other, proposal] = await pair(target);
  const shared = await pair({ ...target, app: "both" }), foreign = await pair({ ...target, subjectId: second });
  const data = consent(f, d), next = consent(other, proposal);
  const table = db.buildReviewGuidanceConsent;
  const create = (row: Prisma.BuildReviewGuidanceConsentUncheckedCreateInput) => table.create({ data: row });
  const read = () => table.findUniqueOrThrow({ where: { projectId_consentId: { projectId, consentId: data.consentId } } });

  await t.test("valid events for other scopes or a different original cannot be substituted", async () => {
    for (const invalid of [consent(...shared), consent(...foreign), consent(d, f), consent(other, d), consent(f, proposal)]) {
      await assert.rejects(create(invalid), /Invalid guidance (feedback|draft)/);
    }
    for (const patch of [{ projectId: "foreign" }, { authorId: "other" }, { editionKey: "substo" },
      { eventId: randomUUID() }, { classificationRevision: 2 }, { featureRevision: 1 }, { featureId: second },
      { draftEventId: randomUUID() }, { feedbackEventId: randomUUID() }]) {
      await assert.rejects(create({ ...data, ...patch }), /Invalid guidance/);
    }
    for (const invalid of [consent(f, d, randomUUID(), 2), consent(f, d, randomUUID(), 1, "private"),
      consent(f, d, "abcdef01-2345-1678-9abc-000000000001")]) {
      await assert.rejects(create(invalid), /check constraint/);
    }
    for (const patch of [{ consentId: randomUUID() },
      { consentDigest: "guidance-v1:" + "0".repeat(64) }, { consentDigest: "guidance-v2:" + "0".repeat(64) },
      { consentDigest: consent({ ...f, text: f.text!.trim() }, d, data.consentId).consentDigest },
      { consentDigest: consent({ ...f, reason: "Changed" }, d, data.consentId).consentDigest },
      { consentDigest: consent(f, { ...d, text: "Changed" }, data.consentId).consentDigest },
      { consentDigest: consent(f, { ...d, reason: "Changed" }, data.consentId).consentDigest }]) {
      await assert.rejects(create({ ...data, ...patch }), /Invalid guidance digest|check constraint/);
    }
    assert.equal(await table.count(), 0);
  });

  await db.$disconnect();
  pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", empty);
  const append = async (a: BuildMemoryEvent, b: BuildMemoryEvent, abort = false) => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE`;
    await tx.buildMemoryEvent.create({ data: a });
    await tx.buildMemoryEvent.create({ data: b });
    await tx.buildReviewGuidanceConsent.create({ data: consent(a, b, data.consentId) });
    if (abort) throw new Error("Abort after consent");
  });
  await t.test("malformed owner snapshots and a late failure roll back all three rows", async () => {
    for (const patch of [{ actorId: "other" }, { actor: "reviewer" }, { sourceRevision: "owner-v1:" + "a".repeat(64) },
      { evidenceSourceId: "other" }, { text: "Changed feedback" }, { reason: "Changed reason" }]) {
      await assert.rejects(append({ ...f, ...patch }, d), /Invalid guidance feedback/);
    }
    for (const patch of [{ actorId: "other" }, { actor: "agent" }, { source: "story" }, { kind: "goal" },
      { sourceId: "owner-v1:" + "a".repeat(64) }, { text: "Changed draft" }, { reason: "Changed reason" }]) {
      await assert.rejects(append(f, { ...d, ...patch }), /Invalid guidance draft/);
    }
    await assert.rejects(append(f, d, true), /Abort after consent/);
    assert.equal(await db.buildMemoryEvent.count(), 0);
    assert.equal(await table.count(), 0);
  });

  await t.test("committed triple survives a lost reply. Same consent and same draft each have one winner", async () => {
    await append(f, d);
    await db.$disconnect();
    const { recordedAt, ...receipt } = await read();
    assert.deepEqual(receipt, data);
    assert.ok(recordedAt instanceof Date);
    assert.doesNotMatch(JSON.stringify(receipt), /Private|annotations|Duplicate|fixture|session/);
    await assert.rejects(create(data), { code: "P2002" });
    await assert.rejects(create(consent(f, d)), { code: "P2002" });
    await db.buildMemoryEvent.create({ data: other });
    await db.buildMemoryEvent.create({ data: proposal });
    await assert.rejects(create(consent(other, proposal, data.consentId)), { code: "P2002" });
    const page = await readOwnerMemory(target);
    assert.equal(page.items.length, 4);
    for (const marker of [data.consentId, data.consentDigest, eventId, first.reason!, original.comment]) {
      assert.equal(JSON.stringify(page).includes(marker), false);
    }
  });

  await t.test("a membership change during a real lock wait blocks consent", async () => {
    await assert.rejects(blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => create(next), async tx => {
      await tx.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: new Date() } });
    }), /Invalid guidance filing/);
    await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { revokedAt: null, role: "REVIEWER" } });
    await assert.rejects(create(next), /Invalid guidance filing/);
    await db.buildProjectMember.updateMany({ where: { userId: authorId }, data: { role: "OWNER" } });
  });

  await t.test("a concurrent duplicate waits for commit and cannot replace server time", async () => {
    await assert.rejects(blocked(async tx => {
      await tx.buildReviewGuidanceConsent.create({ data: { ...next, recordedAt: new Date(0) } });
    }, () => create(next), async () => {
      assert.equal(await table.count(), 1);
    }), { code: "P2002" });
    assert.equal(await table.count(), 2);
    assert.ok((await table.findFirstOrThrow({ where: { consentId: next.consentId } })).recordedAt > new Date(0));
  });

  await t.test("a later review prevents retroactive consent for a closed draft", async () => {
    const [source, closed] = await pair(target);
    await writeOwnerMemory(post(), { target, command: { action: "dismiss", eventId: randomUUID(),
      recordId: closed.recordId, expectedRevision: 1, activeRevision: null, draftEventId: closed.eventId,
      reason: "Withdraw the proposal." } }, admin);
    await assert.rejects(create(consent(source, closed)), /Invalid guidance draft/);
  });

  const unchanged = await read();
  const [third, pending] = await pair(target);
  await t.test("correction during a wait and subsequent removal preserve the exact historical filing", async () => {
    await assert.rejects(blocked('SELECT id FROM "BuildProject" FOR UPDATE', () => create(consent(third, pending)), async tx => {
      await tx.buildReviewNoteAssociation.create({ data: choice(2, second) });
    }), /Invalid guidance filing/);
    await db.buildReviewNoteAssociation.create({ data: choice(3, null) });
    await assert.rejects(create({ ...consent(third, pending), classificationRevision: 3 }), /Invalid guidance filing/);
    await db.buildNode.update({ where: { id: featureId }, data: { revision: { increment: 1 } } });
    assert.deepEqual(await read(), unchanged);
  });

  const history = () => Promise.all([db.buildReviewNote.findMany(),
    db.buildReviewNoteAssociation.findMany({ orderBy: { revision: "asc" } }),
    db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }),
    table.findMany({ orderBy: { consentId: "asc" } })]);
  const before = await history();
  assert.deepEqual(before[0], [original]);
  assert.deepEqual(before[1][0], first);
  const checkImmutable = async () => {
    for (const statement of ['UPDATE "BuildReviewGuidanceConsent" SET audience = audience',
      'DELETE FROM "BuildReviewGuidanceConsent"', 'TRUNCATE "BuildReviewGuidanceConsent"']) {
      await assert.rejects(db.$executeRawUnsafe(statement), /append only/);
    }
    assert.deepEqual(await history(), before);
  };
  const checkPrior = async () => {
    const Prior = require(previous!).PrismaClient as typeof PrismaClient;
    const prior = new Prior({ datasourceUrl: url.replace("fixture@", "pre_consent@") });
    try {
      assert.equal("buildReviewGuidanceConsent" in prior, false);
      assert.deepEqual(await prior.buildReviewNote.findMany(), before[0]);
      assert.deepEqual(await prior.buildReviewNoteAssociation.findMany({ orderBy: { revision: "asc" } }), before[1]);
      assert.deepEqual(await prior.buildMemoryEvent.findMany({ orderBy: { position: "asc" } }), before[2]);
      await assert.rejects(prior.$queryRawUnsafe('SELECT * FROM "BuildReviewGuidanceConsent"'), /permission denied/);
    } finally { await prior.$disconnect(); }
  };
  await t.test("old client reads existing histories only", { skip: !previous }, checkPrior);
  await t.test("restart and custom restore preserve both links, references and mutation guards", async () => {
    await checkImmutable();
    const dump = dir + "/consents.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await db.$disconnect();
    pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-m", "fast", "-w", "restart");
    assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
    assert.deepEqual(await history(), before);
    await db.$disconnect();
    pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", dump);
    await checkImmutable();
    assert.deepEqual(await read(), unchanged);
    await assert.rejects(create(consent(third, pending)), /Invalid guidance filing/);
  });
  await t.test("old client stays restricted after restore", { skip: !previous }, checkPrior);

  // Generate valid historical rows before linking. Restore only this private
  // fixture to exercise a writer that knows nothing about consent.
  const reset = async (rows = [f, d, other, proposal]) => {
    await db.$disconnect();
    pg("pg_restore", ...socket, "--clean", "-e", "-d", "postgres", empty);
    for (const row of rows) await db.buildMemoryEvent.create({ data: row });
  };
  type Command = Parameters<typeof writeOwnerMemory>[1]["command"];
  const write = (command: Command) => writeOwnerMemory(post(), { target, command });
  const accept = { action: "accept", eventId: randomUUID(), recordId: d.recordId, expectedRevision: 1,
    draftEventId: d.eventId, activeRevision: null, reason: "Ordinary review" } as const;
  const edit = { action: "edit", eventId: randomUUID(), recordId: d.recordId, expectedRevision: 2,
    text: "Revised rule", reason: "Different evidence", feedbackRecordId: other.recordId, feedbackRevision: 1 } as const;
  const alternate = { action: "draft", eventId: randomUUID(), recordId: randomUUID(), expectedRevision: 0,
    kind: "goal", text: "Another rule", reason: "Reuse", feedbackRecordId: f.recordId, feedbackRevision: 1 } as const;
  const swap = { ...edit, recordId: alternate.recordId, expectedRevision: 1, eventId: randomUUID() };
  const rejected = { message: "Product memory changed or invalid" };
  await reset();
  for (const command of [accept, edit, alternate, swap]) await write(command);
  const historical = await db.buildMemoryEvent.findMany({ where: { position: { gt: 4 } }, orderBy: { position: "asc" } });
  assert.equal(historical.length, 4);
  await reset();
  await t.test("an ordinary acceptance waiting on a concurrent consent sees the committed link", async () => {
    await assert.rejects(blocked(async tx => {
      await tx.buildReviewGuidanceConsent.create({ data });
    }, () => write(accept), async () => {
      assert.equal(await table.count(), 0);
    }), rejected);
    assert.equal(await table.count(), 1);
    await assert.rejects(write({ ...edit, expectedRevision: 1 }), rejected);
    await assert.rejects(write({ ...edit, recordId: proposal.recordId, expectedRevision: 1,
      feedbackRecordId: f.recordId }), rejected);
    assert.equal(await db.buildMemoryEvent.count(), 4);
  });

  await t.test("an older client with INSERT can bypass the guard but cannot free either chain", { skip: !previous }, async () => {
    const Prior = require(previous!).PrismaClient as typeof PrismaClient;
    const prior = new Prior({ datasourceUrl: url.replace("fixture@", "pre_consent@") });
    try {
      await assert.rejects(prior.buildMemoryEvent.create({ data: historical[0] }), /permission denied/);
      sql("-c", 'GRANT INSERT ON "BuildMemoryEvent" TO pre_consent');
      await assert.rejects(prior.$queryRawUnsafe('SELECT * FROM "BuildReviewGuidanceConsent"'), /permission denied/);
      for (const row of historical) await prior.buildMemoryEvent.create({ data: row });
    } finally {
      sql("-c", 'REVOKE INSERT ON "BuildMemoryEvent" FROM pre_consent');
      await prior.$disconnect();
    }
    const page = await readOwnerMemory(target);
    assert.deepEqual(page.items.filter(item => item.current).map(item => item.eventId), [accept.eventId]);
    for (const command of [accept, edit, alternate, swap]) await assert.rejects(write(command), rejected);
    await assert.rejects(write({ ...accept, action: "supersede", eventId: randomUUID(),
      expectedRevision: 3, draftEventId: edit.eventId, activeRevision: 2 }), rejected);
    await assert.rejects(write({ ...accept, recordId: alternate.recordId, eventId: randomUUID(),
      expectedRevision: 2, draftEventId: swap.eventId }), rejected);
    assert.deepEqual(await readOwnerMemory(target), page);
    const unrelated = { ...accept, eventId: randomUUID(), recordId: proposal.recordId, draftEventId: proposal.eventId };
    const saved = await write(unrelated);
    assert.equal(saved.duplicate, false);
    assert.deepEqual(await write(unrelated), { ...saved, duplicate: true });
  });

  await t.test("the unique-index receipt retry checks a link installed after the first attempt", async () => {
    await reset([f]);
    const { lockBuildLedger } = await import("./store");
    const original = { ...alternate, kind: "decision", recordId: d.recordId, eventId: d.eventId,
      text: d.text!, reason: d.reason } as const;
    let linking!: Promise<void>;
    // The competing insert holds the unique index. Queue consent on the
    // ledger before releasing that insert, ahead of the receipt-only retry.
    await assert.rejects(blocked(async tx => {
      await tx.buildMemoryEvent.create({ data: d });
    }, () => write(original), async tx => {
      linking = db.$transaction(async writer => {
        await lockBuildLedger(writer);
        await writer.buildReviewGuidanceConsent.create({ data });
      });
      void linking.catch(() => {});
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=741903211 AND NOT granted`;
        if (waits.length) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Consent did not wait for the ledger");
    }), rejected);
    await linking;
    assert.equal(await db.buildMemoryEvent.count(), 2);
    assert.equal((await read()).draftEventId, d.eventId);
  });
});
