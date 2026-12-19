import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec } from "./contract";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const spec = jobSpec.parse({
  title: "Library work", reason: "Fixture", outcome: "Checked", scope: ["lib/page.ts"], acceptance: ["Checked"],
  nodeIds: [], baseRevision: "b".repeat(40), endpoint: "review", taskType: "implementation",
  profileId: "fixture", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build",
});

test("reported progress cannot supply execution history", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture);
  const projectId = admin.project.projectId;
  const owner = await import("../../app/api/build/route");
  const reporter = await import("../../app/api/build/external/route");
  const worker = await import("../../app/api/build/worker/route");
  const workerId = "fixture", workerToken = randomBytes(32).toString("hex"), reportToken = randomBytes(32).toString("hex");
  process.env.BUILD_WORKER_ID = workerId;
  process.env.BUILD_WORKER_HTTP_SECRET = workerToken;
  process.env.BUILD_EXTERNAL_SECRET = reportToken;
  const url = "https://estio.co/api/build";
  const headers = { host: "estio.co", origin: "https://estio.co" };
  const secret = "private saved mirror";
  async function check(response: Response, status: number) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    assert.ok(!text.includes(secret));
    return JSON.parse(text);
  }
  const get = async (id?: string, status = 200) =>
    check(await owner.GET(new Request(url + (id ? "?talk=" + encodeURIComponent(id) : ""), { headers })), status);
  const post = async (handler: typeof owner.POST, input: object, status = 200, token?: string) =>
    check(await handler(new Request(url + (handler === worker.POST ? "/worker" : handler === reporter.POST ? "/external" : ""), {
      method: "POST", headers: token ? { host: headers.host, authorization: "Bearer " + token } : headers,
      body: JSON.stringify(input),
    })), status);
  const relay = (input: object, status = 200) => post(worker.POST, { workerId, ...input }, status, workerToken);
  const poll = (cursor?: string) => relay({ action: "talk-poll", cursor });
  const sync = (id: string, text: string) => ({ action: "talk-sync", id, running: false, needsAnswer: false,
    messages: [{ role: "assistant", text, runId: "run" }] });
  const threadId = randomUUID();
  const report = { threadId, key: "library", status: "working", spec, note: "Outside progress" };
  const control = await db.buildControl.create({ data: { projectId, paused: true } });
  const { id } = await post(reporter.POST, report, 200, reportToken);
  const mirror = "execution-" + id;
  const open = { action: "talk-job", id };
  const history = { action: "talk-history", id: mirror };
  const read = (id: string) => db.buildTalk.findUniqueOrThrow({ where: { projectId, id } });
  const mirrorData = (jobId: string, source: string) => ({
    projectId, id: "execution-" + jobId, state: "execution", threadId: source, title: secret,
    messages: [{ id: "old", role: "agent", text: secret }],
    plan: { runId: "", items: [], started: [], at: new Date().toISOString(), executionJobId: jobId, historyMore: true },
  });

  await t.test("the report handler records progress but even an administrator cannot open the reported thread", async () => {
    const snapshot = await get();
    assert.equal(snapshot.jobs[0].id, id);
    assert.equal(snapshot.jobs[0].checkpoint.external.note, report.note);
    assert.equal(snapshot.jobs[0].checkpoint.external.threadId, threadId);
    assert.equal(snapshot.jobs[0].state, "external-working");
    await post(owner.POST, open, 409);
    await post(owner.POST, open, 409);
    assert.equal(await db.buildTalk.count(), 0);
    assert.deepEqual((await poll()).talks, []);
    await post(worker.POST, { workerId, action: "talk-poll" }, 403, reportToken);
  });

  const saved = await db.buildTalk.create({ data: mirrorData(id, threadId) });
  await t.test("saved history stays private and intact across updates, retries and late reports", async () => {
    for (const revision of [1, 2]) {
      const updated = await post(reporter.POST, { threadId, key: report.key, revision, status: "blocked",
        note: "Waiting " + revision }, 200, reportToken);
      assert.equal(updated.id, id);
      assert.equal(updated.revision, revision + 1);
      const snapshot = await get();
      assert.equal(snapshot.jobs[0].checkpoint.external.history.length, revision + 1);
      assert.deepEqual(snapshot.talks, []);
      assert.deepEqual(snapshot.pastTalks, []);
      await post(owner.POST, open, 409);
      await get(mirror, 409);
      await post(owner.POST, history, 409);
      await post(owner.POST, { action: "talk", talkId: mirror, text: "Retry" }, 409);
      await post(owner.POST, { action: "talk-start", id: mirror, runId: "run" }, 409);
      await relay(sync(mirror, "late replacement"), 409);
      await relay({ ...sync(mirror, "ignored"), error: "expired" }, 409);
      await relay({ action: "talk-sent", id: mirror, threadId, messageIds: ["old"] }, 409);
      const first = await poll();
      assert.deepEqual(first.talks, []);
      assert.deepEqual((await poll(first.cursor)).talks, []);
      assert.deepEqual(await read(mirror), saved);
    }
    session.actor = {};
    await get(mirror, 403);
    await post(owner.POST, open, 403);
    session.actor = null;
  });

  const planning = await db.buildTalk.create({ data: { projectId, title: "Plan", threadId: randomUUID(), state: "idle" } });
  await t.test("an independent planning link and an internal split thread retain their own history", async () => {
    // An outside reporter cannot disable a genuine planning thread by naming its UUID.
    await post(reporter.POST, { ...report, threadId: planning.threadId }, 200, reportToken);
    const internal = await db.buildJob.create({ data: { projectId, key: "inside", state: "review", spec,
      checkpoint: { talkId: planning.id, t3: { threadId: "inside-thread" } } } });
    const command = { action: "talk-job", id: internal.id };
    const execution = (await post(owner.POST, command)).id;
    assert.equal(execution, "execution-" + internal.id);
    await post(owner.POST, { action: "talk-history", id: execution });
    const { talks } = await poll();
    assert.deepEqual(talks.map((row: { id: string }) => row.id).sort(), [planning.id, execution].sort());
    assert.partialDeepStrictEqual(talks.find((row: { id: string }) => row.id === execution),
      { execution: true, threadId: "inside-thread", messageLimit: 120, unsent: [], profile: null });
    await relay(sync(execution, "Internal result"));
    await relay(sync(planning.id, "Planning answer"));
    assert.equal((await post(owner.POST, command)).messages[0].text, "Internal result");
    assert.equal((await get(execution)).messages[0].text, "Internal result");
    assert.equal((await get(planning.id)).messages[0].text, "Planning answer");
    assert.equal((await get()).talks[0].id, planning.id);
    // A previous poll cannot keep a mirror usable once its source becomes ambiguous.
    const before = await read(execution);
    await db.buildJob.update({ where: { id: internal.id }, data: {
      checkpoint: { talkId: planning.id, t3: { threadId: "inside-thread" }, external: { threadId: "inside-thread" } },
    } });
    await relay(sync(execution, "stale result"), 409);
    await post(owner.POST, command, 409);
    await get(execution, 409);
    assert.deepEqual(await read(execution), before);
    assert.equal((await get(planning.id)).messages[0].text, "Planning answer");
    assert.deepEqual(await read(mirror), saved);
  });

  await t.test("each external marker blocks creation and existing mirrors independently", async () => {
    // Include incomplete legacy checkpoints after the workspace read assertions.
    const t3 = { threadId };
    for (const [index, fields] of [
      { checkpoint: { external: t3 } },
      { checkpoint: { external: t3, t3 } },
      { checkpoint: { external: { threadId: "different" }, t3 } },
      { checkpoint: { external: {}, t3 } },
      { state: "external-review" },
      { id: "external-t3:" + randomUUID() },
      { key: "external-t3:" + randomUUID() + ":legacy" },
    ].entries()) {
      const name = "mixed-" + index;
      const job = await db.buildJob.create({ data: {
        projectId, id: name, key: name, state: "review", spec, checkpoint: { t3 }, ...fields,
      } });
      const command = { action: "talk-job", id: job.id };
      await post(owner.POST, command, 409);
      const old = await db.buildTalk.create({ data: mirrorData(job.id, threadId) });
      await post(owner.POST, command, 409);
      await get(old.id, 409);
      await post(owner.POST, { action: "talk-history", id: old.id }, 409);
      await relay(sync(old.id, "late"), 409);
      assert.deepEqual((await poll()).talks.map((row: { id: string }) => row.id), [planning.id]);
      assert.deepEqual(await read(old.id), old);
    }
  });

  await t.test("a full page of old external mirrors cannot hide a planning discussion on continuation", async () => {
    const records = Array.from({ length: 25 }, () => {
      const threadId = randomUUID();
      const id = "external-t3:" + threadId;
      return { id, threadId };
    });
    await db.buildJob.createMany({ data: records.map(({ id, threadId }) => ({
      projectId, id, key: id, spec, state: "external-done", checkpoint: { external: { threadId }, t3: { threadId } },
    })) });
    await db.buildTalk.createMany({ data: records.map(({ id, threadId }) => ({
      ...mirrorData(id, threadId), updatedAt: new Date(0),
    })) });
    const first = await poll();
    assert.deepEqual(first.talks, []);
    for (let retry = 0; retry < 2; retry++) {
      const next = await poll(first.cursor);
      assert.deepEqual(next.talks.map((row: { id: string }) => row.id), [planning.id]);
    }
    assert.deepEqual(await read(mirror), saved);
  });
  assert.deepEqual(await db.buildControl.findFirstOrThrow(), control);
});
