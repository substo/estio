import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { getAdminProject, projectForDatabaseOperator } from "./project-access";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build";
const headers = { host: "estio.co", origin: "https://estio.co" };
const head = "b".repeat(40);
const item = { title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/video.ts"], acceptance: ["Checked"] };
const spec = jobSpec.parse({ ...item, nodeIds: [], baseRevision: head, endpoint: "review", taskType: "implementation",
  profileId: "fake", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"], tools: spec.tools,
  dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);

type Tx = Prisma.TransactionClient;
type Block = (tx: Tx) => Promise<unknown>;
const buildLock: Block = tx => tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
const talkLock = (id: string): Block => tx => tx.$queryRaw`SELECT id FROM "BuildTalk" WHERE id = ${id} FOR UPDATE`;

test("interactive authority through commit on private PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture);
  const { GET, POST } = await import("../../app/api/build/route");
  const { confirmProductIdentity, lookupProductIdentity } = await import("./product-identity-store");
  const { operator } = await import("./store");
  const { talkOwner } = await import("./talk");
  const projectId = admin.project.projectId;
  const post = (body: object) => POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
  const get = () => GET(new Request(url, { headers }));
  const success = async (input: object) => {
    const response = await post(input);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const denied = async (response: Response) => {
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "Forbidden" });
  };
  const orderBy = { id: "asc" as const };
  const state = () => Promise.all([db.buildControl.findMany(), db.buildNode.findMany({ orderBy }),
    db.buildEdge.findMany({ orderBy }), db.buildJob.findMany({ orderBy }), db.buildTalk.findMany({ orderBy })]);

  // Observe the actual lock wait before changing the account. Bound the writer's
  // wait so taking User before a blocked Build row fails this test promptly.
  async function blocked(lock: Block, run: () => Promise<Response>, during: (tx: Tx) => Promise<void>) {
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      await lock(tx);
      pending = run();
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) return during(tx);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("HTTP handler did not block on the expected lock");
    });
    return pending;
  }
  async function revoke(lock: Block, run: () => Promise<Response>, change: "demote" | "rebind" | "realm" = "demote") {
    const before = await state();
    try {
      const response = await blocked(lock, run, async tx => {
        if (change === "demote") await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'owner'`;
        if (change === "realm") await tx.$executeRaw`UPDATE "User" SET "authRealm" = 'substo' WHERE id = 'owner'`;
        if (change === "rebind") {
          await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'changed' WHERE id = 'owner'`;
          await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
        }
      });
      await denied(response);
      if (change === "demote") await denied(await run());
      assert.deepEqual(await state(), before);
    } finally {
      sql("-c", `DELETE FROM "User" WHERE id = 'replacement';
        UPDATE "User" SET "authRealm" = 'estio', "clerkId" = 'clerk', "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'owner'`);
    }
  }

  await t.test("the gate rejects impersonation, other origins and unissued or read-only command actors", async () => {
    session.actor = {};
    await denied(await get());
    await denied(await post({ action: "pause", paused: false }));
    session.actor = null;
    await denied(await POST(new Request(url, { method: "POST", headers: { ...headers, origin: "https://substo.com" }, body: "bad" })));
    assert.ok(Object.isFrozen(admin));
    assert.equal(await getAdminProject(new Request(url, { headers })), null);
    for (const bad of [admin.internalUserId, projectForDatabaseOperator(), { ...admin }, await getAdminProject()]) {
      await assert.rejects(operator(bad as typeof admin, { action: "pause", paused: false }), /Operator required/);
      await assert.rejects(talkOwner(bad as typeof admin, { action: "talk", text: "hello" }), /Operator required/);
    }
    await revoke(buildLock, () => post({ action: "pause", paused: false }));
    assert.deepEqual(await state(), [[], [], [], [], []]);
    assert.equal(await db.buildProjectMember.count(), 0);
  });

  await t.test("P1.1 blocked edge cannot add a verified link after demotion", async () => {
    const feature = nodeSpec.parse({ kind: "feature", name: "Add source", app: "both", product: "studio", purpose: "Add video",
      intent: "Keep notes", journey: "Paste URL", observed: "Ready", sourceRefs: ["lib/video.ts"], sourceRevision: "r1",
      freshness: "unknown", checks: [], coverage: "inferred" });
    const page = { ...feature, kind: "page", name: "Library", route: "/studio/library", sourceRefs: ["app/(main)/studio/library/page.tsx"],
      freshness: "verified", checks: ["Preserve notes"], evidenceRevision: "r1" };
    await success({ action: "node", id: "add", revision: 0, spec: feature });
    await success({ action: "node", id: "file-library", revision: 0, spec: page });
    await confirmProductIdentity(new Request(url, { method: "POST", headers }), { action: "confirm-feature", id: "add",
      name: feature.name, primaryArea: "Studio", app: "both", revision: 1, aliases: ["Import video"], priorKeys: [] });
    const lookup = () => lookupProductIdentity({ app: "estio", name: "Import video" });
    const before = await lookup();
    assert.equal(before.reason, "confirmed-alias");
    assert.deepEqual(before.links, []);
    const edge = { action: "edge", edge: { fromId: "file-library", toId: "add", kind: "contains",
      evidence: { source: "Owner inspection", coverage: "confirmed", revision: "r1" } } };
    await revoke(buildLock, () => post(edge));
    assert.deepEqual(await lookup(), before);
    await success(edge);
    assert.deepEqual(await lookup(), { ...before, links: [{ id: "file-library", kind: "page", relation: "contains", state: "verified" }] });
    await revoke(buildLock, () => post({ action: "design-system", id: "form" }), "realm");
    await success({ action: "design-system", id: "form" });
  });

  await t.test("a blocked draft cannot replace the page or leave generated features and edges", async () => {
    const id = "file-library";
    const original = await db.buildNode.findUniqueOrThrow({ where: { id } });
    const draft = { purpose: "Browse", journey: "Open", at: "today", from: "review",
      features: [{ name: "Sort", purpose: "Find a video", journey: "Sort by date" }] };
    const node = { action: "node", id, revision: original.revision, spec: { ...nodeSpec.parse(original.spec), draft } };
    await revoke(buildLock, () => post(node));
    const { revision } = await success(node);
    const input = { action: "draft", id, revision, decision: "confirm" };
    await revoke(tx => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${id} FOR UPDATE`, () => post(input));
    assert.deepEqual(await success(input), { confirmed: id, features: 1 });
  });

  await db.buildControl.update({ where: { id: "build" }, data: { profiles, worker: { head }, paused: true } });
  await t.test("independent new Talk, replies, history, archive and reopen recheck after row waits", async () => {
    const create = { action: "talk", text: "Plan", profileId: "fake" };
    await revoke(tx => tx.$queryRaw`SELECT id FROM "BuildControl" WHERE id = 'build' FOR UPDATE`, () => post(create));
    // Also block the INSERT itself on the migrated project guard.
    await revoke(tx => tx.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE`, () => post(create));
    const { id } = await success(create);
    for (const input of [{ action: "talk", talkId: id, text: "More" }, { action: "talk-history", id },
      { action: "talk-archive", id }, { action: "talk-reopen", id }]) {
      await revoke(talkLock(id), () => post(input), input.action === "talk" ? "rebind" : "demote");
      // No independent edit needs the global lock.
      await db.$transaction(async tx => { await buildLock(tx); await success(input); });
    }
  });

  await t.test("late approval denial rolls back the plan marker, queue and task after Clerk reassignment", async () => {
    const id = "linked", runId = "run", key = planKey(id, runId, 0);
    await db.buildTalk.create({ data: { projectId, id, title: "Linked", plan: { runId, items: [item], started: [], at: "today" } } });
    const job = await db.buildJob.create({ data: { projectId, key, spec, checkpoint: { talkId: id, t3: { threadId: "fixture" } } } });
    const approve = { action: "approve", id: job.id, revision: 1 };
    await revoke(tx => tx.$queryRaw`SELECT id FROM "BuildJob" WHERE id = ${job.id} FOR UPDATE`, () => post(approve), "rebind");
    await success(approve);
    const saved = await db.buildJob.findUniqueOrThrow({ where: { key } });
    assert.equal((saved.approval as { actor: string }).actor, admin.internalUserId);
    assert.equal((await db.buildControl.findUniqueOrThrow({ where: { id: "build" } })).paused, false);
    const mirror = { action: "talk-job", id: job.id };
    await revoke(buildLock, () => post(mirror));
    assert.equal((await success(mirror)).state, "execution");
  });

  await t.test("Start rolls back proposals and resumption on lost access and late failure", async () => {
    const id = "start", runId = "saved";
    await success({ action: "pause", paused: true });
    await db.buildTalk.create({ data: { projectId, id, title: "Start", plan: { runId, items: [item, item], started: [], at: "today" } } });
    const start = { action: "talk-start", id, runId };
    await revoke(talkLock(id), () => post(start));
    const before = await state();
    sql("-c", `CREATE FUNCTION reject_start() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture failure'; END $$;
      CREATE TRIGGER reject_start BEFORE UPDATE ON "BuildJob" FOR EACH ROW
        WHEN (NEW.state = 'approved' AND NEW.key LIKE '%-1') EXECUTE FUNCTION reject_start()`);
    assert.equal((await post(start)).status, 500);
    assert.deepEqual(await state(), before);
    sql("-c", 'DROP TRIGGER reject_start ON "BuildJob"');
    await success(start);
    assert.equal(await db.buildJob.count({ where: { state: "approved", key: { startsWith: "talk-start-" } } }), 2);
  });

  await t.test("the account stays locked through commit without blocking unrelated accounts", async () => {
    // A deferred trigger pauses COMMIT after the last application query.
    sql("-c", `INSERT INTO "User" VALUES ('other','estio','STANDARD','unrelated');
      CREATE FUNCTION hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(741903212); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER hold_commit AFTER UPDATE ON "BuildControl"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_commit()`);
    const response = await blocked(tx => tx.$executeRaw`SELECT pg_advisory_xact_lock(741903212)`,
      () => post({ action: "pause", paused: true }), async tx => {
        const unlocked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "User" ORDER BY id FOR NO KEY UPDATE SKIP LOCKED`;
        assert.deepEqual(unlocked, [{ id: "other" }]);
      });
    assert.equal(response.status, 200);
    sql("-c", 'DROP TRIGGER hold_commit ON "BuildControl"');
  });

  await t.test("workspace GET archives all eligible conversations atomically or returns 403", async () => {
    await db.buildJob.updateMany({ where: { state: "approved" }, data: { state: "done" } });
    await revoke(talkLock("start"), get);
    assert.equal((await get()).status, 200);
    assert.equal(await db.buildTalk.count({ where: { state: "archived", id: { in: ["linked", "start"] } } }), 2);
  });
});
