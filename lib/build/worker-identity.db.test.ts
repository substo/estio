import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { inventoryEvidence, inventoryRepository } from "./inventory-evidence";
import { scanSources } from "./scanner";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("HTTP worker identity stays with one registered pilot and one role", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  const worker = await import("../../app/api/build/worker/route");
  const external = await import("../../app/api/build/external/route");
  const projectId = "estio-pilot", workerId = "mac:pilot", other = "other", marker = "foreign-private";
  const secret = randomBytes(32).toString("hex"), reporter = randomBytes(32).toString("hex");
  const token = randomUUID(), threadId = randomUUID(), id = "shared";
  const scan = scanSources("b".repeat(40), ["app/page.tsx"], () => "export default 1");
  const evidence = inventoryEvidence(projectId, scan);
  Object.assign(process.env, {
    BUILD_WORKER_HTTP_SECRET: secret, BUILD_WORKER_ID: workerId, BUILD_EXTERNAL_SECRET: reporter,
    BUILD_INVENTORY_EVIDENCE: evidence,
  });
  const post = async (endpoint: "worker" | "external", credential: string, input: object, status = 403) => {
    const route = endpoint === "worker" ? worker : external;
    const result = await route.POST(new Request("https://estio.co/api/build/" + endpoint, {
      method: "POST", headers: { host: "estio.co", authorization: "Bearer " + credential }, body: JSON.stringify(input),
    }));
    assert.equal(result.status, status);
    assert.equal(result.headers.get("cache-control"), "no-store");
    const text = await result.text();
    for (const value of [secret, reporter, marker, token, evidence]) assert.ok(!text.includes(value));
    const data = JSON.parse(text);
    if (status === 403) assert.deepEqual(data, { error: "Forbidden" });
    return data;
  };
  const state = async (projectId?: string) => {
    const query = { where: { projectId }, orderBy: [{ projectId: "asc" as const }, { id: "asc" as const }] };
    return [await db.buildControl.findMany(query), await db.buildJob.findMany(query), await db.buildTalk.findMany(query),
      await db.buildNode.findMany(query), await db.buildEdge.findMany(query)];
  };
  const poll = { action: "poll", workerId };
  const reconcile = { action: "reconcile", scan };
  await t.test("repository, project and worker are required even before the first heartbeat", async () => {
    const before = await state();
    delete process.env.BUILD_WORKER_ID;
    await post("worker", secret, poll);
    await post("worker", secret, reconcile);
    process.env.BUILD_WORKER_ID = workerId;
    for (const patch of [{ id: other }, { identity: "github.com/other/estio" }]) {
      await db.buildRepository.updateMany({ data: patch });
      await post("worker", secret, poll);
      await post("worker", secret, { action: "talk-poll", workerId });
      await db.buildRepository.updateMany({ data: inventoryRepository });
    }
    await db.buildRepository.deleteMany();
    await post("worker", secret, poll);
    await db.buildRepository.create({ data: { projectId, ...inventoryRepository } });
    await post("worker", reporter, reconcile);
    await post("worker", secret, { ...reconcile, workerId }, 400);
    assert.deepEqual(await state(), before);
  });

  // Use copies only. The original schema still enforces pilot-only and global IDs.
  sql("-c", "CREATE SCHEMA original");
  for (const name of ["BuildControl", "BuildJob", "BuildTalk", "BuildRepository"]) {
    sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
      CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING DEFAULTS, PRIMARY KEY ("projectId", id))`);
  }
  await db.buildRepository.create({ data: { projectId: other, ...inventoryRepository } });
  const profile = { id: "approved", provider: "fixture", model: "test", account: "test", enabled: true,
    billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["review"], tools: ["git-read"],
    dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] };
  for (const scope of [projectId, other]) {
    const title = scope === other ? marker : "pilot";
    await db.buildControl.create({ data: { projectId: scope, profiles: [profile], worker: { id: workerId, title }, paused: true } });
    await db.buildJob.create({ data: { projectId: scope, id, key: id, spec: {}, state: "working",
      workerId, leaseToken: token, leaseUntil: new Date(0) } });
    await db.buildTalk.create({ data: { projectId: scope, id, title, threadId, profile, state: "queued",
      messages: [{ role: "owner", id, sent: false, text: title }] } });
  }
  await t.test("a registration in the other project cannot authorize the same worker", async () => {
    const before = await state();
    await post("worker", secret, poll);
    await post("worker", secret, { action: "talk-poll", workerId });
    assert.deepEqual(await state(), before);
  });
  await db.buildRepository.create({ data: { projectId, ...inventoryRepository } });
  await t.test("wrong role, worker and selectors leave both ledgers unchanged", async () => {
    const before = await state();
    const commands = [
      poll, { action: "claim", implementation: true }, { action: "thread-action-claim", protocol: "action-attempt-v1" },
      { action: "thread-action-dispatched", id, actionId: randomUUID(), attemptId: randomUUID() },
      { action: "thread-action-complete", id, actionId: randomUUID(), attemptId: randomUUID(), ok: false, stopped: true, text: "Fixture" },
      { action: "heartbeat", id, token, checkpoint: {} },
      { action: "complete", id, token, checkpoint: {}, stopped: true, outcome: "stopped" },
      { action: "talk-poll" }, { action: "talk-sent", id, threadId, messageIds: [id] },
      { action: "talk-sync", id, messages: [], running: false, needsAnswer: false },
    ];
    for (const command of commands) {
      await post("worker", reporter, { ...command, workerId });
      await post("worker", secret, { ...command, workerId: "mac:other" });
    }
    for (const command of [{ action: "design-system", id: "form" }, { action: "story", id, story: { concept: "test" } },
      { threadId, revision: 1, status: "working", note: "test" }]) await post("external", secret, command);
    await post("worker", secret, { action: "poll" });
    await post("worker", secret, { action: "thread-action-claim", workerId }, 400);
    await post("worker", secret, { action: "thread-action-dispatched", workerId, id, actionId: randomUUID() }, 400);
    await post("worker", secret, { ...poll, projectId: other }, 400);
    await post("worker", secret, { ...poll, repository: inventoryRepository }, 400);
    await post("worker", secret, { ...poll, [token]: true }, 400);
    await post("external", reporter, { action: "design-system", id: "form", [reporter]: true }, 400);
    await post("external", reporter, poll, 400);
    await post("external", reporter, reconcile, 400);
    assert.deepEqual(await state(), before);
  });
  await t.test("only pilot talks and presence are accessible and pause still blocks a claim", async () => {
    const before = await state(other);
    const { talks } = await post("worker", secret, { action: "talk-poll", workerId }, 200);
    assert.deepEqual(talks.map((talk: { title: string }) => talk.title), ["pilot"]);
    assert.equal((await post("worker", secret, poll, 200)).paused, true);
    assert.deepEqual(await post("worker", secret, { action: "claim", workerId, implementation: true }, 200), { job: null });
    assert.deepEqual(await post("worker", secret, { action: "thread-action-claim", protocol: "action-attempt-v1", workerId }, 200), { job: null });
    const control = await db.buildControl.findUniqueOrThrow({ where: { projectId_id: { projectId, id: "build" } } });
    assert.equal((control.worker as { id: string }).id, workerId);
    assert.equal((await db.buildJob.findFirstOrThrow({ where: { projectId } })).state, "blocked-lease-expired");
    assert.deepEqual(await state(other), before);
  });
});
