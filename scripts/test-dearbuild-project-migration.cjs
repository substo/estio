// Run with node scripts/test-dearbuild-project-migration.cjs. No URL or cluster arguments.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "..");
const pg = ["/opt/homebrew/opt/postgresql@17/bin", "/usr/lib/postgresql/17/bin"]
  .find(dir => fs.existsSync(path.join(dir, "initdb")));
const root = fs.mkdtempSync("/tmp/dearbuild-db-");
const env = {
  PATH: pg ? pg + ":" + process.env.PATH : process.env.PATH,
  LC_ALL: "C", HOME: root, TMPDIR: root, PGHOST: root, PGUSER: "fixture", PGPORT: "55489",
  CHECKPOINT_DISABLE: "1", PRISMA_GENERATE_SKIP_AUTOINSTALL: "1",
};
const options = { cwd: root, env, encoding: "utf8" };
const run = (binary, ...args) => execFileSync(binary, args, options).trim();
const migration = name => path.join(repo, "prisma/migrations", name, "migration.sql");
const change = migration("20261219311000_dearbuild_project_foundation");
const memory = migration("20261219313000_dearbuild_product_memory");
const notes = migration("20261219315000_dearbuild_review_note");
const associations = migration("20261219317000_dearbuild_review_note_association");
const inbox = migration("20261219318000_dearbuild_routing_inbox");
const launches = migration("20261220010000_dearbuild_review_launch");
const consent = migration("20261220020000_dearbuild_review_guidance_consent");
const guidanceGuard = migration("20261220030000_dearbuild_guidance_storage_guard");
const guidanceReview = migration("20261220040000_dearbuild_guidance_review");
const admission = migration("20261220050000_dearbuild_publication_admission");
const guidanceAdmission = migration("20261220060000_dearbuild_guidance_admission");
const guidanceShare = migration("20261220080000_dearbuild_guidance_share");
const guidanceEvidence = migration("20261220070000_dearbuild_guidance_evidence");
const publicationMap = migration("20261220090000_dearbuild_publication_map");
const reportedSelection = migration("20261220100000_dearbuild_reported_selection");
const routing = ["BuildRoutingInbox", "BuildRoutingAttempt", "BuildRoutingReceipt"];
const sql = (db, query) => run("psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", query);
// Prisma diff cannot see a skipped private schema or an enrollment-only migration.
const applied = new Map();
function apply(db, file) {
  run("psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", file);
  const name = path.basename(path.dirname(file));
  if (!name.includes("_dearbuild_")) return;
  if (!applied.has(db)) applied.set(db, new Set());
  applied.get(db).add(name);
}
const url = (db, role = "fixture") => `postgresql://${role}@localhost:${env.PGPORT}/${db}?host=${root}`;
const pilot = "estio-pilot";
const tables = ["BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"];

// Run the CLI from real private copies. Never resolve a generator or output through the checkout symlink.
function copyPackage(name) {
  const src = path.join(repo, "node_modules", name);
  const dst = path.join(root, "node_modules", name);
  if (fs.existsSync(dst)) return;
  fs.cpSync(src, dst, { recursive: true, dereference: true });
  for (const dep of Object.keys(JSON.parse(fs.readFileSync(path.join(src, "package.json"))).dependencies || {})) {
    if (!fs.existsSync(path.join(src, "node_modules", dep))) copyPackage(dep);
  }
}

function generate(name, schema) {
  const file = path.join(root, name + ".prisma");
  fs.writeFileSync(file, schema.replace('provider = "prisma-client-js"', `$&\n  output = "./${name}"`));
  const cli = "node_modules/prisma/build/index.js";
  run(process.execPath, cli, "validate", "--schema", file);
  run(process.execPath, cli, "generate", "--schema", file);
  return require(path.join(root, name)).PrismaClient;
}

function recreate(db, populated) {
  run("createdb", db);
  sql(db, `CREATE TABLE "User" (id text PRIMARY KEY, "platformRole" text);
    INSERT INTO "User" VALUES ('account', 'PLATFORM_ADMIN')`);
  apply(db, migration("20261103120000_build_workspace"));
  apply(db, migration("20261104120000_build_talk"));
  sql(db, `GRANT SELECT, INSERT, UPDATE, DELETE ON ${tables.map(name => '"' + name + '"').join(",")} TO legacy`);
  if (!populated) return;
  sql(db, `
    INSERT INTO "BuildControl" VALUES ('build', false, 9, '[{"id":"profile"}]',
      '{"memory":[{"text":"keep","pinned":true}],"daily":{"enabled":false}}', '2026-01-02 03:04:05.123');
    INSERT INTO "BuildNode" VALUES ('page', 2, '{"route":"/library"}', '2026-01-01'),
      ('feature', 7, '{"intent":"approved"}', '2026-01-02');
    INSERT INTO "BuildEdge" VALUES ('link', 'page', 'feature', 'contains', '{"source":"confirmed"}');
    INSERT INTO "BuildJob" VALUES ('job', 'work', 8, 'running', '{"nodeIds":["page"]}',
      '{"revision":2}', '{"number":4}', '{"talkId":"talk","story":{"area":"Library"}}',
      'synthetic-lease', '2030-01-01 01:02:03.456', 'worker', '2026-01-01', '2026-01-02'),
      ('past', 'external-t3:past', 3, 'done', '{}', NULL, NULL, '{"history":[1,2]}',
      NULL, NULL, NULL, '2026-01-02', '2026-01-03');
    INSERT INTO "BuildTalk" VALUES ('talk', 'Idea', 'archived', 'thread', 'base', '{"id":"profile"}',
      '[{"text":"first"},{"text":"last"}]', '{"steps":[1,2]}', 'old error', '2026-01-01', '2026-01-02');
  `);
}

function snapshot(db, names = tables, omitProject = true) {
  return names.map(name => JSON.parse(sql(db, `
    SELECT coalesce(jsonb_agg(row ORDER BY row), '[]')
    FROM (SELECT to_jsonb(t) ${omitProject ? "- 'projectId'" : ""} AS row FROM "${name}" t) rows`)));
}

function rejected(db, query, reason) {
  const result = spawnSync("psql", ["-Xq", "-v", "ON_ERROR_STOP=1", "-d", db], { ...options, input: query });
  assert.equal(result.status, 3, result.stderr);
  assert.ok(result.stderr.includes(reason), result.stderr);
}

function checkOwnership(db) {
  for (const name of tables) {
    assert.equal(sql(db, `SELECT count(*) FROM "${name}" t LEFT JOIN "BuildProject" p ON t."projectId" = p.id
      WHERE p.id IS DISTINCT FROM '${pilot}'`), "0", name);
  }
  assert.equal(sql(db, `SELECT count(*) FROM "BuildEdge" e
    LEFT JOIN "BuildNode" a ON (e."projectId", e."fromId") = (a."projectId", a.id)
    LEFT JOIN "BuildNode" b ON (e."projectId", e."toId") = (b."projectId", b.id)
    WHERE a.id IS NULL OR b.id IS NULL`), "0");
}

function checkConstraints(db) {
  // The added foreign keys must not break legacy ON UPDATE CASCADE, including after restore.
  assert.equal(sql(db, `BEGIN;
    UPDATE "BuildNode" SET id = id || '-renamed' WHERE id IN ('page','feature');
    SET CONSTRAINTS ALL IMMEDIATE;
    SELECT "fromId","toId" FROM "BuildEdge" WHERE id = 'link';
    ROLLBACK;`), "page-renamed|feature-renamed");
  const second = `INSERT INTO "BuildProject" (id, name) VALUES ('other','Other');`;
  rejected(db, second, "BuildProject_pilot_only");
  rejected(db, `INSERT INTO "BuildJob" (id,key,spec,"updatedAt","projectId")
    VALUES ('missing','missing','{}',now(),'other')`, "BuildJob_projectId_fkey");
  rejected(db, `INSERT INTO "BuildProjectMember" ("projectId","userId",role)
    VALUES ('${pilot}','account','OWNER'), ('${pilot}','account','REVIEWER')`, "BuildProjectMember_pkey");
  rejected(db, `INSERT INTO "BuildProjectMember" ("projectId","userId",role)
    VALUES ('${pilot}','missing','OWNER')`, "BuildProjectMember_userId_fkey");
  rejected(db, `INSERT INTO "BuildOrigin" VALUES ('${pilot}','unknown','test','https://test.example')`,
    "BuildOrigin_projectId_editionKey_fkey");
  rejected(db, `INSERT INTO "BuildOrigin" VALUES ('${pilot}','estio','test','https://test.example/path')`,
    "BuildOrigin_https_only");
  // Only this disposable transaction can see a second project. Disconnect rolls back each rejection.
  const isolated = `BEGIN;
    ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only";
    ${second}
    INSERT INTO "BuildNode" (id,spec,"updatedAt","projectId") VALUES ('foreign','{}',now(),'other');`;
  // Force deferred checks before rollback without committing the synthetic project.
  const crossProject = (write, reason) => rejected(db, isolated + write + " SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;", reason);
  for (const field of ["fromId", "toId"]) {
    crossProject(`UPDATE "BuildEdge" SET "${field}" = 'foreign' WHERE id = 'link';`,
      `BuildEdge_projectId_${field}_fkey`);
  }
  crossProject(`INSERT INTO "BuildEdge" (id,"fromId","toId",kind,evidence)
    VALUES ('bad','page','foreign','uses','{}');`, "BuildEdge_projectId_toId_fkey");
  crossProject(`UPDATE "BuildNode" SET "projectId" = 'other' WHERE id = 'page';`,
    "BuildEdge_projectId_fromId_fkey");
  crossProject(`INSERT INTO "BuildOrigin" VALUES ('other','estio','test','https://test.example');`,
    "BuildOrigin_projectId_editionKey_fkey");
  assert.equal(sql(db, 'SELECT id FROM "BuildProject"'), pilot);
  rejected(db, second, "BuildProject_pilot_only");
}

async function clients(db, Old, Current, populated, PreConsent) {
  const old = new Old({ datasourceUrl: url(db, "legacy") });
  const current = new Current({ datasourceUrl: url(db) });
  try {
    assert.equal(await current.buildProject.count(), 1);
    if (PreConsent) {
      const prior = new PreConsent({ datasourceUrl: url(db, "legacy") });
      try {
        assert.equal(await prior.buildNode.count(), populated ? 2 : 0);
        await assert.rejects(prior.$queryRawUnsafe("SELECT * FROM guidance_evidence.original"), /permission denied/);
        await assert.rejects(prior.$queryRawUnsafe("SELECT * FROM guidance_evidence.claim"), /permission denied/);
      } finally { await prior.$disconnect(); }
    }
    assert.equal(await current.buildReviewGuidanceConsent.count(), 0);
    for (const table of ["original", "issuance", "claim"]) {
      await assert.rejects(old.$queryRawUnsafe("SELECT * FROM guidance_evidence." + table), /permission denied/);
    }
    await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildReviewGuidanceConsent"'), /permission denied/);
    assert.equal(await current.buildReviewLaunch.count(), 0);
    await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildReviewLaunch"'), /permission denied/);
    assert.equal(await current.buildReviewTicket.count(), 0);
    assert.equal(await current.buildReviewNote.count(), 0);
    assert.equal(await current.buildReviewNoteAssociation.count(), 0);
    for (const table of routing) await assert.rejects(old.$queryRawUnsafe(`SELECT * FROM "${table}"`), /permission denied/);
    assert.deepEqual(snapshot(db, routing), [[], [], []]);
    await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildReviewNoteAssociation"'), /permission denied/);
    await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildReviewNote"'), /permission denied/);
    await assert.rejects(old.$queryRawUnsafe('SELECT * FROM "BuildReviewTicket"'), /permission denied/);
    const history = db === "populated" || db === "after_restore";
    assert.equal(await current.buildProjectMember.count(), history || db === "restored" ? 1 : 0);
    assert.equal(await current.buildChatPreference.count(), history ? 1 : 0);
    assert.equal(await current.buildChatRelay.count(), history ? 1 : 0);
    assert.equal(await current.buildChatTurn.count(), history ? 1 : 0);
    assert.equal(await current.buildRoutingDispatch.count(), 0);
    assert.equal(await current.buildReviewPlanLink.count(), 0);
    assert.equal(await current.buildAtlasObservation.count(), 0);
    assert.equal(await current.buildLibraryLinkRemoval.count(), 0);
    for (const name of ["BuildChatPreference", "BuildChatRelay", "BuildChatTurn", "BuildRoutingDispatch", "BuildRoutingAudit", "BuildReviewPinCorrection", "BuildReviewPlanLink", "BuildAtlasObservation", "BuildLibraryLinkRemoval"]) {
      await assert.rejects(old.$queryRawUnsafe(`SELECT * FROM "${name}"`), /permission denied/);
    }
    const projectId = pilot;
    const project = await current.buildProject.findUniqueOrThrow({ where: { id: projectId },
      include: { repositories: true, editions: { orderBy: { key: "asc" }, include: { origins: true } } } });
    assert.deepEqual(project.repositories.map(r => r.identity), ["github.com/substo/estio"]);
    assert.deepEqual(project.editions.map(e => [e.key, e.origins]), ["estio", "substo"].map((editionKey, i) =>
      [editionKey, [{ projectId, editionKey, environment: "production", origin: i ? "https://substo.com" : "https://estio.co" }]]));
    await old.buildControl.upsert({ where: { id: "build" }, create: {}, update: { revision: { increment: 1 } } });
    await old.buildNode.createMany({ data: [{ id: "a", spec: {} }, { id: "b", spec: {} }] });
    const edge = { fromId: "a", toId: "b", kind: "uses" };
    await old.buildEdge.upsert({ where: { fromId_toId_kind: edge }, create: { ...edge, evidence: {} }, update: {} });
    await old.buildJob.upsert({ where: { key: "new" }, create: { key: "new", spec: {} }, update: {} });
    await old.buildTalk.create({ data: { title: "new" } });
    assert.equal((await current.buildJob.findUniqueOrThrow({ where: { projectId_key: { projectId, key: "new" } } })).projectId, pilot);
    const saved = await current.buildEdge.findUniqueOrThrow({
      where: { projectId_fromId_toId_kind: { projectId, ...edge } }, include: { scopedFrom: true, scopedTo: true } });
    assert.equal(saved.scopedFrom.id, "a");
    assert.equal(saved.scopedTo.id, "b");
    // The regenerated client must also accept the current application's unscoped writes.
    await current.buildEdge.create({ data: { fromId: "b", toId: "a", kind: "uses", evidence: {} } });
    await current.buildJob.create({ data: { key: "regenerated", spec: {} } });
    if (populated) {
      assert.equal((await old.buildJob.findUniqueOrThrow({ where: { leaseToken: "synthetic-lease" } })).revision, 8);
      const stale = await old.buildJob.updateMany({ where: { id: "job", revision: 7 }, data: { state: "done" } });
      assert.equal(stale.count, 0);
      assert.equal((await old.buildJob.findUniqueOrThrow({ where: { key: "work" } })).state, "running");
    }
    checkOwnership(db);
  } finally {
    await Promise.all([old.$disconnect(), current.$disconnect()]);
  }
}

// Exercise the immediate predecessor separately from the pre-project client.
// The optional third client is prepared only by the guarded archive recipe.
async function previousSchema(db, all, Previous) {
  const member = { projectId: pilot, userId: "account" };
  sql(db, `CREATE ROLE previous LOGIN;
    GRANT SELECT, UPDATE ON "BuildProjectMember" TO previous;
    GRANT SELECT, INSERT, DELETE ON "BuildReviewTicket" TO previous;
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','account','REVIEWER');
    INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('a',64),'session',now()-interval '1 hour');
    INSERT INTO "BuildMemoryEvent" ("projectId","subjectId",app,position,"eventId","recordId",revision,
      "expectedRevision",actor,"actorId",at,source,"sourceId",action,reason,kind,text,"evidenceSourceId","sourceRevision")
      VALUES ('estio-pilot','feature','estio',1,'saved','record',1,0,'owner','account',now(),'feedback',
        'original','record','keep','feedback','  original  ','source','v1')`);
  const before = snapshot(db, all, false);
  rejected(db, fs.readFileSync(notes, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, `SELECT to_regclass('"BuildReviewNote"') IS NULL
    AND to_regprocedure('public.build_review_prose(text)') IS NULL
    AND to_regprocedure('public.build_check_review_note()') IS NULL
    AND to_regprocedure('public.build_reject_review_note_mutation()') IS NULL`), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, notes);
  assert.deepEqual(snapshot(db, all, false), before);
  assert.equal(sql(db, 'SELECT count(*) FROM "BuildReviewNote"'), "0");
  if (Previous) {
    const previous = new Previous({ datasourceUrl: url(db, "previous") });
    try {
      assert.equal("buildReviewNote" in previous, false);
      assert.equal(await previous.buildReviewTicket.count(), 1);
      const where = { projectId_userId: member };
      const original = await previous.buildProjectMember.findUniqueOrThrow({ where });
      const revoked = await previous.buildProjectMember.update({ where, data: { revokedAt: new Date() } });
      assert.notEqual(revoked.reviewVersion, original.reviewVersion);
      await assert.rejects(previous.$queryRawUnsafe('SELECT * FROM "BuildReviewNote"'), /permission denied/);
      assert.equal((await previous.buildReviewTicket.deleteMany()).count, 1);
      console.log("Previous Review client retained ticket and revocation operations without note access");
    } finally { await previous.$disconnect(); }
  }
  sql(db, 'TRUNCATE "BuildReviewTicket"; DELETE FROM "BuildProjectMember"');
}

// The previous application can drain tickets after rollback. Never backfill
// a document for a session created by that application.
async function documentMigration(db, all, Current, Prior) {
  const change = migration("20261219316000_dearbuild_review_document");
  const session = { projectId: pilot, verifier: "1".repeat(64), kind: "session" };
  sql(db, `INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('1',64),'session',now())`);
  const before = snapshot(db, all, false);
  rejected(db, fs.readFileSync(change, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, change);
  assert.deepEqual(snapshot(db, all, false), all.map((name, i) => name === "BuildReviewTicket"
    ? before[i].map(row => ({ ...row, openingDigest: null })) : before[i]));
  rejected(db, `INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('2',64),'grant',now(),repeat('3',64))`,
    "BuildReviewTicket_opening_check");
  rejected(db, `INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('2',64),'session',now(),'broken')`,
    "BuildReviewTicket_opening_check");
  const current = new Current({ datasourceUrl: url(db) });
  const prior = Prior && new Prior({ datasourceUrl: url(db) });
  try {
    assert.equal((await current.buildReviewTicket.findFirstOrThrow()).openingDigest, null);
    await current.buildReviewTicket.create({ data: { ...session, verifier: "2".repeat(64), openingDigest: "3".repeat(64) } });
    if (prior) {
      const rows = await prior.buildReviewTicket.findMany();
      assert.equal(rows.length, 2);
      assert.ok(rows.every(row => !("openingDigest" in row)));
      assert.equal((await prior.buildReviewTicket.deleteMany()).count, 2);
      await prior.buildReviewTicket.create({ data: session });
      assert.equal((await current.buildReviewTicket.findFirstOrThrow()).openingDigest, null);
      console.log("Pre-document Review client drained sessions and created an unbound ticket");
    }
  } finally { await current.$disconnect(); await prior?.$disconnect(); }
  sql(db, 'TRUNCATE "BuildReviewTicket"');
}

const sampleOriginal = `INSERT INTO "BuildReviewNote" ("projectId","eventId","reviewerId","editionKey",origin,environment,
      "releaseRevision","buildId","sourceFingerprint","captureBinding","requestFingerprint",
      comment,goal,"routeTemplate","viewportClass",kind)
    VALUES ('estio-pilot','abcdef01-2345-4678-9abc-000000000001','account','estio','https://estio.co','production',
      repeat('a',40),'fixture',repeat('b',64),repeat('c',64),repeat('d',64),
      '  original  ','Keep this','/studio/library','wide','page')`;
const sampleFiling = `INSERT INTO "BuildReviewNoteAssociation" ("projectId","eventId",revision,"expectedRevision","changeId",
      "authorId","editionKey",disposition,"evidenceDigest","inventoryHead","pageId","pageRevision","pageSourceRevision")
    VALUES ('estio-pilot','abcdef01-2345-4678-9abc-000000000001',1,0,'abcdef01-2345-4678-9abc-000000000003',
      'account','estio','undecided','library-v1:'||repeat('1',64),repeat('a',40),'file-'||repeat('b',24),
      1,repeat('a',40)||':'||repeat('c',64))`;

// Start from an actual saved observation. Preserve every column across a
// failed migration and a successful retry, then use the rollback application.
async function associationMigration(db, all, Prior) {
  sql(db, `CREATE ROLE pre_association LOGIN;
    GRANT SELECT, INSERT ON "BuildReviewNote" TO pre_association;
    INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','account','OWNER');
    ${sampleOriginal}`);
  const before = snapshot(db, all, false);
  rejected(db, fs.readFileSync(associations, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, `SELECT to_regclass('"BuildReviewNoteAssociation"') IS NULL
    AND to_regprocedure('public.build_check_review_association()') IS NULL`), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, associations);
  assert.deepEqual(snapshot(db, all, false), before);
  assert.equal(sql(db, 'SELECT count(*) FROM "BuildReviewNoteAssociation"'), "0");
  if (!Prior) return;
  const prior = new Prior({ datasourceUrl: url(db, "pre_association") });
  try {
    assert.equal("buildReviewNoteAssociation" in prior, false);
    const { recordedAt, ...original } = await prior.buildReviewNote.findFirstOrThrow();
    assert.equal(original.comment, "  original  ");
    const eventId = "abcdef01-2345-4678-9abc-000000000002";
    await prior.buildReviewNote.create({ data: { ...original, eventId } });
    assert.equal(await prior.buildReviewNote.count(), 2);
    await assert.rejects(prior.$queryRawUnsafe('SELECT * FROM "BuildReviewNoteAssociation"'), /permission denied/);
    console.log("Pre-association client read and saved observations without association access");
  } finally { await prior.$disconnect(); }
}

async function routingMigration(db, all, Prior) {
  sql(db, `CREATE ROLE pre_inbox LOGIN;
    GRANT SELECT, INSERT ON "BuildReviewNote", "BuildReviewNoteAssociation" TO pre_inbox;
    ${sampleFiling}`);
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(inbox, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  for (const name of routing) assert.equal(sql(db, `SELECT to_regclass('"${name}"') IS NULL`), "t");
  assert.equal(sql(db, "SELECT to_regprocedure('public.build_check_routing_insert()') IS NULL"), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, inbox);
  rejected(db, source, "already exists");
  assert.deepEqual(snapshot(db, all, false), before);
  assert.deepEqual(snapshot(db, routing), [[], [], []]);
  if (!Prior) return;
  const prior = new Prior({ datasourceUrl: url(db, "pre_inbox") });
  try {
    assert.equal("buildRoutingInbox" in prior, false);
    const { recordedAt, ...choice } = await prior.buildReviewNoteAssociation.findFirstOrThrow();
    const note = await prior.buildReviewNote.findUniqueOrThrow({
      where: { projectId_eventId: { projectId: pilot, eventId: choice.eventId } },
    });
    assert.equal(note.comment, "  original  ");
    await prior.buildReviewNoteAssociation.create({ data: { ...choice, expectedRevision: 1, revision: 2,
      changeId: "abcdef01-2345-4678-9abc-000000000004" } });
    assert.equal(await prior.buildReviewNoteAssociation.count(), 2);
    for (const table of routing) await assert.rejects(prior.$queryRawUnsafe(`SELECT * FROM "${table}"`), /permission denied/);
    console.log("Pre-inbox client read the original and appended an owner choice without routing access");
  } finally { await prior.$disconnect(); }
}

async function preLaunchClient(db, Prior) {
  if (!Prior) return;
  const prior = new Prior({ datasourceUrl: url(db, "pre_launch") });
  try {
    assert.equal("buildReviewLaunch" in prior, false);
    await assert.rejects(prior.$queryRawUnsafe('SELECT * FROM "BuildReviewLaunch"'), /permission denied/);
    const data = { projectId: pilot, verifier: "c".repeat(64), kind: "session" };
    await prior.buildReviewTicket.create({ data });
    assert.equal((await prior.buildReviewTicket.deleteMany({ where: data })).count, 1);
    console.log("Pre-launch client retained ticket operations without reservation access", db);
  } finally { await prior.$disconnect(); }
}

// Keep the pre-existing note and filing from the earlier rehearsal. Even
// matching owner IDs in an old journal never imply permission to link rows.
function consentMigration(db, all) {
  apply(db, launches);
  sql(db, `INSERT INTO "BuildMemoryEvent" ("projectId","subjectId",app,position,"eventId","recordId",revision,
    "expectedRevision",actor,"actorId",at,source,"sourceId",action,reason,kind,text,"evidenceSourceId","sourceRevision",
    "evidenceRecordId","evidenceRevision") VALUES
    ('estio-pilot','feature','estio',1,'e1','r1',1,0,'owner','account',now(),'feedback','s1','record','why',
     'feedback','original','s1','v1',NULL,NULL),
    ('estio-pilot','feature','estio',2,'e2','r2',1,0,'owner','account',now(),'conversation','s2','draft','why',
     'decision','proposal',NULL,NULL,'r1',1)`);
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(consent, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, `SELECT to_regclass('"BuildReviewGuidanceConsent"') IS NULL
    AND to_regprocedure('public.build_check_guidance_consent()') IS NULL
    AND to_regprocedure('public.build_guidance_hash(json)') IS NULL`), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, consent);
  rejected(db, source, "already exists");
  assert.deepEqual(snapshot(db, all, false), before);
  assert.equal(sql(db, 'SELECT count(*) FROM "BuildReviewGuidanceConsent"'), "0");
}

function checkGuidanceGuard(db) {
  assert.equal(sql(db, `SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE (t.tgrelid, t.tgname) IN (
      ('"BuildMemoryEvent"'::regclass, 'build_guard_guidance_memory'),
      ('"BuildReviewGuidanceConsent"'::regclass, 'build_guard_guidance_link'))
    AND t.tgenabled = 'O' AND p.prosecdef AND p.provolatile = 'v'
    AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp', 'row_security=off']
    AND NOT has_function_privilege('legacy', p.oid, 'EXECUTE')`), "2");
}

function installGuidanceGuard(db, all) {
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(guidanceGuard, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, `SELECT to_regprocedure('public.build_guard_guidance_memory()') IS NULL
    AND to_regprocedure('public.build_guard_guidance_link()') IS NULL`), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, guidanceGuard);
  rejected(db, source, "already exists");
  checkGuidanceGuard(db);
  assert.deepEqual(snapshot(db, all, false), before);
}

function checkGuidanceReview(db) {
  checkGuidanceGuard(db);
  assert.equal(sql(db, `SELECT count(*) FROM pg_class WHERE oid IN (
      '"BuildGuidancePermit"'::regclass, '"BuildReviewGuidanceReview"'::regclass)
    AND relrowsecurity AND NOT has_table_privilege('legacy', oid, 'INSERT')`), "2");
  assert.equal(sql(db, `SELECT prosecdef AND provolatile = 'v'
    AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp', 'row_security=off']
    AND NOT has_function_privilege('legacy',oid,'EXECUTE')
    FROM pg_proc WHERE oid='public.build_review_guidance(jsonb)'::regprocedure`), "t");
}

function installGuidanceReview(db, all) {
  const before = snapshot(db, all, false);
  const guard = "SELECT pg_get_functiondef('public.build_guard_guidance_memory()'::regprocedure)";
  const original = sql(db, guard);
  const source = fs.readFileSync(guidanceReview, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, guard), original);
  assert.equal(sql(db, `SELECT to_regclass('"BuildGuidancePermit"') IS NULL
    AND to_regclass('"BuildReviewGuidanceReview"') IS NULL
    AND to_regprocedure('public.build_review_guidance(jsonb)') IS NULL`), "t");
  apply(db, guidanceReview);
  rejected(db, source, "already exists");
  checkGuidanceReview(db);
  assert.deepEqual(snapshot(db, all, false), before);
  assert.deepEqual(snapshot(db, ["BuildGuidancePermit", "BuildReviewGuidanceReview"], false), [[], []]);
}

function checkClosedAdmission(db) {
  assert.equal(sql(db, `SELECT count(*) = 1 AND bool_and(generation IS NULL AND challenge IS NULL AND serving IS NULL)
    AND NOT has_schema_privilege('legacy','review_admission','USAGE')
    AND NOT has_table_privilege('legacy','review_admission.gate','INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_function_privilege('legacy','review_admission.sample(boolean)','EXECUTE')
    FROM review_admission.gate`), "t");
}

function checkGuidanceAdmission(db, operation = "review_admission.sample_guidance()") {
  assert.equal(sql(db, `SELECT prosecdef AND provolatile = 'v'
    AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp', 'row_security=off']
    AND NOT EXISTS (SELECT FROM aclexplode(proacl) WHERE grantee <> proowner)
    AND NOT has_function_privilege('legacy',oid,'EXECUTE')
    FROM pg_proc WHERE oid='${operation}'::regprocedure`), "t");
}

function checkCandidate(db) {
  checkClosedAdmission(db);
  checkGuidanceAdmission(db, "review_admission.claim_ingress(text,text,bigint)");
  assert.equal(sql(db, `SELECT relrowsecurity AND NOT EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee <> relowner)
    AND NOT has_table_privilege('legacy',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    FROM pg_class WHERE oid='review_admission.ingress'::regclass`), "t");
  assert.equal(sql(db, 'SELECT count(*) FROM review_admission.ingress'), "0");
  rejected(db, `INSERT INTO "BuildRoutingDispatch" VALUES ('estio-pilot',gen_random_uuid(),
    repeat('1',64),repeat('2',64),repeat('3',64),now()+interval '10 seconds')`, "requires a fresh attempt");
  if (db === "populated" || db === "after_restore") {
    assert.equal(sql(db, 'SELECT workflow IS NULL AND status = \'answered\' FROM "BuildChatTurn"'), "t");
    assert.equal(sql(db, 'SELECT cardinality(routes) FROM "BuildChatRelay"'), "0");
    for (const key of ["push", "secret"]) {
      rejected(db, `UPDATE "BuildChatPreference" SET settings = '{"${key}":true}'`, "violates check constraint");
    }
  }
}

function installOwnerWorkflow(db, all) {
  // The small User fixture only needs these fields from the host account model.
  sql(db, `ALTER TABLE "User" ADD COLUMN "authRealm" text, ADD COLUMN "clerkId" text;
    UPDATE "User" SET "authRealm" = 'estio', "clerkId" = '${db === "empty" ? " " : "fixture"}';
    INSERT INTO "User" VALUES ('other','PLATFORM_ADMIN','${db === "repeat" ? "estio" : "substo"}','other')`);
  const enroll = migration("20261220110000_dearbuild_lookup_owner");
  apply(db, enroll);
  const eligible = db === "populated" || db === "restored";
  assert.equal(sql(db, 'SELECT "userId",role FROM "BuildProjectMember"'), eligible ? "account|OWNER" : "");
  if (db === "restored") sql(db, 'UPDATE "BuildProjectMember" SET "revokedAt" = now()');
  const enrolled = snapshot(db, all, false);
  apply(db, enroll);
  apply(db, migration("20261220120000_dearbuild_owner_chat"));
  assert.deepEqual(snapshot(db, all, false), enrolled);
  all.push("BuildChatRelay", "BuildChatTurn");
  if (db === "populated") {
    sql(db, `INSERT INTO "BuildChatRelay" VALUES ('estio-pilot','fixture','{}',now());
      INSERT INTO "BuildChatTurn" (id,"projectId","userId","ownerVersion","accountVersion","threadId",ordinal,app,
        model,policy,question,evidence,status,"t3Thread","t3Run",answer)
      SELECT gen_random_uuid(),"projectId","userId","reviewVersion",'fixture',gen_random_uuid(),1,'estio',
        'model','fixture','question','evidence','answered','thread','run','answer' FROM "BuildProjectMember"`);
  }
  apply(db, migration("20261220130000_dearbuild_chat_tasks"));
  for (const [name, table] of [
    ["20261221140000_dearbuild_task_preferences", "BuildChatPreference"],
    ["20261221150000_dearbuild_review_ingress", "review_admission.ingress"],
    ["20261221160000_dearbuild_routing_dispatch", "BuildRoutingDispatch"],
  ]) {
    const file = migration(name);
    const relation = table.includes(".") ? table : `"${table}"`;
    const before = snapshot(db, all, false);
    if (db === "populated") {
      rejected(db, fs.readFileSync(file, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('${relation}') IS NULL`), "t");
      assert.deepEqual(snapshot(db, all, false), before);
    }
    apply(db, file);
    assert.deepEqual(snapshot(db, all, false), before);
    if (!table.includes(".")) all.push(table);
    if (db === "populated" && table === "BuildChatPreference") {
      sql(db, `INSERT INTO "BuildChatPreference" ("projectId","userId","ownerVersion",settings)
        SELECT "projectId","userId","reviewVersion",'{"mode":"review"}' FROM "BuildProjectMember"`);
    }
  }
  const input = migration("20261221170000_dearbuild_chat_input");
  if (db === "populated") {
    const before = snapshot(db, all, false);
    rejected(db, fs.readFileSync(input,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.deepEqual(snapshot(db, all, false),before);
  }
  apply(db,input);
  assert.equal(sql(db, 'SELECT count(*) FROM "BuildChatTurn" WHERE "askInput" IS NOT NULL'),"0");
  if(db === "populated") rejected(db, `UPDATE "BuildChatTurn" SET "askInput"='{}'`, "violates check constraint");
  const audit = migration("20261222100000_dearbuild_routing_audit");
  const prior = snapshot(db, all, false);
  if (db === "populated") {
    rejected(db, fs.readFileSync(audit,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.equal(sql(db, "SELECT to_regclass('\"BuildRoutingAudit\"') IS NULL"), "t");
  }
  apply(db,audit);
  assert.deepEqual(snapshot(db, all, false),prior);
  all.push("BuildRoutingAudit");
  assert.equal(sql(db,'SELECT count(*) FROM "BuildRoutingAudit"'),"0");
  const pinMigration = migration("20261222110000_dearbuild_pin_correction");
  const beforePins = snapshot(db, all, false);
  if (db === "populated") {
    rejected(db, fs.readFileSync(pinMigration,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.equal(sql(db, "SELECT to_regclass('\"BuildReviewPinCorrection\"') IS NULL"), "t");
  }
  apply(db,pinMigration);
  assert.deepEqual(snapshot(db, all, false),beforePins);
  all.push("BuildReviewPinCorrection");
  const access = migration("20261222120000_dearbuild_task_access");
  if (db === "populated") {
    const before = snapshot(db, all, false);
    rejected(db, fs.readFileSync(access,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.deepEqual(snapshot(db, all, false), before);
  }
  apply(db, access);
  for (const table of ["BuildChatRelay","BuildChatTurn"]) {
    assert.equal(sql(db, `SELECT count(*) FROM "${table}" WHERE "taskAccess" IS NOT NULL`), "0");
    if (db === "populated")
      rejected(db, `UPDATE "${table}" SET "taskAccess"='full-access'`, "violates check constraint");
  }
  assert.equal(sql(db,'SELECT count(*) FROM "BuildReviewPinCorrection"'),"0");
  const coexist = migration("20261222130000_dearbuild_guidance_ingress");
  const reader = "SELECT oid, proowner, proacl FROM pg_proc WHERE oid='review_admission.sample_guidance()'::regprocedure";
  const gate = sql(db, "SELECT xmin, * FROM review_admission.gate");
  const identity = sql(db, reader);
  const source = sql(db, "SELECT pg_get_functiondef('review_admission.sample_guidance()'::regprocedure)");
  if (db === "populated") {
    rejected(db, fs.readFileSync(coexist,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.equal(sql(db, "SELECT pg_get_functiondef('review_admission.sample_guidance()'::regprocedure)"), source);
  }
  apply(db, coexist);
  const planLink = migration("20261223010000_dearbuild_review_plan_link");
  const beforeLinks = snapshot(db, all, false);
  if (db === "populated") {
    rejected(db, fs.readFileSync(planLink, "utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
    assert.equal(sql(db, "SELECT to_regclass('\"BuildReviewPlanLink\"') IS NULL"), "t");
  }
  apply(db, planLink);
  assert.deepEqual(snapshot(db, all, false), beforeLinks);
  all.push("BuildReviewPlanLink");
  assert.equal(sql(db,'SELECT count(*) FROM "BuildReviewPlanLink"'),"0");
  for (const [name,table] of [
    ["20261223020000_dearbuild_atlas_observation","BuildAtlasObservation"],
    ["20261223030000_dearbuild_library_link_removal","BuildLibraryLinkRemoval"],
  ]) {
    const file=migration(name);
    const prior=snapshot(db,all,false);
    if (db==="populated") {
      rejected(db, fs.readFileSync(file,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('"${table}"') IS NULL`),"t");
    }
    apply(db,file);
    assert.deepEqual(snapshot(db,all,false),prior);
    all.push(table);
    assert.equal(sql(db,`SELECT count(*) FROM "${table}"`),"0");
  }
  const settlement=migration("20261223040000_dearbuild_thread_settlement");
  if (db==="populated") {
    const before=snapshot(db,all,false);
    rejected(db,fs.readFileSync(settlement,"utf8").replace(/^COMMIT;$/m,"SELECT 1/0; COMMIT;"),"division by zero");
    assert.deepEqual(snapshot(db,all,false),before);
  }
  apply(db,settlement);
  assert.equal(sql(db,'SELECT count(*) FROM "BuildChatTurn" WHERE "t3Settlement" IS NOT NULL'),"0");
  assert.equal(sql(db, reader), identity);
  assert.equal(sql(db, "SELECT xmin, * FROM review_admission.gate"), gate);
  checkGuidanceAdmission(db);
  checkIngressReader(db);
  checkCandidate(db);
}

function checkIngressReader(db) {
  const source = sql(db, "SELECT pg_get_functiondef('review_admission.sample_guidance()'::regprocedure)");
  assert.ok(source.includes("WHEN 'review_admission.claim_ingress(text,text,bigint)'::regprocedure THEN 'estio_review_app'"));
}

function installAdmission(db, all) {
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(admission, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, "SELECT to_regnamespace('review_admission') IS NULL"), "t");
  apply(db, admission);
  rejected(db, source, "already exists");
  const previous = `SELECT oid, pg_get_functiondef(oid), proacl FROM pg_proc
    WHERE pronamespace = 'review_admission'::regnamespace AND proname <> 'sample_guidance' ORDER BY oid`;
  const functions = sql(db, previous);
  const gate = sql(db, "SELECT xmin, * FROM review_admission.gate");
  const addition = fs.readFileSync(guidanceAdmission, "utf8");
  rejected(db, addition.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, "SELECT to_regprocedure('review_admission.sample_guidance()') IS NULL"), "t");
  apply(db, guidanceAdmission);
  rejected(db, addition, "already exists");
  assert.equal(sql(db, previous), functions);
  assert.equal(sql(db, "SELECT xmin, * FROM review_admission.gate"), gate);
  checkGuidanceAdmission(db);
  checkClosedAdmission(db);
  assert.deepEqual(snapshot(db, all, false), before);
}

function checkEvidence(db) {
  assert.equal(sql(db, `SELECT count(*) FROM pg_class t WHERE relnamespace = 'guidance_evidence'::regnamespace
    AND relname IN ('original','issuance','claim') AND relrowsecurity
    AND NOT EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee <> relowner)
    AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = t.oid)
    AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid = t.oid AND tgname = 'immutable' AND tgenabled = 'O')
    AND NOT has_schema_privilege('legacy','guidance_evidence','USAGE')`), "3");
  assert.equal(sql(db, `SELECT NOT EXISTS (SELECT FROM guidance_evidence.original)
    AND NOT EXISTS (SELECT FROM guidance_evidence.issuance) AND NOT EXISTS (SELECT FROM guidance_evidence.claim)`), "t");
}

function installEvidence(db, all) {
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(guidanceEvidence, "utf8");
  sql(db, "ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO legacy");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, "SELECT to_regnamespace('guidance_evidence') IS NULL"), "t");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, guidanceEvidence);
  sql(db, "ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM legacy");
  rejected(db, source, "already exists");
  checkEvidence(db);
  const gate = sql(db, "SELECT xmin, * FROM review_admission.gate");
  const share = fs.readFileSync(guidanceShare, "utf8");
  sql(db, "ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO legacy");
  rejected(db, share.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, "SELECT to_regprocedure('guidance_evidence.sample_share()') IS NULL"), "t");
  apply(db, guidanceShare);
  sql(db, "ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM legacy");
  rejected(db, share, "already exists");
  checkGuidanceAdmission(db, "guidance_evidence.sample_share()");
  assert.equal(sql(db, "SELECT xmin, * FROM review_admission.gate"), gate);
  assert.deepEqual(snapshot(db, all, false), before);
}

function checkPublicationMap(db) {
  assert.equal(sql(db, `SELECT relrowsecurity AND NOT EXISTS (SELECT FROM publication_history.observation)
    AND NOT EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee <> relowner)
    AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = t.oid)
    AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid = t.oid AND tgname = 'immutable' AND tgenabled = 'O')
    AND NOT has_schema_privilege('legacy','publication_history','USAGE')
    FROM pg_class t WHERE t.oid = 'publication_history.observation'::regclass`), "t");
}

function installPublicationMap(db, all) {
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(publicationMap, "utf8");
  sql(db, "ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO legacy");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.equal(sql(db, "SELECT to_regnamespace('publication_history') IS NULL"), "t");
  apply(db, publicationMap);
  sql(db, "ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM legacy");
  rejected(db, source, "already exists");
  checkPublicationMap(db);
  assert.deepEqual(snapshot(db, all, false), before);
}

// This database already has a note, filing and Product history. Compare all
// existing values and exercise an actual older writer after the migration.
async function installReportedSelection(db, all, Prior) {
  const before = snapshot(db, all, false);
  const source = fs.readFileSync(reportedSelection, "utf8");
  rejected(db, source.replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
  assert.deepEqual(snapshot(db, all, false), before);
  apply(db, reportedSelection);
  rejected(db, source, "already exists");
  const notes = before[all.indexOf("BuildReviewNote")];
  assert.ok(notes.length);
  for (const note of notes) note.selectionSource = null;
  assert.deepEqual(snapshot(db, all, false), before);
  if (!Prior) return;
  const prior = new Prior({ datasourceUrl: url(db, "pre_association") });
  try {
    const { recordedAt, ...original } = await prior.buildReviewNote.findFirstOrThrow();
    assert.equal("selectionSource" in original, false);
    const eventId = "abcdef01-2345-4678-9abc-000000000005";
    await prior.buildReviewNote.create({ data: { ...original, eventId } });
    assert.equal(sql(db, 'SELECT count("selectionSource") FROM "BuildReviewNote"'), "0");
    console.log("Prior writer saved an unlabelled original after the selection migration");
  } finally { await prior.$disconnect(); }
}

function recoveryDrill() {
  // Start with a completed chat, a stale gate, open work, and two private histories.
  run("createdb", "-T", "populated", "archived");
  sql("archived", `
    CREATE ROLE estio_owner NOLOGIN;
    ${sampleOriginal};
    INSERT INTO "BuildNode" (id,revision,spec,"updatedAt") VALUES
      ('file-'||repeat('b',24),1,jsonb_build_object('kind','page','route','/studio/library','app','estio',
        'sourceRevision',repeat('a',40)||':'||repeat('c',64)),now()),
      ('import',1,'{"kind":"feature","app":"estio","coverage":"confirmed","naming":"owner",
        "productIdentity":{"primaryArea":"Studio","confirmations":[{"actorId":"account"}]}}',now());
    INSERT INTO "BuildEdge" (id,"fromId","toId",kind,evidence) VALUES
      ('contains-import','file-'||repeat('b',24),'import','contains',
        '{"coverage":"confirmed","source":"owner","revision":"fixture"}');
    INSERT INTO "BuildReviewNoteAssociation" ("projectId","eventId",revision,"expectedRevision","changeId",
      "authorId","editionKey",disposition,"evidenceDigest","inventoryHead","pageId","pageRevision","pageSourceRevision",
      "featureId","featureRevision","edgeId","edgeSource","edgeRevision")
      SELECT "projectId","eventId",1,0,gen_random_uuid()::text,"reviewerId","editionKey",'request',
        'library-v1:'||repeat('1',64),repeat('a',40),'file-'||repeat('b',24),1,repeat('a',40)||':'||repeat('c',64),
        'import',1,'contains-import','owner','fixture' FROM "BuildReviewNote";
    INSERT INTO "BuildReviewPinCorrection" ("projectId","eventId",revision,"changeId",target)
      SELECT "projectId","eventId",1,gen_random_uuid(),'studio.library.search' FROM "BuildReviewNote";
    INSERT INTO "BuildRoutingAudit" ("projectId","eventId",revision,"changeId","classificationRevision",
      comparison,sequence,"attemptFiling",delivery,"reportedAdvice","serverAdvice","previewedAt",assessment)
      SELECT "projectId","eventId",1,gen_random_uuid(),revision,'matched',0,0,'no-evidence',
        'plan','plan',now(),'right' FROM "BuildReviewNoteAssociation";
    CREATE TABLE public._prisma_migrations (migration_name text, finished_at timestamp DEFAULT now(), rolled_back_at timestamp);
    INSERT INTO public._prisma_migrations(migration_name) VALUES ${[...applied.get("populated")].map(name => "('" + name + "')").join(",")};
    UPDATE review_admission.gate SET generation=gen_random_uuid(), serving='{}';
    INSERT INTO review_admission.ingress VALUES (gen_random_uuid(),now()+interval '60 seconds');
    INSERT INTO publication_history.observation VALUES ('estio-pilot',gen_random_uuid(),'fixture','{"version":1}',repeat('2',64));
    INSERT INTO guidance_evidence.issuance VALUES (gen_random_uuid(),now(),'fixture',repeat('3',64),repeat('4',64));
    INSERT INTO guidance_evidence.claim SELECT event,repeat('5',64) FROM guidance_evidence.issuance;
    INSERT INTO "BuildReviewLaunch" VALUES ('estio-pilot',repeat('a',64),repeat('b',64),'reserved');
    INSERT INTO "BuildReviewTicket" VALUES ('estio-pilot',repeat('c',64),'grant');
    INSERT INTO "BuildChatTurn" (id,"projectId","userId","ownerVersion","accountVersion","threadId",ordinal,app,
      model,policy,question,evidence,status,claim)
    SELECT gen_random_uuid(),"projectId","userId","reviewVersion",'fixture',gen_random_uuid(),1,'estio',
      'model','fixture','question','evidence',state,CASE WHEN state='sending' THEN gen_random_uuid() END
      FROM "BuildProjectMember" CROSS JOIN (VALUES ('queued'),('sending')) AS s(state);
    UPDATE "BuildChatTurn" SET "askInput"='{"waiting":true,"pendingReply":["temporary"]}' WHERE status='sending';
    UPDATE "BuildChatTurn" SET "productId"='import',revision=1,"t3Settlement"='{"state":"auto"}',
      workflow='{"waiting":true,"pendingReply":["temporary"],"stage":"plan","options":{"mode":"review","push":false}}'
      WHERE status='queued';
    INSERT INTO "BuildReviewPlanLink" ("turnId","projectId","eventId","classificationRevision")
      SELECT t.id,a."projectId",a."eventId",a.revision FROM "BuildChatTurn" t
      JOIN "BuildReviewNoteAssociation" a ON a."projectId"=t."projectId" AND a."authorId"=t."userId"
      WHERE t.status='queued'`);
  sql("archived", `
    INSERT INTO "BuildAtlasObservation" ("projectId","sourceId","batchDigest","ownerId",observation)
    VALUES ('estio-pilot','fixture',repeat('a',64),'owner','{"sourceId":"fixture","repositoryId":"estio-repository"}');
    INSERT INTO "BuildLibraryLinkRemoval" ("projectId","featureId",generation,"pageId","edgeId",evidence,"ownerId")
    VALUES ('estio-pilot','pilot-20261220-studio-source-import',1,'file-1dc3c1c3a8fde3ad8e7516e7',
      'library-link-pilot-20261220-studio-source-import',jsonb_build_object('coverage','confirmed',
      'source','Owner described feature','revision','file-1dc3c1c3a8fde3ad8e7516e7:1:'||repeat('a',40)||':'||repeat('b',64)),'owner')`);
  run("pg_dump", "-Fc", "-f", "database.dump", "archived");
  const toc = run("pg_restore", "--list", "database.dump") + "\n";
  const list = path.join(root, "database.toc");
  const invoke = 'set -eu; source "$1"; restore_dearbuild "$PWD" recovery estio_owner';
  const args = ["-c", invoke, "test", path.join(repo, "scripts/postgres/dearbuild-restore.sh")];
  const expectFailure = message => {
    const result = spawnSync("bash", args, options);
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(message), result.stderr);
  };
  run("createdb", "-O", "estio_owner", "recovery");
  run("pg_restore", "-e", "--no-owner", "--no-acl", "--role=estio_owner",
    "--schema=public", "--schema=studio", "-d", "recovery", "database.dump");
  fs.writeFileSync(list, toc.replace(" TABLE DATA public BuildRoutingAudit ", " missing "));
  expectFailure("Missing DearBuild archive data for public.BuildRoutingAudit");
  fs.writeFileSync(list, toc.replace(" TABLE DATA public BuildReviewPinCorrection ", " missing "));
  expectFailure("Missing DearBuild archive data for public.BuildReviewPinCorrection");
  fs.writeFileSync(list, toc.replace(" TABLE DATA public BuildReviewPlanLink ", " missing "));
  expectFailure("Missing DearBuild archive data for public.BuildReviewPlanLink");
  for (const table of ["BuildAtlasObservation","BuildLibraryLinkRemoval"]) {
    fs.writeFileSync(list, toc.replace(" TABLE DATA public "+table+" ", " missing "));
    expectFailure("Missing DearBuild archive data for public."+table);
  }
  fs.writeFileSync(list, toc.replace(" TABLE DATA guidance_evidence claim ", " missing "));
  expectFailure("Missing DearBuild archive data");
  fs.writeFileSync(list, toc);
  fs.renameSync(path.join(root, "database.dump"), path.join(root, "complete.dump"));
  run("pg_dump", "-Fc", "--exclude-table-data=publication_history.observation", "-f", "database.dump", "archived");
  expectFailure("Missing DearBuild archive data");
  fs.renameSync(path.join(root, "complete.dump"), path.join(root, "database.dump"));
  expectFailure("isolated destination");
  sql("recovery", "REVOKE CONNECT ON DATABASE recovery FROM PUBLIC");
  run("bash", ...args);
  checkClosedAdmission("recovery");
  checkGuidanceReview("recovery");
  checkGuidanceAdmission("recovery");
  checkIngressReader("recovery");
  checkGuidanceAdmission("recovery", "guidance_evidence.sample_share()");
  checkGuidanceAdmission("recovery", "review_admission.claim_ingress(text,text,bigint)");
  for (const from of ["publication_history.observation t", "guidance_evidence.issuance t", "guidance_evidence.claim t",
    '"BuildReviewPinCorrection" t', '"BuildRoutingAudit" t', '"BuildReviewNote" t', '"BuildReviewNoteAssociation" t',
    '"BuildReviewPlanLink" t', '"BuildAtlasObservation" t', '"BuildLibraryLinkRemoval" t',
    '"BuildChatPreference" t', `"BuildChatTurn" t WHERE status='answered'`]) {
    const read = `SELECT to_jsonb(t) FROM ${from}`;
    assert.ok(sql("archived", read));
    assert.equal(sql("recovery", read), sql("archived", read));
  }
  for (const table of ["review_admission.ingress", '"BuildChatRelay"', '"BuildReviewLaunch"', '"BuildReviewTicket"']) {
    assert.equal(sql("recovery", "SELECT count(*) FROM " + table), "0");
  }
  assert.equal(sql("recovery", `SELECT count(*) FROM "BuildChatTurn" WHERE status='uncertain' AND claim IS NULL`), "2");
  assert.equal(sql("recovery", `SELECT count(*) FROM "BuildChatTurn" WHERE "askInput" IS NOT NULL OR workflow ? 'pendingReply'`),"0");
  assert.equal(sql("recovery", `SELECT count(*) FROM "BuildChatTurn" t
    JOIN "BuildReviewPlanLink" l ON t.id=l."turnId"
    WHERE t.status='uncertain' AND t.workflow='{"stage":"plan","options":{"mode":"review","push":false}}'`),"1");
  assert.equal(sql("recovery", `SELECT count(*) FROM "BuildChatTurn" WHERE "t3Settlement"='{"state":"review"}'`),"1");
  expectFailure("already exists");
  console.log("Private restore retained history, closed grants and suppressed replay");
}

async function main() {
  assert.match(run("pg_ctl", "--version"), / 17\./);
  run("initdb", "-D", "data", "-U", env.PGUSER, "--no-locale", "-E", "UTF8", "-A", "trust");
  run("pg_ctl", "-D", "data", "-l", "postgres.log", "-o", `-k ${root} -h '' -p ${env.PGPORT}`, "-w", "start");
  assert.equal(sql("postgres", "SHOW listen_addresses"), "");
  console.log(sql("postgres", "SHOW server_version"), "private socket only");
  sql("postgres", "CREATE ROLE legacy LOGIN");
  env.DATABASE_URL = env.DIRECT_URL = url("postgres");
  const schema = fs.readFileSync(path.join(repo, "prisma/schema.prisma"), "utf8");
  let Old, Current, Previous, PreDocument, PreAssociation, PreInbox, PreLaunch, PreConsent, cli = "node_modules/prisma/build/index.js";
  if (process.argv.includes("--prepared-clients")) {
    // combined-checks.md already generated both clients in a private archive.
    const legacy = path.join(repo, "legacy-client");
    assert.equal(process.env.DEARBUILD_TEST_LEGACY_CLIENT, legacy);
    for (const file of [legacy, path.join(repo, cli), path.join(repo, "node_modules/@prisma/client"),
      path.join(repo, "node_modules/.prisma/client")]) assert.equal(fs.realpathSync(file), file);
    Old = require(legacy).PrismaClient;
    if (process.env.DEARBUILD_TEST_PREVIOUS_CLIENT) {
      const previous = path.join(repo, "previous-client");
      assert.equal(process.env.DEARBUILD_TEST_PREVIOUS_CLIENT, previous);
      assert.equal(fs.realpathSync(previous), previous);
      Previous = require(previous).PrismaClient;
    }
    if (process.env.DEARBUILD_TEST_PRE_DOCUMENT_CLIENT) {
      const prior = path.join(repo, "pre-document-client");
      assert.equal(process.env.DEARBUILD_TEST_PRE_DOCUMENT_CLIENT, prior);
      assert.equal(fs.realpathSync(prior), prior);
      PreDocument = require(prior).PrismaClient;
    }
    if (process.env.DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT) {
      const prior = path.join(repo, "pre-association-client");
      assert.equal(process.env.DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT, prior);
      assert.equal(fs.realpathSync(prior), prior);
      PreAssociation = require(prior).PrismaClient;
    }
    if (process.env.DEARBUILD_TEST_PRE_INBOX_CLIENT) {
      const prior = path.join(repo, "pre-inbox-client");
      assert.equal(process.env.DEARBUILD_TEST_PRE_INBOX_CLIENT, prior);
      assert.equal(fs.realpathSync(prior), prior);
      PreInbox = require(prior).PrismaClient;
    }
    if (process.env.DEARBUILD_TEST_PRE_LAUNCH_CLIENT) {
      const prior = path.join(repo, "pre-launch-client");
      assert.equal(process.env.DEARBUILD_TEST_PRE_LAUNCH_CLIENT, prior);
      assert.equal(fs.realpathSync(prior), prior);
      PreLaunch = require(prior).PrismaClient;
    }
    if (process.env.DEARBUILD_TEST_PRE_CONSENT_CLIENT) {
      const prior = path.join(repo, "pre-consent-client");
      assert.equal(process.env.DEARBUILD_TEST_PRE_CONSENT_CLIENT, prior);
      assert.equal(fs.realpathSync(prior), prior);
      PreConsent = require(prior).PrismaClient;
    }
    Current = require("@prisma/client").PrismaClient;
    cli = path.join(repo, cli);
  } else {
    copyPackage("prisma");
    copyPackage("@prisma/client");
    const baseline = run("git", "-C", repo, "show", "3b7c7ee7fc82eb4fe9981f46b9e0e580f4e19221:prisma/schema.prisma");
    Old = generate("old", baseline);
    Current = generate("current", schema);
    console.log("Validated and generated both Prisma clients in scratch");
  }
  let original;
  for (const db of ["empty", "populated", "repeat", "restored"]) {
    const populated = db !== "empty";
    if (db === "restored") {
      run("createdb", db);
      run("pg_restore", "-e", "-d", db, "before.dump");
    } else recreate(db, populated);
    const before = snapshot(db);
    const counts = before.map(rows => rows.length);
    assert.deepEqual(counts, populated ? [1, 2, 1, 2, 1] : [0, 0, 0, 0, 0]);
    if (db === "populated") {
      original = before;
      run("pg_dump", "-Fc", "-f", "before.dump", db);
      rejected(db, fs.readFileSync(change, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('"BuildProject"') IS NULL AND NOT EXISTS
        (SELECT FROM information_schema.columns WHERE column_name = 'projectId')`), "t");
      assert.deepEqual(snapshot(db), before);
    } else if (populated) assert.deepEqual(before, original, db);
    apply(db, change);
    assert.deepEqual(snapshot(db), before);
    checkOwnership(db);
    if (populated) checkConstraints(db);
    apply(db, migration("20261219312000_dearbuild_worker_admission"));
    const all = [...tables, "BuildProject", "BuildProjectMember", "BuildRepository", "BuildEdition", "BuildOrigin", "User"];
    const prior = snapshot(db, all, false);
    if (db === "populated") {
      rejected(db, fs.readFileSync(memory, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('"BuildMemoryEvent"') IS NULL
        AND to_regprocedure('public.build_check_memory_append()') IS NULL`), "t");
      assert.deepEqual(snapshot(db, all, false), prior);
    }
    apply(db, memory);
    const review = migration("20261219314000_dearbuild_review_grant");
    if (db === "populated") {
      rejected(db, fs.readFileSync(review, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('"BuildReviewTicket"') IS NULL
        AND to_regprocedure('public.build_rotate_review_version()') IS NULL
        AND NOT EXISTS (SELECT FROM information_schema.columns WHERE column_name = 'reviewVersion')`), "t");
      assert.deepEqual(snapshot(db, all, false), prior);
    }
    if (db === "repeat") {
      sql(db, `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','account','REVIEWER','2026-01-01','2026-01-02')`);
    }
    const membership = sql(db, `SELECT to_jsonb(m) FROM "BuildProjectMember" m`);
    apply(db, review);
    assert.equal(sql(db, `SELECT to_jsonb(m) - 'reviewVersion' FROM "BuildProjectMember" m`), membership);
    if (db === "repeat") {
      assert.equal(sql(db, 'SELECT count("reviewVersion") FROM "BuildProjectMember"'), "1");
      sql(db, 'DELETE FROM "BuildProjectMember"');
    }
    assert.equal(sql(db, 'SELECT count(*) FROM "BuildReviewTicket"'), "0");
    assert.deepEqual(snapshot(db, all, false), prior);
    assert.equal(sql(db, 'SELECT count(*) FROM "BuildMemoryEvent"'), "0");
    all.push("BuildMemoryEvent", "BuildReviewTicket");
    if (db === "populated") {
      run("createdb", "-T", db, "previous_schema");
      await previousSchema("previous_schema", all, Previous);
    }
    apply(db, notes);
    all.push("BuildReviewNote");
    if (db === "populated") await documentMigration(db, all, Current, PreDocument);
    else apply(db, migration("20261219316000_dearbuild_review_document"));
    if (db === "populated") {
      run("createdb", "-T", db, "pre_association");
      await associationMigration("pre_association", all, PreAssociation);
    }
    const beforeAssociations = snapshot(db, all, false);
    apply(db, associations);
    assert.deepEqual(snapshot(db, all, false), beforeAssociations);
    all.push("BuildReviewNoteAssociation");
    if (db === "populated") await routingMigration("pre_association", all, PreInbox);
    const beforeRouting = snapshot(db, all, false);
    apply(db, inbox);
    assert.deepEqual(snapshot(db, all, false), beforeRouting);
    all.push(...routing);
    const beforeLaunch = snapshot(db, all, false);
    if (db === "populated") {
      sql(db, 'CREATE ROLE pre_launch LOGIN; GRANT SELECT, INSERT, DELETE ON "BuildReviewTicket" TO pre_launch');
      rejected(db, fs.readFileSync(launches, "utf8").replace(/^COMMIT;$/m, "SELECT 1/0; COMMIT;"), "division by zero");
      assert.equal(sql(db, `SELECT to_regclass('"BuildReviewLaunch"') IS NULL`), "t");
      assert.deepEqual(snapshot(db, all, false), beforeLaunch);
    }
    apply(db, launches);
    assert.deepEqual(snapshot(db, all, false), beforeLaunch);
    all.push("BuildReviewLaunch");
    if (db === "populated") consentMigration("pre_association", all);
    const beforeConsent = snapshot(db, all, false);
    apply(db, consent);
    assert.deepEqual(snapshot(db, all, false), beforeConsent);
    all.push("BuildReviewGuidanceConsent");
    installGuidanceGuard(db, all);
    installGuidanceReview(db, all);
    if (db === "populated") {
      installGuidanceGuard("pre_association", all);
      installGuidanceReview("pre_association", all);
    }
    all.push("BuildGuidancePermit", "BuildReviewGuidanceReview");
    installAdmission(db, all);
    installEvidence(db, all);
    installPublicationMap(db, all);
    apply(db, reportedSelection);
    if (db === "populated") await installReportedSelection("pre_association", all, PreAssociation);
    installOwnerWorkflow(db, all);
    const expected = fs.readdirSync(path.join(repo, "prisma/migrations"))
      .filter(name => /^\d+_dearbuild_/.test(name)).sort();
    assert.deepEqual([...applied.get(db)], expected, db + " must apply every DearBuild migration in order");
    if (db === "populated") {
      await preLaunchClient(db, PreLaunch);
      rejected(db, `INSERT INTO "BuildReviewLaunch" VALUES ('estio-pilot',repeat('c',64),repeat('d',64),'pending')`,
        "violates check constraint");
      // Check Prisma's view of the actual migrated slice, including the two original edge FKs.
      const buildModels = schema.match(/^(?:model|enum) Build\w+ \{[^]*?^\}/gm);
      fs.writeFileSync(path.join(root, "fixture.prisma"), `${schema.slice(0, schema.indexOf("model Location {"))}
        model User {
          id String @id
          platformRole String?
          authRealm String?
          clerkId String?
          buildMemberships BuildProjectMember[]
          buildReviewNotes BuildReviewNote[]
          buildGuidanceConsents BuildReviewGuidanceConsent[]
        }
        ${buildModels.join("\n")}`);
      run(process.execPath, cli, "migrate", "diff",
        "--from-url", url(db), "--to-schema-datamodel", "fixture.prisma", "--exit-code");
      recoveryDrill();
      run("pg_dump", "-Fc", "-f", "after.dump", db);
      run("createdb", "after_restore");
      run("pg_restore", "-e", "-d", "after_restore", "after.dump");
      assert.deepEqual(snapshot("after_restore", all, false), snapshot(db, all, false));
      checkGuidanceReview("after_restore");
      checkCandidate("after_restore");
      checkGuidanceAdmission("after_restore");
      checkEvidence("after_restore");
      checkPublicationMap("after_restore");
      checkGuidanceAdmission("after_restore", "guidance_evidence.sample_share()");
      run("createdb", "filtered");
      run("pg_restore", "-e", "--no-acl", "--schema=public", "--schema=studio", "-d", "filtered", "after.dump");
      assert.equal(sql("filtered", "SELECT to_regnamespace('review_admission') IS NULL"), "t");
      assert.equal(sql("filtered", "SELECT to_regnamespace('guidance_evidence') IS NULL"), "t");
      assert.deepEqual(snapshot("filtered", all, false), snapshot(db, all, false));
      assert.equal(sql("filtered", "SELECT to_regnamespace('publication_history') IS NULL"), "t");
      sql("filtered", "CREATE SCHEMA publication_history");
      run("pg_restore", "-e", "--no-acl", "--schema=publication_history", "-d", "filtered", "after.dump");
      checkPublicationMap("filtered");
      sql("filtered", "CREATE SCHEMA guidance_evidence");
      run("pg_restore", "-e", "--no-acl", "--schema=guidance_evidence", "-d", "filtered", "after.dump");
      checkEvidence("filtered");
      // A filtered restore omits admission and --no-acl restores PUBLIC execute.
      rejected("filtered", "SELECT guidance_evidence.sample_share()", "does not exist");
      sql("filtered", "REVOKE ALL ON FUNCTION guidance_evidence.sample_share() FROM PUBLIC");
      checkGuidanceAdmission("filtered", "guidance_evidence.sample_share()");
      checkOwnership("after_restore");
      checkConstraints("after_restore");
      await preLaunchClient("after_restore", PreLaunch);
      await clients("after_restore", Old, Current, true, PreConsent);
    }
    await clients(db, Old, Current, populated, PreConsent);
    console.log(db, counts, "unchanged, project constraints and client checks passed");
  }
}

main().finally(() => {
  if (fs.existsSync(path.join(root, "data/postmaster.pid"))) run("pg_ctl", "-D", "data", "-m", "fast", "-w", "stop");
  fs.rmSync(root, { recursive: true, force: true });
});
