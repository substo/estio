import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { profileSpec } from "./contract";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40), workerId = "fixture";
const profile = profileSpec.parse({
  id: "chosen", enabled: true, model: "model-a", provider: "first", account: "private-account",
  billing: "subscription", options: {}, quotaBucket: "first", taskTypes: ["review"], tools: ["git-read"],
  dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const other = { ...profile, id: "other", provider: "second", model: "model-b", quotaBucket: "second", quality: 3 };
const catalog = [profile, other].map(({ provider, model }) => ({ provider, model, name: model }));
const worker = { head, catalog, memory: [{ at: new Date().toISOString(), kind: "note", text: "private-memory" }] };

test("current Talk policy on private PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { project } = admin, { projectId } = project;
  const { POST } = await import("../../app/api/build/route");
  const { talkWorker } = await import("./talk");
  const where = { id: "build", projectId };
  await db.buildControl.create({ data: { ...where, profiles: [profile, other], worker, paused: true } });
  const post = (body: object) => POST(new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" }, body: JSON.stringify(body),
  }));
  async function owner(body: object, status = 200) {
    const response = await post(body);
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  async function policy(profiles: unknown[]) {
    const { revision } = await db.buildControl.findUniqueOrThrow({ where });
    await owner({ action: "profiles", revision, profiles });
  }
  async function poll() {
    const result = await talkWorker(project, { action: "talk-poll", workerId });
    assert.ok("talks" in result);
    return result.talks;
  }
  const create = { action: "talk", text: "private-question", profileId: profile.id };
  const read = (id: string) => db.buildTalk.findUniqueOrThrow({ where: { projectId, id } });
  const setPolicy = (profiles: Prisma.InputJsonValue, meta: Prisma.InputJsonValue = worker) =>
    db.buildControl.update({ where, data: { profiles, worker: meta } });
  const restore = () => setPolicy([profile, other]);
  const first = await owner(create);
  const reply = { action: "talk", talkId: first.id, text: "private-reply" };
  await t.test("E2 removes all profiles after queuing a new conversation", async () => {
    const before = await read(first.id);
    assert.deepEqual((await poll())[0].profile, profile);
    await policy([]);
    await owner(create, 409);
    assert.deepEqual(await poll(), []);
    await owner(reply, 409);
    assert.deepEqual(await read(first.id), before);
    await policy([other, profile]);
    assert.deepEqual((await poll())[0].unsent, [{ id: first.messages[0].id, text: create.text }]);
  });

  await t.test("explicit choice requires review and read access, capacity and a matching catalog entry", async () => {
    const before = await read(first.id);
    for (const patch of [{ enabled: false }, { taskTypes: ["implementation"] }, { tools: ["test", "code-write"] }]) {
      await policy([{ ...profile, ...patch }, other]);
      await owner(create, 409);
      await owner(reply, 409);
      assert.deepEqual(await poll(), []);
    }
    const now = new Date().toISOString();
    for (const patch of [
      { catalog: [catalog[1]] }, { catalog: [] }, { catalog: [null] },
      { usage: { first: { remaining: 3, at: now, windows: [] } } },
      { quotaBuckets: { first: { observedAt: now } } }, { quotaBuckets: "bad" },
    ]) {
      await setPolicy([profile, other], { ...worker, ...patch });
      await owner(create, 409);
      await owner(reply, 409);
      assert.deepEqual(await poll(), []);
    }
    await restore();
    const auto = await owner({ action: "talk", text: "Auto" });
    assert.deepEqual(auto.profile, other);
    await owner({ action: "talk-archive", id: auto.id });
    await owner({ ...reply, profileId: other.id }, 409);
    assert.deepEqual(await read(first.id), before);
    assert.deepEqual((await poll())[0].profile, profile);
  });

  await t.test("a changed profile cannot inherit a pending turn, even with the same ID or another approved route", async () => {
    const before = await read(first.id);
    for (const patch of [
      { provider: other.provider }, { model: other.model }, { account: "changed" }, { quotaBucket: other.quotaBucket },
      { options: { serviceTier: "priority" } }, { options: { reasoningEffort: "high" } }, { quality: 3 },
      { tools: ["git-read", "code-write"] }, { taskTypes: ["review", "implementation"] },
      { maxAttempts: 2 }, { fallbacks: [other.id] }, { dataScope: "other" }, { billing: "paid" },
      { concurrency: 2 }, { id: "replacement" }, { extra: true }, { options: { constructor: "bad" } },
    ]) {
      // Include both changed pairs in the catalog so it cannot hide a missing equality check.
      const changed = { ...profile, ...patch };
      await setPolicy([other, changed], { ...worker, catalog: [...catalog,
        { provider: changed.provider, model: changed.model, name: "Changed" }] });
      await owner(reply, 409);
      assert.deepEqual(await poll(), [], JSON.stringify(patch));
    }
    for (const bad of [[profile, profile], [profile, null], [profile, { ...other, fallbacks: ["missing"] }], {}]) {
      await setPolicy(bad);
      await owner(create, 409);
      await owner(reply, 409);
      assert.deepEqual(await poll(), []);
    }
    await restore();
    assert.deepEqual(await read(first.id), before);
    for (const saved of [Prisma.DbNull, {}, { ...profile, account: "changed" }, { ...profile, extra: true }]) {
      await db.buildTalk.update({ where: { id: first.id }, data: { profile: saved } });
      await owner(reply, 409);
      assert.deepEqual(await poll(), []);
    }
    await db.buildTalk.update({ where: { id: first.id }, data: { profile } });
    assert.match((await poll())[0].playbook, /private-memory/);
  });

  // Observe each actual row wait before committing the policy change.
  async function revokeDuring<T>(run: () => Promise<T>) {
    let pending!: Promise<T>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildControl" WHERE id = 'build' FOR UPDATE`;
      pending = run();
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) {
          await tx.buildControl.update({ where, data: { profiles: [other] } });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Talk did not wait for policy");
    });
    const result = await pending;
    await restore();
    return result;
  }

  await t.test("policy revocation wins during creation, reply and poll, restoration keeps the original message ID", async () => {
    const before = await db.buildTalk.findMany({ orderBy: { id: "asc" } });
    for (const input of [create, reply]) assert.equal((await revokeDuring(() => post(input))).status, 409);
    assert.deepEqual(await revokeDuring(poll), []);
    assert.deepEqual(await db.buildTalk.findMany({ orderBy: { id: "asc" } }), before);
    assert.deepEqual((await poll())[0].unsent, [{ id: first.messages[0].id, text: create.text }]);
  });

  await t.test("bound thread reconciles without prompt or profile, waiting replies stay private until restored", async () => {
    const id = first.id, threadId = "bound";
    await talkWorker(project, { action: "talk-sent", workerId, id, threadId, messageIds: [first.messages[0].id] });
    await policy([other]);
    const [history] = await poll();
    assert.equal(history.threadId, threadId);
    assert.equal(history.profile, null);
    assert.equal(history.base, null);
    assert.equal(history.playbook, "");
    assert.deepEqual(history.unsent, []);
    assert.doesNotMatch(JSON.stringify(history), /private-/);
    await owner(reply, 409);
    await restore();
    await Promise.all([owner({ ...reply, profileId: profile.id }), owner({ ...reply, text: "private-second" })]);
    const pending = (await poll())[0];
    assert.deepEqual(pending.unsent.map(m => m.text).sort(), ["private-reply", "private-second"]);
    assert.equal(pending.threadId, threadId);
    assert.deepEqual(pending.profile, profile);
    assert.equal(pending.playbook, "");
    await policy([other]);
    assert.deepEqual(await poll(), []);
    const sync = await talkWorker(project, { action: "talk-sync", workerId, id, running: false, needsAnswer: true,
      messages: [{ role: "assistant", text: "private-history" }] });
    assert.deepEqual(sync, { id, threadId });
    assert.equal((await read(id)).state, "waiting");
    await owner(reply, 409);
    assert.deepEqual(await poll(), []);
    await restore();
    assert.deepEqual((await poll())[0], pending);
    await owner({ action: "talk-archive", id });
  });

  await t.test("the receipt limit never splits a turn or drops earlier messages", async () => {
    const row = await owner(create);
    const messages = Array.from({ length: 50 }, (_, i) => ({ id: "m" + i, role: "owner", sent: false, text: "part" + i }));
    const where = { id: row.id };
    const before = await db.buildTalk.update({ where, data: { messages } });
    await owner({ ...reply, talkId: row.id }, 409);
    assert.deepEqual(await read(row.id), before);
    assert.deepEqual((await poll())[0].unsent, messages.map(({ id, text }) => ({ id, text })));
    const over = await db.buildTalk.update({ where, data: { messages: [...messages, { ...messages[0], id: "extra" }] } });
    assert.deepEqual(await poll(), []);
    assert.deepEqual(await read(row.id), over);
    await owner({ action: "talk-archive", id: row.id });
  });

  await t.test("held rows cannot consume either five-row batch and polling has no queue effects", async () => {
    await policy([other]);
    for (const state of ["queued", "waiting"]) {
      await db.buildTalk.createMany({ data: Array.from({ length: 14 }, (_, i) => ({
        id: state + i, projectId, state, title: i < 8 ? "held" : "ready", updatedAt: new Date(i),
        profile: i < 8 ? profile : other, base: head, threadId: state === "queued" ? null : "bound" + i,
        messages: [{ role: "owner", sent: false, text: i < 8 ? "held" : "ready", id: "turn" + i }],
      })) });
    }
    const snapshot = () => Promise.all([db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany(), db.buildJob.findMany()]);
    const before = await snapshot();
    const eligible = await poll();
    assert.deepEqual(eligible.map(row => row.id), ["queued", "waiting"].flatMap(state => [8, 9, 10, 11, 12].map(i => state + i)));
    assert.doesNotMatch(JSON.stringify(eligible), /held/);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await db.buildControl.findUniqueOrThrow({ where })).paused, true);
    assert.equal(await db.buildJob.count(), 0);
  });
});
