import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { projectForDatabaseOperator, projectIdOf, type BuildProjectContext } from "./project-access";
import { planKey, startDigest, type ThreadMessage } from "./talk-policy";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40), now = new Date().toISOString();
const item = { title: "Test", reason: "Synthetic", outcome: "Checked", scope: ["lib/page.ts"], acceptance: ["Checked"] };
const spec = jobSpec.parse({ ...item, nodeIds: ["page"], baseRevision: head, endpoint: "review", taskType: "implementation",
  profileId: "fake", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" });
const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
  billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"], tools: spec.tools,
  dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
const reply = (runId: string, plan: unknown[] = [item], remember: string[] = []) => ({
  role: "assistant", runId, text: "```json\n" + JSON.stringify({ plan, remember }) + "\n```",
});
const start = (runId: string) => ({ role: "user", text: "Start", runId });

test("conversation scope with disposable project fixtures", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  const api = await import("./talk"), store = await import("./store");
  const { talk, talks, pastTalks, talkOwner, talkWorker } = api;
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const workerId = "fixture", poll = { action: "talk-poll", workerId } as const;
  const owner = (command: Parameters<typeof talkOwner>[1]) => talkOwner(project, command, "owner");
  const relay = (command: Parameters<typeof talkWorker>[1]) => talkWorker(project, command);
  const sync = (id: string, messages: ThreadMessage[], extra = {}) => relay({ action: "talk-sync", workerId, id, messages, running: false, needsAnswer: false, ...extra });
  const control = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const pause = () => db.buildControl.update({ where: { projectId, id: "build" }, data: { paused: true } });
  const read = (id: string) => db.buildTalk.findUniqueOrThrow({ where: { id } });
  const job = (key: string) => db.buildJob.findUniqueOrThrow({ where: { key } });
  const marker = "foreign-private", safe = (data: unknown) => assert.doesNotMatch(JSON.stringify(data), /foreign-private/);
  const polled = async () => {
    const result = await relay(poll);
    assert.ok("talks" in result);
    safe(result);
    return result.talks;
  };
  const make = (id: string) => db.buildTalk.create({ data: { projectId, id, title: id, threadId: "thread-" + id, base: head } });

  await t.test("no bootstrap, side effects or scope selection through direct calls", async () => {
    for (const bad of [undefined, null, {}, { projectId }, { ...project }] as BuildProjectContext[]) {
      const error = /Invalid Build project/;
      await assert.rejects(talk(bad, "absent"), error);
      await assert.rejects(talks(bad), error);
      await assert.rejects(pastTalks(bad), error);
      await assert.rejects(talkOwner(bad, { action: "talk", text: "hello" }, "test"), error);
      await assert.rejects(talkWorker(bad, poll), error);
      await assert.rejects(talkWorker(bad, { ...poll, action: "talk-sent", id: "a", threadId: "b", messageIds: [] }), error);
    }
    await assert.rejects(owner({ action: "talk", text: "hello", projectId } as never));
    await assert.rejects(relay({ ...poll, projectId } as never));
    assert.deepEqual(await polled(), []);
    assert.equal(await db.buildControl.count(), 0);
    assert.equal(await db.buildTalk.count(), 0);
  });

  // Preserve the migrated pilot constraints. Permit inconsistent project IDs
  // only on these private copies with the original uniqueness rules.
  sql("-c", "CREATE SCHEMA original");
  for (const table of ["BuildControl", "BuildNode", "BuildEdge", "BuildJob", "BuildTalk"]) {
    sql("-c", `ALTER TABLE public."${table}" SET SCHEMA original;
      CREATE TABLE public."${table}" (LIKE original."${table}" INCLUDING ALL)`);
  }
  const other = { projectId: "other" }, threadId = "shared-thread";
  const foreign = await db.buildTalk.create({ data: { ...other, id: "foreign", threadId, title: marker, state: "queued",
    messages: [{ id: "o", text: marker, role: "owner", sent: false }] } });
  const foreignJob = await db.buildJob.create({ data: { ...other, id: "outside", key: "outside", spec: { ...spec, title: marker },
    checkpoint: { t3: { threadId } } } });
  const local = await db.buildTalk.create({ data: { projectId, id: "local", title: "Local", state: "queued", messages: [{ id: "mine", role: "owner", sent: false, text: "local" }] } });
  const foreignControl = await db.buildControl.create({ data: { ...other, profiles, worker: { head, memory: [{ at: now, kind: "note", text: marker }] } } });
  await t.test("a foreign control cannot supply a profile, memory or bootstrap authority", async () => {
    await assert.rejects(owner({ action: "talk", text: "new" }));
    assert.equal((await polled()).length, 1);
    await assert.rejects(sync(local.id, [reply("plan")]));
    assert.deepEqual(await control(), foreignControl);
    assert.deepEqual(await read(local.id), local);
  });
  await db.buildControl.delete({ where: { id: "build" } });
  await db.buildControl.create({ data: { projectId, profiles, worker: { head }, paused: true } });
  await db.buildNode.createMany({ data: [projectId, "other"].map((projectId, i) => ({
    projectId, id: i ? "foreign-node" : "page", spec: nodeSpec.parse({
      kind: "page", name: i ? marker : "Library", app: "both", product: "studio", purpose: "Browse",
      intent: "Keep notes", journey: "Add source", observed: "Ready", sourceRefs: item.scope,
      sourceRevision: head, freshness: "unknown", checks: [], coverage: "confirmed",
    }),
  })) });

  // Exercise both route handlers. Substitute only the Clerk-backed admin identity.
  const deps: Record<string, unknown> = {
    "@/lib/build/project-access": { getAdminProject: async () => ({ project, internalUserId: "owner" }) },
    "@/lib/build/http": await import("./http"), "@/lib/build/store": store, "@/lib/build/talk": api,
  };
  const route = {} as typeof import("../../app/api/build/route");
  const js = ts.transpileModule(readFileSync("app/api/build/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  compileFunction(js, ["require", "exports"])((name: string) => deps[name], route);
  const worker = await import("../../app/api/build/worker/route");
  const url = "https://estio.co/api/build";
  process.env.BUILD_WORKER_HTTP_SECRET = randomBytes(32).toString("hex");
  process.env.BUILD_WORKER_ID = workerId;
  const headers = { host: "estio.co", origin: "https://estio.co", authorization: `Bearer ${process.env.BUILD_WORKER_HTTP_SECRET}` };
  const post = (handler: typeof route.POST, data: unknown) => handler(new Request(url, { method: "POST", headers, body: JSON.stringify(data) }));
  await t.test("API denies selectors and foreign records, including raw locks and delivery reports", async () => {
    assert.equal((await route.GET(new Request(url + "?talk=local"))).status, 200);
    assert.equal((await route.GET(new Request(url + "?talk=local&projectId=other"))).status, 400);
    assert.equal((await post(route.POST, { action: "talk", text: "hello", projectId })).status, 400);
    assert.equal((await post(worker.POST, { ...poll, project: "other" })).status, 400);
    const before = await control(), id = foreign.id;
    const rejected = [
      await route.GET(new Request(url + "?talk=" + id)),
      await post(route.POST, { action: "talk", talkId: id, text: "owner" }),
      await post(route.POST, { action: "talk-job", id: foreignJob.id }),
      await post(route.POST, { action: "talk-start", id, runId: "run" }),
      await post(worker.POST, { action: "talk-sent", workerId, id, threadId, messageIds: ["o"] }),
      await post(worker.POST, { action: "talk-sync", workerId, id, messages: [reply("run")], running: false, needsAnswer: false }),
    ];
    for (const response of rejected) {
      assert.equal(response.status, 409);
      safe(await response.json());
    }
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildTalk" WHERE id = ${id} FOR UPDATE`;
      for (const action of ["talk-history", "talk-archive", "talk-reopen"] as const) {
        await assert.rejects(owner({ action, id }), /Conversation not found/);
      }
    });
    assert.deepEqual(await control(), before);
    assert.deepEqual(await read(id), foreign);
  });

  await t.test("project filters precede open, past, active and background limits, poll is read only", async () => {
    const past = await db.buildTalk.create({ data: { projectId, id: "past", title: "Past", state: "archived" } });
    const idle = await make("background");
    await db.buildTalk.createMany({ data: ["queued", "idle", "archived"].flatMap(state => Array.from({ length: 60 }, (_, i) => ({
      ...other, id: state + i, title: marker, threadId: state + i, state, updatedAt: new Date(i < 10 ? 0 : Date.now() + 60000),
    }))) });
    const before = await control();
    assert.deepEqual((await talks(project)).map(t => t.id).sort(), [idle.id, local.id]);
    const archived = await pastTalks(project);
    assert.deepEqual(archived.map(t => t.id), [past.id]);
    assert.ok(!("messages" in archived[0]));
    assert.deepEqual((await polled()).map(t => t.id), [local.id, idle.id]);
    const result = await post(worker.POST, poll);
    assert.equal(result.status, 200);
    safe(await result.json());
    assert.deepEqual(await read(local.id), local);
    assert.deepEqual(await control(), before);
    assert.equal(await db.buildJob.count({ where: { projectId } }), 0);
    await owner({ action: "talk-archive", id: idle.id });
  });

  await t.test("same thread ID in another project cannot supply messages or an approval", async () => {
    const id = local.id, sent = { action: "talk-sent" as const, id, workerId, threadId, messageIds: ["mine"] };
    await assert.rejects(sync(id, [reply("run")]));
    await assert.rejects(relay({ ...sent, messageIds: ["o"] }));
    assert.equal((await post(worker.POST, sent)).status, 200);
    const delivered = await read(id);
    await relay(sent);
    assert.deepEqual(await read(id), delivered);
    await assert.rejects(relay({ ...sent, messageIds: ["o"] }));
    await assert.rejects(relay({ ...sent, threadId: "replacement" }));
    const plan = reply("run", [item], ["Save this decision"]), historical = start("old"), key = planKey(id, plan.runId, 0);
    await sync(id, [plan, historical]);
    await sync(id, [plan, historical]);
    const task = await job(key);
    const workspace = await route.GET(new Request(url));
    assert.equal(workspace.status, 200);
    const body = await workspace.json();
    safe(body);
    assert.deepEqual(body.nodes.map((node: { id: string }) => node.id), ["page"]);
    assert.deepEqual(jobSpec.parse(task.spec).nodeIds, ["page"]);
    assert.equal(task.projectId, projectId);
    assert.equal(task.state, "proposed");
    assert.deepEqual(task.checkpoint, { talkId: id });
    assert.equal((await control()).paused, true);
    assert.equal(((await control()).worker as { memory: unknown[] }).memory.length, 1);
    await sync(id, [reply("run", [item, { title: "incomplete" }]), start("partial")]);
    assert.deepEqual(await job(key), task);
    assert.equal((await control()).paused, true);
    await owner({ action: "talk-history", id });
    const old = [plan, historical, start("earlier")];
    await sync(id, old, { historyLimit: 60 });
    await sync(id, old, { historyLimit: 120 });
    await sync(id, old, { historyLimit: 120 });
    assert.deepEqual(await job(key), task);
    assert.equal((await control()).paused, true);
    const fresh = start("new");
    await sync(id, [...old, fresh], { running: true });
    const approved = await job(key);
    assert.equal(approved.state, "approved");
    assert.equal((approved.approval as { actor: string }).actor, "t3:" + startDigest(threadId, fresh));
    assert.equal((await control()).paused, false);
    await pause();
    await sync(id, [...old, fresh]);
    await owner({ action: "talk-start", id, runId: "run" });
    assert.deepEqual(await job(key), approved);
    assert.equal((await control()).paused, true);
    safe(await talk(project, id));
    assert.deepEqual(await read(foreign.id), foreign);
    assert.deepEqual(await job(foreignJob.key), foreignJob);
    await db.buildJob.update({ where: { key }, data: { state: "done" } });
    assert.deepEqual(await talks(project), []);
    assert.equal((await read(id)).state, "archived");
    await assert.rejects(owner({ action: "talk-history", id }));
    await owner({ action: "talk-reopen", id });
    assert.equal((await talks(project))[0].id, id);
    await owner({ action: "talk-archive", id });
  });

  await t.test("new and continued conversations preserve concurrent edits, history and unsent messages", async () => {
    const response = await post(route.POST, { action: "talk", text: "One", profileId: "fake" });
    assert.equal(response.status, 200);
    const { id } = await response.json();
    const created = await read(id);
    assert.equal(created.projectId, projectId);
    assert.equal(created.base, head);
    const messageIds = (created.messages as { id: string }[]).map(m => m.id);
    await relay({ action: "talk-sent", workerId, id, threadId: "new", messageIds });
    await Promise.all([
      owner({ action: "talk", talkId: id, text: "Two" }),
      owner({ action: "talk", talkId: id, text: "Three" }),
      owner({ action: "talk-history", id }),
      sync(id, [{ role: "user", text: "One" }]),
    ]);
    const result = (await polled()).find(t => t.id === id)!;
    assert.equal(result.messageLimit, 120);
    assert.deepEqual(result.unsent.map(m => m.text).sort(), ["Three", "Two"]);
    assert.equal(new Set(result.unsent.map(m => m.id)).size, 2);
    const before = await read(id);
    await sync(id, [reply("ignored")], { error: "relay error" });
    assert.deepEqual((await read(id)).messages, before.messages);
    assert.deepEqual((await read(id)).plan, before.plan);
    await owner({ action: "talk-archive", id });
  });

  await t.test("execution mirrors stay read-only and revalidate the task, nodes and thread on every use", async () => {
    const id = "executing", mirror = "execution-" + id, checkpoint = { t3: { threadId }, talkId: local.id };
    await db.buildJob.create({ data: { projectId, id, key: id, state: "review", spec, checkpoint } });
    const open = () => owner({ action: "talk-job", id });
    const before = await control(), count = await db.buildJob.count();
    assert.equal((await open()).id, mirror);
    await sync(mirror, [reply("run", [item], ["Never remember"]), start("go"), { role: "tool", text: "skip" }]);
    const result = await open();
    assert.equal(result.state, "execution");
    assert.equal((result.messages as unknown[]).length, 2);
    assert.deepEqual((await polled()).find(t => t.id === mirror)?.unsent, []);
    assert.deepEqual(await talks(project), []);
    assert.ok(!(await pastTalks(project)).some(t => t.id === mirror));
    await owner({ action: "talk-history", id: mirror });
    await assert.rejects(owner({ action: "talk", talkId: mirror, text: "execute" }));
    await assert.rejects(owner({ action: "talk-archive", id: mirror }));
    await assert.rejects(owner({ action: "talk-start", id: mirror, runId: "run" }));
    await assert.rejects(relay({ action: "talk-sent", id: mirror, workerId, threadId, messageIds: [] }));
    assert.equal(await db.buildJob.count(), count);
    assert.deepEqual(await control(), before);
    const original = await read(mirror);
    for (const data of [
      { checkpoint: { ...checkpoint, talkId: foreign.id } },
      { checkpoint: { t3: { threadId: "moved" } } },
      { checkpoint: { ...checkpoint, external: { threadId: "wrong" } } },
      { spec: { ...spec, nodeIds: ["foreign-node"] } },
      { approval: { nodes: [{ id: "foreign-node" }] } },
      { approval: { spec: { nodeIds: ["foreign-node"] } } },
      { ...other },
    ]) {
      await db.buildJob.update({ where: { id }, data: { projectId, spec, checkpoint, approval: {}, ...data } });
      await assert.rejects(open());
      await assert.rejects(talk(project, mirror));
      await assert.rejects(owner({ action: "talk-history", id: mirror }));
      await assert.rejects(sync(mirror, []));
      assert.ok(!(await polled()).some(t => t.id === mirror));
      assert.deepEqual(await read(mirror), original);
    }
    await db.buildJob.update({ where: { id }, data: { projectId } });
    await db.buildTalk.update({ where: { id: mirror }, data: { ...other } });
    await assert.rejects(open());
    assert.equal((await read(mirror)).projectId, "other");
    const external = await db.buildJob.create({ data: { projectId, key: "external", spec, checkpoint: { external: { threadId: "external" } } } });
    assert.equal((await owner({ action: "talk-job", id: external.id })).threadId, "external");
  });

  await t.test("mixed plans, stale links and missing tasks cannot approve, archive, roll over or update memory", async () => {
    const id = "mixed", runId = "old", keys = [0, 1].map(i => planKey(id, runId, i));
    await make(id);
    const plan = reply(runId, [item, item]);
    await sync(id, [plan]);
    const original = await read(id), first = await job(keys[0]), second = await job(keys[1]);
    const before = await control();
    const deny = async () => {
      await assert.rejects(owner({ action: "talk-start", id, runId }));
      await assert.rejects(sync(id, [plan, start("unsafe")]));
      await assert.rejects(sync(id, [reply("new", [item], ["bad decision"])]));
      assert.deepEqual(await control(), before);
      assert.deepEqual(await job(first.key), first);
      assert.ok(!(await talks(project)).some(t => t.id === id));
      assert.ok(!(await polled()).some(t => t.id === id));
      await assert.rejects(talk(project, id));
    };
    for (const data of [other, { checkpoint: { talkId: foreign.id } }, { checkpoint: { talkId: local.id } },
      { spec: { ...spec, nodeIds: ["foreign-node"] } }, { approval: { nodes: [{ id: "foreign-node" }] } }]) {
      await db.buildJob.update({ where: { id: second.id }, data: { projectId, spec: store.json(second.spec), checkpoint: { talkId: id }, approval: {}, ...data } });
      await deny();
    }
    await db.buildJob.delete({ where: { id: second.id } });
    await deny();
    await db.buildJob.create({ data: { projectId, key: second.key, spec: store.json(second.spec), checkpoint: { talkId: id } } });
    for (const started of [[keys[0], foreignJob.key], [keys[0], keys[0]], [planKey(id, "another", 0)]]) {
      await db.buildTalk.update({ where: { id }, data: { plan: { ...(original.plan as object), started } } });
      await deny();
    }
    await db.buildTalk.update({ where: { id }, data: { plan: store.json(original.plan) } });
    await db.buildJob.update({ where: { key: second.key }, data: { spec: { ...jobSpec.parse(second.spec), scope: ["other.ts"] } } });
    await assert.rejects(owner({ action: "talk-start", id, runId }));
    await assert.rejects(sync(id, [reply("replace")]));
    assert.deepEqual(await job(first.key), first);
    assert.deepEqual(await control(), before);
  });

  await t.test("a foreign finished task cannot close a plan, supply an execution mirror or become a fresh proposal", async () => {
    const id = "unresolved", runId = "done", key = planKey(id, runId, 0);
    const plan = { runId, at: now, items: [item], started: [key] };
    const row = await db.buildTalk.create({ data: { projectId, id, title: "Unresolved", plan, threadId: "finished" } });
    const task = await db.buildJob.create({ data: { ...other, key, spec, state: "done", checkpoint: { talkId: id } } });
    const before = await control();
    assert.ok(!(await talks(project)).some(t => t.id === id));
    await assert.rejects(owner({ action: "talk-start", id, runId }));
    await assert.rejects(sync(id, [reply(runId), start("old")]));
    assert.deepEqual(await read(id), row);
    assert.deepEqual(await job(key), task);
    assert.deepEqual(await control(), before);
    const forged = await db.buildTalk.create({ data: { projectId, id: "execution-outside", title: "Wrong",
      threadId, state: "execution", plan: { runId: "", items: [], started: [], at: now, executionJobId: foreignJob.id } } });
    await assert.rejects(talk(project, forged.id));
    await assert.rejects(sync(forged.id, [reply("run")]));
    assert.ok(!(await polled()).some(t => t.id === forged.id));
  });

  await t.test("rollover rejects late global key collisions atomically and preserves approved tasks", async () => {
    const id = "rollover", runId = "original", next = reply("next", [item, item], ["Next decision"]);
    await make(id);
    await sync(id, [reply(runId, [item, item])]);
    const first = await job(planKey(id, runId, 0)), second = await job(planKey(id, runId, 1));
    await store.operator(project, { action: "approve", id: first.id, revision: first.revision }, "owner");
    const approved = await job(first.key), before = await read(id), paused = await pause();
    const collision = await db.buildJob.create({ data: { ...other, key: planKey(id, "next", 1), spec } });
    await assert.rejects(sync(id, [next]));
    assert.deepEqual(await job(first.key), approved);
    assert.deepEqual(await job(second.key), second);
    assert.deepEqual(await read(id), before);
    assert.deepEqual(await control(), paused);
    assert.deepEqual(await job(collision.key), collision);
    assert.equal(await db.buildJob.count({ where: { key: planKey(id, "next", 0) } }), 0);
    await db.buildJob.delete({ where: { id: collision.id } });
    await sync(id, [next, start("old")]);
    assert.deepEqual(await job(first.key), approved);
    assert.equal((await job(second.key)).state, "revoked");
    await assert.rejects(owner({ action: "talk-start", id, runId }));
    await sync(id, [next, start("old")]);
    assert.equal((await control()).paused, true);
    await Promise.all([0, 1].map(() => owner({ action: "talk-start", id, runId: "next" })));
    for (const i of [0, 1]) {
      const current = await job(planKey(id, "next", i));
      assert.equal(current.state, "approved");
      assert.equal((current.approval as { actor: string }).actor, "owner");
    }
    assert.equal((await control()).paused, false);
    assert.equal(await db.buildProject.count(), 1);
    assert.equal(await db.buildProjectMember.count(), 0);
  });
});
