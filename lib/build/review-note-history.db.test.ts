import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { adminProject, BuildForbidden, type BuildAdmin } from "./project-access";
import { locationId, origin, reviewFixture } from "./review-authority.test.fixture";
import { normalizeLibraryReviewNote } from "./review-note";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot";
const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
const page = { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } as const;
const region = { ...page, kind: "region", frame: "library-root-v1",
  bounds: { left: 0, top: 50, right: 999, bottom: 1000 } };
const placement = { key: "studio.library.add-source", version: 1, routeTemplate: page.routeTemplate,
  viewportClass: "narrow", position: { x: 0.2504, y: 0.7496 } };
const original = { eventId: randomUUID(), comment: " \tKeep <b>Café</b> Cafe\u0301 📝\r\n ", goal: "\n保留我的笔记\t",
  selection: { kind: "element", placement } };
const release = { revision: "a".repeat(40), buildId: "fixture_A-1", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const deny = (attempt: Promise<unknown>) => assert.rejects(attempt, (error: unknown) => {
  assert.ok(error instanceof BuildForbidden);
  assert.equal(error.message, "Operator required");
  assert.equal(error.cause, undefined);
  assert.equal(JSON.stringify(error), "{}");
  return true;
});

test("private owner Library history on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, request, select, ambient, session, admin, blocked, authority } = await reviewFixture(t, bin!);
  const { recentLibraryReviewNotes: recent, readLibraryReviewNote: read } = await import("./review-note-history");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const enabled = "DEARBUILD_REVIEW_ENABLED", previous = process.env[enabled];
  t.after(() => { if (previous === undefined) delete process.env[enabled]; else process.env[enabled] = previous; });
  const actor = Object.assign(session, { sessionStatus: "active" });
  const workspace = () => {
    const h = ambient();
    for (const key of [...h.keys()]) h.delete(key);
    h.set("host", "estio.co");
    h.set("x-forwarded-host", "estio.co");
    h.set("x-forwarded-proto", "https");
    h.set("sec-fetch-site", "same-origin");
  };
  const capture = { projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin,
    environment: "production", sessionVerifier: "d".repeat(64), release } as const;
  const columns = (note: object, context: Parameters<typeof reviewNoteColumns>[1] = capture) => {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify(note)), context);
    assert.ok(data);
    return data;
  };
  const detail = () => read(original.eventId);
  const denyBoth = async () => { await deny(recent()); await deny(detail()); };
  workspace();
  await denyBoth();
  run(`${owner};
    INSERT INTO "BuildNode" (id,spec,"updatedAt") VALUES ('library','{"name":"Add source"}',now());
    INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','other-clerk');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
  assert.deepEqual(await recent(), { items: [], partial: false });
  assert.equal(await detail(), null);

  await t.test("End, fresh sign-in and renamed product preserve prose and placement without receipt replay", async () => {
    process.env[enabled] = "1";
    const proof = "e".repeat(64);
    async function launch() {
      const grant = (await authority.issueReviewGrant(request(), proof)).take();
      return (await authority.exchangeReviewGrant(request(), proof, grant)).take();
    }
    const token = await launch();
    const save = (secret: string) => authority.submitLibraryReviewNote(request({ body: JSON.stringify(original) }),
      proof, secret, async () => ({ routeTemplate: page.routeTemplate, view: "saved-sources", serving: release, captured: release }));
    const receipt = await save(token);
    await authority.endReviewSession(request(), proof, token);
    await deny(save(token));
    actor.sessionId = "new-session";
    const replacement = await launch();
    await deny(save(replacement));
    await authority.endReviewSession(request(), proof, replacement);
    assert.equal(await db.buildReviewTicket.count(), 0);
    delete process.env[enabled];
    select();
    workspace();
    const before = await detail();
    assert.deepEqual(before, { ...normalizeLibraryReviewNote(original), recordedAt: receipt.recordedAt,
      edition: "estio", origin, environment: "production", release: { revision: release.revision, buildId: release.buildId } });
    run(`UPDATE "BuildNode" SET spec='{"name":"Import video"}',revision=revision+1 WHERE id='library'`);
    actor.sessionId = "reloaded";
    workspace();
    const reloaded = await detail();
    assert.deepEqual(reloaded, before);
    assert.ok(reloaded?.selection.kind === "element");
    assert.deepEqual(reloaded.selection.placement.position, { x: 0.25, y: 0.75 });
    const index = await recent();
    assert.deepEqual(index, { items: [{ ...receipt, kind: "element", placementKey: placement.key }], partial: false });
    for (const value of [index, reloaded]) {
      assert.throws(() => adminProject(value as unknown as BuildAdmin, "read"), BuildForbidden);
      for (const secret of [locationId, admin.internalUserId, admin.clerkUserId, token, proof, release.fingerprint]) {
        assert.ok(!JSON.stringify(value).includes(secret));
      }
    }
  });

  await t.test("foreign author, origin and edition look absent, even to another active owner", async () => {
    const other = { eventId: randomUUID(), comment: "Other owner", selection: page };
    const edition = { ...other, eventId: randomUUID(), comment: "Substo" };
    const alternate = { ...other, eventId: randomUUID(), comment: "Another site" };
    run(`INSERT INTO "BuildOrigin" VALUES ('estio-pilot','estio','production','https://other.invalid')`);
    await db.buildReviewNote.createMany({ data: [
      columns(other, { ...capture, reviewerId: "other" }),
      columns(edition, { ...capture, editionKey: "substo", origin: "https://substo.com" }),
      columns(alternate, { ...capture, origin: "https://other.invalid" }),
    ] });
    for (const note of [other, edition, alternate]) assert.equal(await read(note.eventId), null);
    assert.deepEqual((await recent()).items.map(r => r.eventId), [original.eventId]);
    const saved = { ...actor };
    Object.assign(actor, { userId: "other-clerk", sessionId: "other-session" });
    try {
      assert.equal(await detail(), null);
      assert.deepEqual((await recent()).items.map(r => r.eventId), [other.eventId]);
      assert.equal((await read(other.eventId))?.comment, other.comment);
    } finally { Object.assign(actor, saved); }
    for (const invalid of ["", original.eventId.toUpperCase(), original.eventId + "\n", "a".repeat(64),
      undefined, null, { eventId: original.eventId, reviewerId: "other" }, { startsWith: "" }]) {
      await deny(read(invalid as string));
    }
  });

  await t.test("page, region and identical timestamps stay exact across the 20-item boundary", async () => {
    const notes = Array.from({ length: 20 }, (_, i) => ({
      eventId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      comment: "Private " + i, selection: i === 0 ? region : page,
    }));
    const recordedAt = new Date("2099-01-01T00:00:00Z");
    const rows = notes.map(note => ({ ...columns(note), recordedAt }));
    await db.buildReviewNote.createMany({ data: rows.slice(0, 19) });
    assert.equal((await recent()).partial, false);
    await db.buildReviewNote.create({ data: rows[19] });
    const expected = { items: notes.slice().reverse().map(({ eventId, selection }) =>
      ({ eventId, recordedAt: recordedAt.toISOString(), kind: selection.kind, placementKey: null })), partial: true };
    assert.deepEqual(await recent(), expected);
    assert.deepEqual(await recent(), expected);
    assert.equal((await detail())?.comment, original.comment);
    for (const note of notes.slice(0, 2)) {
      assert.deepEqual(await read(note.eventId), { ...note, recordedAt: recordedAt.toISOString(),
        origin, environment: "production", edition: "estio", release: { revision: release.revision, buildId: release.buildId } });
    }
  });

  await t.test("a stale account, impersonation, bearer or mismatched host cannot authorize either query", async () => {
    const saved = { ...actor };
    for (const patch of [{ isAuthenticated: false }, { actor: {} }, { tokenType: "api_key" }, { sessionStatus: "pending" },
      { sessionId: "" }, { userId: "" }]) {
      Object.assign(actor, patch);
      try { await denyBoth(); } finally { Object.assign(actor, saved); }
    }
    for (const [key, value] of Object.entries({ host: "substo.com", origin: "https://other.invalid",
      "x-forwarded-host": "www.estio.co", "x-forwarded-proto": "http", "x-forwarded-port": "80",
      authorization: "Bearer fixture", forwarded: "host=estio.co", "sec-fetch-site": "cross-site" })) {
      ambient().set(key, value);
      try { await denyBoth(); } finally { workspace(); }
    }
    process.env.DEARBUILD_REVIEW_ENVIRONMENT = "preview";
    try { await denyBoth(); } finally { process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production"; }
    for (const [change, restore] of [
      [`UPDATE "User" SET "authRealm"='substo'`, `UPDATE "User" SET "authRealm"='estio'`],
      [`UPDATE "BuildProjectMember" SET role='REVIEWER'`, `UPDATE "BuildProjectMember" SET role='OWNER'`],
      [`UPDATE "BuildOrigin" SET "editionKey"='substo'`, `UPDATE "BuildOrigin" SET "editionKey"='estio' WHERE origin <> 'https://substo.com'`],
      [`UPDATE "BuildOrigin" SET environment='preview'`, `UPDATE "BuildOrigin" SET environment='production'`],
      [`ALTER TABLE "BuildReviewNote" RENAME TO private_unavailable`, `ALTER TABLE private_unavailable RENAME TO "BuildReviewNote"`],
    ]) {
      run(change);
      try { await denyBoth(); } finally { run(restore); }
    }
  });

  const noteLock = 'LOCK TABLE "BuildReviewNote" IN ACCESS EXCLUSIVE MODE';
  await t.test("the database selects no bulk prose or private digests", async () => {
    for (const list of [true, false]) {
      await blocked<unknown>(noteLock, () => list ? recent() : detail(), async tx => {
        const [wait] = await tx.$queryRaw<{ query: string }[]>`
          SELECT query FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        const select = wait.query.split(" FROM ")[0];
        assert.match(select, /"eventId"/);
        assert.doesNotMatch(select, /reviewerId|sourceFingerprint|requestFingerprint|captureBinding|\*/);
        assert.equal(select.includes('"comment"'), !list);
        assert.equal(select.includes('"goal"'), !list);
      });
    }
  });

  await t.test("changes during the note query veto recent references and exact detail", async () => {
    for (const operation of [detail, recent]) {
      for (const [change, restore] of [
        [`UPDATE "User" SET "platformRole"='STANDARD'`, `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
        [`UPDATE "User" SET "clerkId"='reassigned' WHERE id='private-admin'`, `UPDATE "User" SET "clerkId"='clerk' WHERE id='private-admin'`],
        [`UPDATE "BuildProjectMember" SET "revokedAt"=now()`, `UPDATE "BuildProjectMember" SET "revokedAt"=NULL`],
        [`DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin';${owner}`, ""],
        [`UPDATE "BuildOrigin" SET origin=origin`, ""],
        [`UPDATE "BuildEdition" SET key=key`, ""],
      ]) {
        try {
          await deny(blocked<unknown>(noteLock, operation, async tx => {
            for (const statement of change.split(";")) await tx.$executeRawUnsafe(statement);
          }));
          if (restore) await denyBoth();
        } finally { if (restore) run(restore); }
      }
      const saved = { ...actor };
      try {
        await deny(blocked<unknown>(noteLock, operation, async () => { actor.sessionId = "changed"; }));
      } finally { Object.assign(actor, saved); }
    }
    assert.equal((await detail())?.goal, original.goal);
  });

  await t.test("final shared locks wait for a competing revocation after reading the note", async () => {
    await deny(blocked('SELECT 1 FROM "User" FOR UPDATE', detail, async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD'`;
    }));
    run(`UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`);
    await deny(blocked('SELECT 1 FROM "BuildProjectMember" FOR UPDATE', recent, async tx => {
      await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=now()`;
    }));
    run(`UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
    await deny(blocked('SELECT 1 FROM "BuildOrigin" FOR UPDATE', detail, async tx => {
      await tx.$executeRaw`UPDATE "BuildOrigin" SET environment='preview'`;
    }));
    run(`UPDATE "BuildOrigin" SET environment='production'`);
    assert.equal((await detail())?.comment, original.comment);
  });

  await t.test("a second synthetic project cannot shadow a pilot event or appear in recent results", async () => {
    const before = await recent();
    const foreign = { ...original, comment: "Foreign project" };
    const separate = { ...foreign, eventId: randomUUID() };
    // Last case in the disposable cluster. Retain the single-project check for new rows.
    run(`ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only";
      INSERT INTO "BuildProject" (id,name) VALUES ('other-project','Synthetic');
      ALTER TABLE "BuildProject" ADD CONSTRAINT "BuildProject_pilot_only" CHECK (id='estio-pilot') NOT VALID;
      INSERT INTO "BuildProjectMember" VALUES ('other-project','private-admin','OWNER');
      INSERT INTO "BuildEdition" VALUES ('other-project','estio');
      INSERT INTO "BuildOrigin" VALUES ('other-project','estio','production','https://estio.co')`);
    await db.buildReviewNote.createMany({ data: [foreign, separate].map(note => ({
      ...columns(note, { ...capture, projectId: "other-project" }), recordedAt: new Date("2100-01-01T00:00:00Z"),
    })) });
    assert.equal(await read(separate.eventId), null);
    assert.equal((await detail())?.comment, original.comment);
    assert.deepEqual(await recent(), before);
    assert.equal(await db.buildReviewNote.count(), 26);
    assert.equal(await db.buildReviewTicket.count(), 0);
    for (const table of ["BuildJob", "BuildTalk", "BuildControl", "BuildMemoryEvent", "BuildEdge"]) {
      assert.equal(run(`SELECT count(*) FROM "${table}"`), "0");
    }
  });
});
