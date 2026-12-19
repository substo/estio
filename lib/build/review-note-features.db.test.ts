import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { BuildForbidden } from "./project-access";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import { scanSources, sourceFileId } from "./scanner";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot";
const owner = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`;
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const page = { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" };
const region = { ...page, kind: "region", frame: "library-root-v1",
  bounds: { left: 10, top: 50, right: 900, bottom: 950 } };
const element = (suffix: string) => ({ kind: "element", placement: { routeTemplate: page.routeTemplate,
  viewportClass: "narrow", key: "studio.library." + suffix, version: 1, position: { x: 0.4, y: 0.8 } } });
const header = element("add-source"), empty = element("add-source-empty"), search = element("search");

test("owner Library feature suggestions on private PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, admin, ambient, session, blocked, select } = await reviewFixture(t, bin!);
  const { suggestLibraryNoteFeatures: suggest } = await import("./review-note-features");
  const { readLibraryReviewNote } = await import("./review-note-history");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity: confirm, readPageFeatures } = await import("./product-identity-store");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  select();
  const actor = Object.assign(session, { sessionStatus: "active" });
  const headers = ambient();
  headers.set("x-forwarded-host", "estio.co");
  headers.set("x-forwarded-proto", "https");
  headers.set("sec-fetch-site", "same-origin");
  const setting = "DEARBUILD_OWNER_IDENTITY_ENABLED", saved = process.env[setting];
  t.after(() => { if (saved === undefined) delete process.env[setting]; else process.env[setting] = saved; });
  process.env[setting] = "1";
  const request = () => new Request(origin + "/api/build/product-identity", {
    method: "POST", headers: { host: "estio.co", origin },
  });
  const capture = { projectId, reviewerId: admin.internalUserId, editionKey: "estio", origin,
    environment: "production", sessionVerifier: "d".repeat(64), release } as const;
  async function save(selection: object, comment: string, goal?: string,
    context: Parameters<typeof reviewNoteColumns>[1] = capture, eventId = randomUUID()) {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId, selection, comment, goal })), context);
    assert.ok(data);
    await db.buildReviewNote.create({ data });
    return eventId;
  }
  const state = async () => ({
    events: await db.buildReviewNote.findMany({ orderBy: { eventId: "asc" } }),
    nodes: await db.buildNode.findMany({ orderBy: { id: "asc" } }),
    edges: await db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    jobs: await db.buildJob.findMany(), talks: await db.buildTalk.findMany(), control: await db.buildControl.findMany(),
    memory: await db.buildMemoryEvent.findMany(), tickets: await db.buildReviewTicket.findMany(),
  });
  const deny = (task: Promise<unknown>) => assert.rejects(task, error => {
    assert.ok(error instanceof BuildForbidden);
    assert.equal(JSON.stringify(error), "{}");
    assert.equal(error.message, "Operator required");
    return true;
  });
  await deny(suggest(randomUUID()));
  run(`${owner}; INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
  const alias = await save(header, "Private comment. Keep the notes.", "Please ADD  \n videos again.");
  const byName = await save(empty, "Improve Import video, please.");
  const bySearch = await save(search, "Improve Search saved sources.");
  const original = await readLibraryReviewNote(alias);
  const read = () => suggest(alias);
  const proposal = (name: string, purpose: string) => ({ id: "feature-" + randomUUID(), app: "estio" as const,
    primaryArea: "Studio" as const, pageId, pageRevision: 1, name, purpose });
  const add = proposal("Legacy upload", "Import a video from a URL");
  const find = proposal("Search saved sources", "Find saved sources by title");

  await t.test("only the original owner can supply an exact event reference", async () => {
    assert.equal(await suggest(randomUUID()), null);
    for (const invalid of [alias + "\n", "A" + alias.slice(1), { eventId: alias, comment: "Import video" },
      { eventId: alias, projectId, app: "estio" }, null, undefined]) await deny(suggest(invalid as string));
    await deny(Reflect.apply(suggest, null, [alias, { comment: "Import video", projectId }]));
    assert.equal(await suggest(await save(header, "Other", undefined, { ...capture, reviewerId: "other" })), null);
    assert.equal(await suggest(await save(header, "Substo", undefined, {
      ...capture, editionKey: "substo", origin: "https://substo.com",
    })), null);
    actor.userId = "second";
    try { assert.equal(await read(), null); } finally { actor.userId = "clerk"; }
    headers.set("host", "substo.com");
    try { await deny(read()); } finally { headers.set("host", "estio.co"); }
    actor.actor = {};
    try { await deny(read()); } finally { actor.actor = null; }
    assert.equal((await read())?.reason, "library-unavailable");
  });

  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  assert.equal((await read())?.reason, "no-feature");
  await confirm(request(), { action: "create-feature-from-page", ...add }, admin);
  await confirm(request(), { action: "confirm-feature", id: add.id, revision: 1, app: add.app, primaryArea: add.primaryArea,
    name: "Import video", aliases: ["Add source", "Add videos", "private-alias"], priorKeys: ["area:private-key"] }, admin);
  const item = { id: add.id, revision: 2, app: "estio", name: "Import video", purpose: add.purpose,
    link: "owner-described", placement: "consistent" };
  const expected = { status: "suggestion", reason: "linked-alias", partial: false, candidates: [{ ...item, match: "alias" }] };

  await t.test("approved alias and current name survive rename without returning or changing history", async () => {
    const before = await state();
    assert.deepEqual(await read(), expected);
    assert.deepEqual(await suggest(byName), { ...expected, reason: "linked-name", candidates: [{ ...item, match: "name" }] });
    assert.deepEqual(await readLibraryReviewNote(alias), original);
    assert.deepEqual(await state(), before);
  });

  await t.test("one page, familiar button words, prior name, placement, IDs and opposing controls never select a feature", async () => {
    for (const text of ["Add source", "Add your first source", "Legacy upload", "/studio/library", "Make this better",
      "Import videos", "Reimport video", "Add", "source", "area:private-key", add.id, pageId, "studio.library.add-source"]) {
      const result = await suggest(await save(header, text));
      assert.equal(result?.reason, "weak-text", text);
      assert.equal(result?.candidates[0].match, text === "Add source" ? "weak-alias" : "none");
    }
    for (const target of [page, region]) {
      assert.equal((await suggest(await save(target, "Import video")))?.reason, "page-or-region");
    }
    assert.equal((await suggest(await save(search, "Add videos")))?.reason, "placement-uncertain");
    const conflicting = await save(header, "Import video", "Search saved sources");
    assert.equal((await suggest(conflicting))?.reason, "competing-actions");
    assert.equal((await suggest(bySearch))?.status, "review");
    const old = await save(header, "Import video", undefined, { ...capture, release: { ...release, revision: "c".repeat(40) } });
    assert.equal((await suggest(old))?.reason, "changed-revision");
  });

  await t.test("the event and graph share one snapshot even when the note query waits", async () => {
    const pending = await blocked('LOCK TABLE "BuildReviewNote" IN ACCESS EXCLUSIVE MODE', read, async tx => {
      await tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1 WHERE id = ${add.id}`;
    });
    assert.deepEqual(pending, expected);
    assert.equal((await read())?.candidates[0].revision, 3);
    await db.$executeRaw`UPDATE "BuildNode" SET revision = 2 WHERE id = ${add.id}`;
  });

  await t.test("account, membership, origin and session changes veto results through graph and final lock waits", async () => {
    for (const [lock, change, restore] of [
      ['LOCK TABLE "BuildEdge" IN ACCESS EXCLUSIVE MODE', `UPDATE "User" SET "platformRole"='STANDARD'`,
        `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`],
      ['LOCK TABLE "BuildEdge" IN ACCESS EXCLUSIVE MODE', `DELETE FROM "BuildProjectMember" WHERE "userId"='private-admin';${owner}`, ""],
      ['SELECT 1 FROM "BuildProjectMember" FOR UPDATE', 'UPDATE "BuildProjectMember" SET "revokedAt"=now()',
        'UPDATE "BuildProjectMember" SET "revokedAt"=NULL'],
      ['SELECT 1 FROM "User" FOR UPDATE', `UPDATE "User" SET "clerkId"='changed' WHERE id='private-admin'`,
        `UPDATE "User" SET "clerkId"='clerk' WHERE id='private-admin'`],
      ['SELECT 1 FROM "BuildOrigin" FOR UPDATE', 'UPDATE "BuildOrigin" SET origin=origin', ""],
    ]) {
      try {
        await deny(blocked(lock, read, async tx => {
          for (const statement of change.split(";")) await tx.$executeRawUnsafe(statement);
        }));
        if (restore) await deny(read());
      } finally { if (restore) run(restore); }
    }
    await deny(blocked('LOCK TABLE "BuildEdge" IN ACCESS EXCLUSIVE MODE', read, async () => {
      actor.sessionId = "replacement";
    }));
    assert.deepEqual(await read(), expected);
  });

  const review = await readPageFeatures(request(), { action: "review-page-features", ...find }, admin);
  await confirm(request(), { action: "create-feature-from-page", ...find,
    distinctPurpose: { confirmation: "different-purpose", review } }, admin);
  delete process.env[setting];
  await t.test("real distinct-purpose links require a choice even with clear text and placement", async () => {
    const both = await save(empty, "Import video", "Search saved sources");
    const before = await state();
    for (const event of [alias, byName, bySearch, both]) {
      const result = await suggest(event);
      assert.equal(result?.status, "choose");
      assert.equal(result.reason, "multiple-features");
      assert.equal(result.partial, false);
      assert.deepEqual(result.candidates.map(c => c.id), [add.id, find.id].sort());
      const searchItem = result.candidates.find(c => c.id === find.id)!;
      assert.equal(searchItem.match, event === bySearch || event === both ? "name" : "none");
      assert.equal(searchItem.placement, event === bySearch ? "consistent" : "conflict");
      assert.equal(result.candidates.find(c => c.id === add.id)?.placement, event === bySearch ? "conflict" : "consistent");
      assert.doesNotMatch(JSON.stringify(result), /private|clerk|actorId|aliases|previousName|sourceRevision|Legacy|fingerprint|Add videos|projectId|reviewerId|buildId|comment|goal|eventId/i);
    }
    assert.deepEqual(await state(), before);
    assert.deepEqual(await readLibraryReviewNote(alias), original);
  });

  // Preserve migrated tables. Only disposable copies can contain hostile collisions.
  run(`ALTER TABLE "BuildNode" RENAME TO fixture_nodes; CREATE TABLE "BuildNode" AS TABLE fixture_nodes;
    ALTER TABLE "BuildEdge" RENAME TO fixture_edges; CREATE TABLE "BuildEdge" AS TABLE fixture_edges`);
  const reset = (fault: string) => run(`TRUNCATE "BuildNode", "BuildEdge";
    INSERT INTO "BuildNode" TABLE fixture_nodes; INSERT INTO "BuildEdge" TABLE fixture_edges; ${fault}`);
  const single = `DELETE FROM "BuildEdge" WHERE "toId" = '${find.id}';`;

  await t.test("the same alias on two purposes cannot resolve a tie or override a conflicting placement", async () => {
    reset(`UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,confirmations,0,aliases}','["Add videos"]')
      WHERE id='${find.id}'`);
    const result = await read();
    assert.equal(result?.status, "choose");
    assert.deepEqual(result.candidates.map(c => c.match), ["alias", "alias"]);
    assert.equal(result.candidates.find(c => c.id === find.id)?.placement, "unknown");
    run(`DELETE FROM "BuildEdge" WHERE "toId"='${add.id}'`);
    assert.equal((await read())?.reason, "placement-uncertain");
  });

  await t.test("matching event and subject IDs supply no text evidence", async () => {
    const event = await save(header, "Keep my notes");
    reset(`${single} UPDATE "BuildNode" SET id='${event}' WHERE id='${add.id}';
      UPDATE "BuildEdge" SET "toId"='${event}'`);
    assert.equal((await suggest(event))?.reason, "weak-text");
    run(`INSERT INTO "BuildNode" SELECT * FROM "BuildNode" WHERE id='${event}'`);
    assert.deepEqual((await suggest(event))?.candidates, []);
  });

  await t.test("foreign graph and event collisions cannot contribute or mask pilot identities", async () => {
    run(`ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only";
      INSERT INTO "BuildProject" (id,name) VALUES ('other-project','Synthetic');
      ALTER TABLE "BuildProject" ADD CONSTRAINT "BuildProject_pilot_only" CHECK (id='estio-pilot') NOT VALID;
      INSERT INTO "BuildProjectMember" VALUES ('other-project','private-admin','OWNER');
      INSERT INTO "BuildEdition" VALUES ('other-project','estio');
      INSERT INTO "BuildOrigin" VALUES ('other-project','estio','production','https://estio.co')`);
    const foreign = { ...capture, projectId: "other-project" };
    await save(search, "Foreign", undefined, foreign, alias);
    assert.equal(await suggest(await save(header, "Foreign", undefined, foreign)), null);
    reset(`${single} UPDATE "BuildNode" SET "projectId"='other-project', spec=spec || '{"name":"private-foreign"}';
      INSERT INTO "BuildNode" TABLE fixture_nodes; UPDATE "BuildEdge" SET "projectId"='other-project';
      INSERT INTO "BuildEdge" SELECT * FROM fixture_edges WHERE "toId" = '${add.id}'`);
    assert.deepEqual(await read(), expected);
    run(`DELETE FROM "BuildNode" WHERE id='${add.id}' AND "projectId"='estio-pilot'`);
    assert.deepEqual((await read())?.candidates, []);
  });

  await t.test("exclude opposite editions and unlinked aliases, retain confirmed shared subjects", async () => {
    reset(`UPDATE "BuildNode" SET spec=spec || '{"app":"substo","name":"private-substo"}' WHERE id='${find.id}'`);
    assert.deepEqual(await read(), expected);
    reset(`UPDATE "BuildNode" SET spec=spec || '{"app":"both"}' WHERE id='${find.id}';
      DELETE FROM "BuildEdge" WHERE "toId"='${add.id}'`);
    const result = await suggest(bySearch);
    assert.equal(result?.status, "suggestion");
    assert.equal(result.candidates[0].app, "both");
    assert.equal((await read())?.reason, "placement-uncertain");
    reset(`UPDATE "BuildNode" SET spec=spec || '{"app":"substo"}' WHERE id='${pageId}'`);
    assert.equal((await read())?.reason, "library-unavailable");
  });

  await t.test("stale, invalid and reversed links cannot promote the surviving alternative", async () => {
    for (const fault of [
      `UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"inferred"}'`,
      `UPDATE "BuildEdge" SET evidence=evidence || '{"coverage":"stale"}'`,
      `UPDATE "BuildEdge" SET evidence=evidence || '{"revision":"old"}'`,
      `UPDATE "BuildEdge" SET "fromId"="toId","toId"="fromId"`,
      `UPDATE "BuildEdge" SET id='replacement'`,
      `UPDATE "BuildNode" SET spec=spec - 'productIdentity'`,
      `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{productIdentity,primaryArea}','"CRM"')`,
      `UPDATE "BuildNode" SET revision=0`,
    ]) {
      reset(fault + (fault.includes("BuildEdge") ? ` WHERE "toId"='${find.id}'` : ` WHERE id='${find.id}'`));
      assert.deepEqual(await read(), { ...expected, status: "review", reason: "incomplete-links", partial: true }, fault);
    }
    reset(`UPDATE "BuildNode" SET revision=revision+1 WHERE id='${pageId}'`);
    assert.deepEqual((await read())?.candidates, []);
    reset(`UPDATE "BuildNode" SET spec=spec || '{"observed":"Removed from tracked inventory"}' WHERE id='${pageId}'`);
    assert.equal((await read())?.reason, "library-unavailable");
    reset(`INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id='${pageId}'`);
    assert.equal((await read())?.reason, "library-unavailable");
  });

  await t.test("a source revision link needs current verified checks", async () => {
    reset(`${single} UPDATE "BuildEdge" SET evidence=jsonb_build_object('source','Inspection','coverage','confirmed',
      'revision',(SELECT spec->>'sourceRevision' FROM "BuildNode" WHERE id='${pageId}'))`);
    assert.equal((await read())?.reason, "incomplete-links");
    run(`UPDATE "BuildNode" SET spec=spec || '{"checks":["private-check"],"freshness":"verified"}'
      || jsonb_build_object('evidenceRevision',spec->>'sourceRevision') WHERE id='${pageId}'`);
    assert.deepEqual(await read(), { ...expected, candidates: [{ ...expected.candidates[0], link: "verified" }] });
  });

  await t.test("excess rows and oversized choices discard all candidates", async () => {
    reset(`INSERT INTO "BuildEdge" SELECT e.* FROM fixture_edges e, generate_series(1,12) WHERE "toId"='${add.id}'`);
    const limit = { status: "review", reason: "limit", partial: true, candidates: [] };
    assert.deepEqual(await read(), limit);
    reset(`INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id='${add.id}';
      UPDATE "BuildNode" SET id='third' WHERE ctid = (SELECT ctid FROM "BuildNode" WHERE id='${add.id}' LIMIT 1);
      INSERT INTO "BuildEdge" SELECT * FROM fixture_edges WHERE "toId"='${add.id}';
      UPDATE "BuildEdge" SET id='third-link',"toId"='third' WHERE ctid = (SELECT ctid FROM "BuildEdge" WHERE "toId"='${add.id}' LIMIT 1);
      UPDATE "BuildNode" SET spec=spec || jsonb_build_object('purpose',repeat('例',4000)) WHERE id<>'${pageId}'`);
    assert.deepEqual(await read(), limit);
  });
});
