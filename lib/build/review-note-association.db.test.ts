import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { scanSources, sourceFileId } from "./scanner";
import { legacyNoteFields } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", eventId = randomUUID(), otherEvent = randomUUID();
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const note = { comment: "  Import video\r\n📝 ", goal: "Keep my notes", selection: { kind: "element",
  placement: { routeTemplate: "/studio/library", viewportClass: "wide", key: "studio.library.add-source",
    version: 1, position: { x: 0.1, y: 0.2 } } } };
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  "x-studio-tenant": null };
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED", identity = "DEARBUILD_OWNER_IDENTITY_ENABLED";
const key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
const ledger = "SELECT pg_advisory_xact_lock(741903211)";
const review = { action: "review", eventId };
const history = { action: "history", eventId };
const invalid = { status: "invalid" }, conflict = { status: "conflict" };

test("original owner reviews and corrects one Library observation", { skip: !bin }, async t => {
  const { db, sql, url, admin, request, select, ambient, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("External lookup"));
  const { libraryNoteAssociation: service } = await import("./review-note-association");
  const { readLibraryReviewNote } = await import("./review-note-history");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { suggestLibraryNoteFeatures } = await import("./review-note-features");
  const { confirmProductIdentity: confirm, readPageFeatures } = await import("./product-identity-store");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  select();
  for (const setting of [memory, identity, key, "DEARBUILD_REVIEW_ENABLED"]) {
    const saved = process.env[setting];
    delete process.env[setting];
    t.after(() => { if (saved === undefined) delete process.env[setting]; else process.env[setting] = saved; });
  }
  process.env[key] = randomBytes(32).toString("hex");
  const make = (body: BodyInit, patch: Record<string, string | null> = {}, path = origin + "/api/build/review-note-association") =>
    request({ url: path, headers: { ...headers, ...patch }, body });
  const send = (input: object) => service(make(JSON.stringify(input)));
  const deny = (task: Promise<unknown>) => assert.rejects(task, error => {
    assert.ok(error instanceof BuildForbidden);
    assert.equal(JSON.stringify(error), "{}");
    assert.equal(error.message, "Operator required");
    return true;
  });
  const count = () => db.buildReviewNoteAssociation.count();
  const read = async () => {
    const result = await send(review);
    assert.ok(result?.status === "review");
    assert.doesNotMatch(JSON.stringify(result, (k, v) => k === "reviewRef" ? null : v), /private-|clerk|actorId|aliases|previousName|sourceRevision|Legacy|fingerprint|projectId|reviewerId|buildId|comment|goal|edgeId|evidenceDigest|captureBinding|pageId|Owner described feature/i);
    return result;
  };
  const choose = async (id: string | null) => {
    const result = await read();
    const option = result.options.find(o => id === null ? o.target === null : o.target?.id === id);
    assert.ok(option);
    return { ...option, eventId, disposition: "idea", reason: " \tCafe\u0301 📝\r\n ", outcome: "Keep notes" };
  };
  const rows = () => db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } });
  const state = () => Promise.all([rows(), db.buildMemoryEvent.findMany(), db.buildJob.findMany(), db.buildTalk.findMany(),
    db.buildReviewTicket.findMany(), db.buildControl.findMany(), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } })]);

  await t.test("the write gate, strict host, session and active owner checks precede streaming", async () => {
    const bytes = JSON.stringify(review);
    const reject = async (req: Request) => { await deny(service(req)); assert.equal(req.bodyUsed, false); };
    await reject(make(bytes));
    process.env[memory] = "1";
    await reject(make(bytes));
    run(`${owner}; INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
    for (const name of ["authorization", "origin", "sec-fetch-site", "x-event-id", "x-review-actor", "x-session-id",
      "x-studio-tenant", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-build-project", "x-review-target", "x-feature-id", "x-build-realm"]) {
      await reject(make(bytes, { [name]: "other" }));
    }
    await reject(make(bytes, {}, origin + "/fixture?eventId=" + eventId));
    await reject(make(bytes, {}, "https://substo.com/fixture"));
    await reject(make(bytes, {}, origin + "/private-fixture"));
    await reject(make(bytes, { "x-forwarded-port": "443" }, "https://localhost:3001/api/build/review-note-association"));
    const mismatch = make(bytes);
    ambient().set("cookie", "__session=changed");
    await reject(mismatch);
    session.actor = {};
    await reject(make(bytes));
    session.actor = null;
    assert.equal(await send(review), null);
    const secret = process.env[key];
    delete process.env[key];
    try { await deny(send(review)); } finally { process.env[key] = secret; }
  });

  for (const id of [eventId, otherEvent]) {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId: id, ...note })), {
      projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin, environment: "production",
      sessionVerifier: "d".repeat(64), release });
    assert.ok(data);
    await db.buildReviewNote.create({ data });
  }
  const original = await rows();
  assert.deepEqual((await read()).options, []);
  assert.equal(await db.buildControl.count(), 0);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const propose = (name: string, purpose: string) => ({ id: "feature-" + randomUUID(), app: "estio" as const,
    primaryArea: "Studio" as const, pageId, pageRevision: 1, name, purpose });
  const add = propose("Legacy upload", "Import a video from a URL");
  const find = propose("Search saved sources", "Find sources by title");
  const edit = () => request({ url: origin + "/api/build/product-identity", headers });
  process.env[identity] = "1";
  await confirm(edit(), { action: "create-feature-from-page", ...add }, admin);
  await confirm(edit(), { action: "confirm-feature", id: add.id, revision: 1, app: add.app, primaryArea: add.primaryArea,
    name: "Import video", aliases: ["private-alias"], priorKeys: ["area:private-key"] }, admin);

  await t.test("single suggestion never files. A competing link committed during a wait invalidates the comparison", async () => {
    const one = await read();
    assert.equal(one.current, null);
    assert.equal(one.choices.status, "suggestion");
    assert.deepEqual(one.choices, { eventId, ...await suggestLibraryNoteFeatures(eventId) });
    await deny(Reflect.apply(suggestLibraryNoteFeatures, null, [eventId, admin]));
    const comparison = await readPageFeatures(edit(), { action: "review-page-features", ...find }, admin);
    await confirm(edit(), { action: "create-feature-from-page", ...find,
      distinctPurpose: { confirmation: "different-purpose", review: comparison } }, admin);
    delete process.env[identity];
    const link = await db.buildEdge.delete({ where: { id: "contains-" + find.id } });
    const first = await choose(add.id);
    assert.deepEqual(await blocked(ledger, () => send(first), async tx => {
      await tx.buildEdge.create({ data: { ...link, evidence: link.evidence! } });
    }), conflict);
    const both = await read();
    assert.equal(both.choices.status, "choose");
    assert.deepEqual(both.options.map(o => o.target?.id ?? null), [...[add.id, find.id].sort(), null]);
    assert.equal(await count(), 0);
  });

  await t.test("strict bounded commands and per-action references reject substitution", async () => {
    const command = await choose(add.id);
    const bytes = JSON.stringify(command);
    for (const patch of [{ action: "approve" }, { target: undefined }, { target: null }, { target: [command.target] },
      { disposition: undefined }, { disposition: "accept" }, { outcome: " " }, { reason: "😀".repeat(2001) },
      { actor: admin }, { projectId }, { edition: "estio" }, { authorId: admin.internalUserId }, { evidenceDigest: "forged" },
      { selection: note.selection }, { expectedRevision: -1 }, { reviewRef: undefined }]) {
      assert.deepEqual(await send({ ...command, ...patch }), invalid);
    }
    for (const body of [bytes.replace("{", '{"event\\u0049d":"other",'),
      bytes.replace('"target":{', '"target":{"id":"other",'), bytes.padEnd(65537), new Uint8Array([0xff])]) {
      assert.deepEqual(await service(make(body)), invalid);
    }
    for (const patch of [{ eventId: otherEvent }, { changeId: randomUUID() }, { expectedRevision: 1 },
      { target: { id: find.id, revision: 1 } }, { target: { id: add.id, revision: 1 } },
      { action: "unfile", target: null }, { reviewRef: "a".repeat(180) }]) {
      assert.deepEqual(await send({ ...command, ...patch }), conflict);
    }
    assert.equal(await count(), 0);
  });

  await t.test("streaming cannot transfer the session, membership, account or request", async () => {
    const saved = { ...session };
    for (const change of [
      () => { session.sessionId = "changed"; },
      () => { delete process.env[memory]; },
      () => run(`DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin'; ${owner}`),
      () => run(`UPDATE "User" SET "clerkId"='old' WHERE id='private-admin';
        UPDATE "User" SET "clerkId"='clerk' WHERE id='other'`),
      (req: Request) => { req.headers.set("cookie", "changed"); ambient().set("cookie", "changed"); },
    ]) {
      const bytes = new TextEncoder().encode(JSON.stringify(await choose(add.id)));
      let finish!: () => void;
      const req = make(new ReadableStream({ start(c) { finish = () => { c.enqueue(bytes); c.close(); }; } }));
      const pending = deny(service(req));
      for (let i = 0; i < 200 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(req.bodyUsed);
      change(req);
      finish();
      try { await pending; } finally {
        process.env[memory] = "1";
        Object.assign(session, saved);
        run(`UPDATE "User" SET "clerkId"='second' WHERE id='other';
          UPDATE "User" SET "clerkId"='clerk' WHERE id='private-admin'`);
      }
    }
    assert.equal(await count(), 0);
  });

  await t.test("membership replacement, revoked role, origin, account and session changes veto pending operations", async () => {
    const originalSession = session.sessionId;
    for (const [lock, mutation, restore] of [
      [ledger, `DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin';${owner}`, ""],
      ['SELECT 1 FROM "BuildProjectMember" FOR UPDATE', `UPDATE "BuildProjectMember" SET role='REVIEWER'`,
        `UPDATE "BuildProjectMember" SET role='OWNER'`],
      ['SELECT 1 FROM "BuildOrigin" FOR UPDATE', 'UPDATE "BuildOrigin" SET origin=origin', ""],
      ['SELECT 1 FROM "BuildEdition" FOR UPDATE', 'UPDATE "BuildEdition" SET key=key', ""],
      ['SELECT 1 FROM "User" FOR UPDATE', `UPDATE "User" SET "platformRole"='STANDARD'`,
        `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
    ]) {
      const command = await choose(add.id);
      try {
        await deny(blocked(lock, () => send(command), async tx => {
          for (const statement of mutation.split(";")) await tx.$executeRawUnsafe(statement);
        }));
        if (restore) await deny(send(history));
      } finally { if (restore) run(restore); }
      assert.deepEqual(await send(command), conflict);
    }
    const command = await choose(add.id);
    for (const [lock, input] of [['LOCK TABLE "BuildEdge" IN ACCESS EXCLUSIVE MODE', review],
      ['SELECT 1 FROM "User" FOR UPDATE', command], ['SELECT 1 FROM "BuildOrigin" FOR UPDATE',
        { ...command, expectedRevision: 4 }]] as const) {
      await deny(blocked(lock, () => send(input), async () => { session.sessionId = "replacement"; }));
      session.sessionId = originalSession;
    }
    session.sessionId = "new-session";
    assert.deepEqual(await send(command), conflict);
    assert.equal(await count(), 0);
  });

  await t.test("exact unselected links, page, inventory head and full identity must still match", async () => {
    const command = await choose(add.id), removal = await choose(null);
    const linkId = "contains-" + find.id;
    const link = await db.buildEdge.findUniqueOrThrow({ where: { id: linkId } });
    const restore = () => db.buildEdge.update({ where: { id: linkId }, data: { evidence: link.evidence! } });
    // Alter only a valid distinct-purpose suffix. The visible choices stay identical.
    const before = (await read()).choices;
    assert.deepEqual(await blocked(async tx => {
      await tx.$executeRaw`UPDATE "BuildEdge" SET evidence = jsonb_set(evidence, '{revision}',
        to_jsonb(left(evidence->>'revision', -64) || repeat('c', 64))) WHERE id = ${linkId}`;
    }, () => send(command), async () => {}), conflict);
    assert.deepEqual((await read()).choices, before);
    assert.deepEqual(await send(removal), conflict);
    await restore();
    run(`UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"stale"}' WHERE id='${linkId}'`);
    const partial = await read();
    assert.equal(partial.choices.partial, true);
    assert.equal(partial.choices.candidates.length, 1);
    assert.deepEqual(partial.options, []);
    assert.deepEqual(await send(command), conflict);
    assert.deepEqual(await send(removal), conflict);
    await restore();
    for (const [change, undo] of [
      [`UPDATE "BuildNode" SET revision=revision+1 WHERE id='${pageId}'`,
        `UPDATE "BuildNode" SET revision=revision-1 WHERE id='${pageId}'`],
      [`UPDATE "BuildNode" SET revision=revision+1 WHERE id='${add.id}'`,
        `UPDATE "BuildNode" SET revision=revision-1 WHERE id='${add.id}'`],
      [`UPDATE "BuildControl" SET worker=jsonb_set(worker,'{head}',to_jsonb(repeat('e',40)))`,
        `UPDATE "BuildControl" SET worker=jsonb_set(worker,'{head}',to_jsonb(repeat('a',40)))`],
      [`UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,confirmations,0,actorId}','"other"') WHERE id='${find.id}'`,
        `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,confirmations,0,actorId}','"private-admin"') WHERE id='${find.id}'`],
    ]) {
      run(change);
      assert.deepEqual(await send(command), conflict);
      run(undo);
    }
    assert.equal(await count(), 0);
  });

  // Prepare an eligible third purpose without linking it until the commit probe.
  const third = propose("Organize collections", "Group saved sources into folders");
  process.env[identity] = "1";
  const comparison = await readPageFeatures(edit(), { action: "review-page-features", ...third }, admin);
  await confirm(edit(), { action: "create-feature-from-page", ...third,
    distinctPurpose: { confirmation: "different-purpose", review: comparison } }, admin);
  delete process.env[identity];
  const pendingLink = await db.buildEdge.delete({ where: { id: "contains-" + third.id } });
  const unchanged = await state();
  const first = await choose(add.id);
  const stale = await choose(find.id);
  await t.test("SQL failure releases the change ID. Contention without an exact winner returns a private conflict", async () => {
    for (const code of ["P0001", "23505"]) {
      run(`CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'private fixture failure' USING ERRCODE='${code}'; END $$;
        CREATE TRIGGER refuse AFTER INSERT ON "BuildReviewNoteAssociation" FOR EACH ROW EXECUTE FUNCTION refuse_change()`);
      try {
        if (code === "23505") assert.deepEqual(await send(first), conflict);
        else await deny(send(first));
        assert.equal(await count(), 0);
      } finally { run('DROP TRIGGER refuse ON "BuildReviewNoteAssociation"; DROP FUNCTION refuse_change()'); }
    }
  });

  await t.test("a lost response after commit hides the receipt. Final locks exclude other edits", async () => {
    run(`CREATE FUNCTION hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(853002); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_commit AFTER INSERT ON "BuildReviewNoteAssociation"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_commit()`);
    try {
      await deny(blocked("SELECT pg_advisory_xact_lock(853002)", () => send(first), async tx => {
        for (const table of ["User", "BuildOrigin", "BuildProjectMember", "BuildEdition", "BuildProject"]) {
          const locked = await tx.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "${table}" FOR UPDATE SKIP LOCKED`);
          assert.ok(locked.length < Number(run(`SELECT count(*) FROM "${table}"`)));
        }
        // A new edge also requires KEY SHARE on the project, even without the Build lock.
        await assert.rejects(db.$queryRaw`SELECT 1 FROM "BuildProject" FOR KEY SHARE NOWAIT`, /55P03/);
        await assert.rejects(db.$transaction(async writer => {
          await writer.$executeRaw`SET LOCAL lock_timeout = '150ms'`;
          await writer.$executeRaw`INSERT INTO "BuildEdge" ("projectId",id,"fromId","toId",kind,evidence)
            VALUES (${projectId},${pendingLink.id},${pageId},${third.id},'contains',${JSON.stringify(pendingLink.evidence)}::jsonb)`;
        }), /55P03/);
        session.sessionId = "replacement-after-commit-check";
      }));
    } finally { run('DROP TRIGGER hold_commit ON "BuildReviewNoteAssociation"; DROP FUNCTION hold_commit()'); }
    assert.equal(await count(), 1);
    assert.deepEqual(await send(stale), conflict);
  });

  await t.test("correct, unfile and recover exactly the original receipt under fresh authority", async () => {
    const firstRow = await db.buildReviewNoteAssociation.findFirstOrThrow();
    const expected = { status: "saved", eventId, changeId: first.changeId, revision: 1,
      recordedAt: firstRow.recordedAt.toISOString() };
    assert.deepEqual((await read()).current?.target, first.target);
    const correction = { ...await choose(find.id), disposition: "request", reason: "I meant search" };
    const [a, b] = await Promise.all([send(correction), send(correction)]);
    assert.deepEqual(a, b);
    assert.ok(a?.status === "saved" && a.revision === 2);
    const unfile = { ...await choose(null), disposition: "undecided", outcome: undefined };
    const result = await send(unfile);
    assert.ok(result?.status === "saved" && result.revision === 3);
    const current = (await read()).current;
    assert.equal(current?.target, null);
    assert.equal(current?.revision, 3);
    const page = await send(history);
    assert.ok(page?.status === "history");
    assert.deepEqual(page.items.map(row => row.target), [null, correction.target, first.target]);
    assert.deepEqual(page.items.map(row => row.disposition), ["undecided", "request", "idea"]);
    assert.equal(page.items[2].reason, first.reason);
    assert.equal(page.items[2].outcome, first.outcome);
    assert.deepEqual(await send({ ...history, beforeRevision: 2 }),
      { status: "history", eventId, items: [page.items[2]], beforeRevision: null });
    assert.doesNotMatch(JSON.stringify(page), /changeId|projectId|authorId|clerk|edge|evidence|private-admin|reviewRef/i);
    assert.deepEqual(await send(first), expected);
    for (const patch of [{ disposition: "request" }, { reason: first.reason.trim() }, { outcome: undefined },
      { expectedRevision: 3 }, { target: correction.target }]) assert.deepEqual(await send({ ...first, ...patch }), conflict);
    session.userId = "second";
    for (const input of [review, first, history]) assert.equal(await send(input), null);
    session.userId = "clerk";
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', () => send(first), async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    await deny(send(first));
    run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
    assert.deepEqual(await send(first), expected);
    assert.equal(await count(), 3);
    assert.deepEqual(await state(), unchanged);
    assert.ok(firstRow.edgeId);
    const gone = await db.buildEdge.delete({ where: { id: firstRow.edgeId } });
    assert.deepEqual(await send(first), expected);
    assert.deepEqual(await send(history), page);
    await db.buildEdge.create({ data: { ...gone, evidence: gone.evidence! } });
  });

  await t.test("two different actions at one head produce only one winner", async () => {
    const inputs = [await choose(find.id), await choose(add.id)];
    const results = await Promise.all(inputs.map(send));
    assert.deepEqual(results.map(r => r?.status).sort(), ["conflict", "saved"]);
    assert.equal(await count(), 4);
    assert.deepEqual(await state(), unchanged);
  });

  await t.test("history uses an exclusive revision cursor across corrections and explicit removals", async () => {
    for (let revision = 5; revision <= 22; revision++) {
      const result = await send(await choose(revision % 2 ? add.id : null));
      assert.ok(result?.status === "saved" && result.revision === revision);
    }
    const newest = await send(history);
    assert.ok(newest?.status === "history");
    assert.equal(newest.items.length, 20);
    assert.equal(newest.beforeRevision, 3);
    assert.equal(newest.items[0].target, null);
    const rest = await send({ ...history, beforeRevision: newest.beforeRevision });
    assert.ok(rest?.status === "history");
    assert.deepEqual(rest.items.map(row => row.revision), [2, 1]);
    assert.equal(rest.beforeRevision, null);
    assert.deepEqual(await state(), unchanged);
  });

  await t.test("original history and pre-association Prisma reader retain every capture field", async () => {
    assert.deepEqual(await rows(), original);
    const detail = await readLibraryReviewNote(eventId);
    assert.equal(detail?.comment, note.comment);
    assert.equal(detail?.goal, note.goal);
    assert.deepEqual(detail?.selection, note.selection);
    const previous = process.env.DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT;
    if (previous) {
      const Prior = require(previous).PrismaClient as typeof PrismaClient;
      const rollback = new Prior({ datasourceUrl: url });
      try {
        assert.equal("buildReviewNoteAssociation" in rollback, false);
        assert.deepEqual(await rollback.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }), original.map(legacyNoteFields));
        t.diagnostic("Pre-association reader matched the original notes");
      } finally { await rollback.$disconnect(); }
    }
    assert.equal(network.mock.callCount(), 0);
  });
});
