import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { nodeSpec } from "./contract";
import { controlKey, projectForDatabaseOperator } from "./project-access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";
import { watchProtocol, watchRequests } from "./watch-receipts";
import { watchId } from "./watch";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("watch receipts through the authenticated worker route", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture);
  const { POST } = await import("../../app/api/build/worker/route");
  const { operator, snapshot } = await import("./store");
  const project = projectForDatabaseOperator(), workerId = "fixture";
  const token = randomBytes(32).toString("hex"), reporter = randomBytes(32).toString("hex");
  Object.assign(process.env, { BUILD_WORKER_HTTP_SECRET: token, BUILD_EXTERNAL_SECRET: reporter, BUILD_WORKER_ID: workerId });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-19T10:00:00Z") });
  const post = async (input: object, secret = token, headers:Record<string,string> = {}) => {
    const response = await POST(new Request("https://estio.co/api/build/worker", {
      method: "POST", headers: { host: "estio.co", authorization: "Bearer " + secret, ...headers }, body: JSON.stringify(input),
    }));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  };
  const poll = async () => {
    const response = await post({ action: "poll", workerId, watchProtocol });
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.equal(status.paused, true);
    assert.equal(status.execution, "inspect-only");
    return watchRequests.parse(status.watch);
  };
  type Ref = Awaited<ReturnType<typeof poll>>[number];
  const success = (ref: Ref, latest = "first") => ({ ...ref, latest, summary: "Checked " + latest });
  const report = (results: object[]) => ({ action: "watch-report", workerId, results });
  const send = async (results: object[], expected = 200) => {
    const response = await post(report(results));
    assert.equal(response.status, expected);
    if (expected === 200) assert.deepEqual(await response.json(), { ok: true });
    else assert.doesNotMatch(await response.text(), /watch-v1-/);
  };
  const control = () => db.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const node = (id: string) => db.buildNode.findUniqueOrThrow({ where: { id } });
  const state = async () => [await control(), await db.buildNode.findMany({ orderBy: { id: "asc" } })];
  const reset = async (count: number) => {
    await db.buildNode.deleteMany();
    await db.buildControl.deleteMany();
    for (let i = 0; i < count; i++) await operator(admin, {
      action: "watch", url: "https://github.com/fixture/repo" + i, screenIds: [],
    });
  };

  await t.test("only the current authenticated poll can report a listed reference", async () => {
    await reset(11);
    const original = await db.buildNode.findMany({ orderBy: { id: "asc" } });
    const legacy = await post({ action: "poll", workerId });
    assert.deepEqual((await legacy.json()).watch, []);
    assert.equal((await (await post({action:"poll",workerId,watchProtocol})).json()).research,undefined);
    const capable=await post({action:"poll",workerId,watchProtocol},token,{"x-dearbuild-research":"readonly-v1"});
    assert.equal((await capable.json()).research,"readonly-v1");
    assert.equal((await post({ action: "poll", workerId, watchProtocol: "unknown" })).status, 400);
    const old = await poll(), current = await poll();
    assert.deepEqual(current.map(r => r.id), original.slice(0, 10).map(n => n.id));
    const [a, b] = current;
    assert.notEqual(old[0].receipt, a.receipt);
    const meta = (await control()).worker as { watchPoll: { digests: string[] } };
    assert.equal(meta.watchPoll.digests.length, 10);
    assert.doesNotMatch(JSON.stringify(meta), /watch-v1-/);
    const visible = JSON.stringify(await snapshot(project));
    assert.doesNotMatch(visible, /watchPoll|watch-v1-/);
    for (const digest of meta.watchPoll.digests) assert.ok(!visible.includes(digest));
    const before = await state();
    t.mock.timers.tick(1000);
    const valid = report([success(a)]);
    assert.equal((await post(valid, reporter)).status, 403);
    assert.equal((await post({ ...valid, workerId: "other" })).status, 403);
    assert.equal((await post({ ...valid, projectId: "other" })).status, 400);
    // A replacement worker passes HTTP authentication, but did not receive this poll.
    process.env.BUILD_WORKER_ID = "other";
    assert.equal((await post({ ...valid, workerId: "other" })).status, 409);
    process.env.BUILD_WORKER_ID = workerId;
    for (const invalid of [[], [{ id: a.id, summary: "legacy" }], [success(a), success(a)],
      [success(a), { ...success(b), receipt: a.receipt }], [{ ...success(a), receipt: "bad" }],
      [{ ...success(a), summary: b.receipt }], [success(a, a.receipt)], [success(a, "")],
      [...current.map(r => success(r)), success(a)]]) await send(invalid, 400);
    const omitted = original[10];
    for (const invalid of [old[0], { ...a, receipt: b.receipt }, { ...a, url: b.url }, { ...a, revision: 2 },
      { ...a, id: omitted.id, url: nodeSpec.parse(omitted.spec).watch!.url }]) await send([success(invalid)], 409);
    // A later bad item must roll back earlier writes and leave both receipts usable.
    await send([success(a), success(old[1])], 409);
    assert.deepEqual(await state(), before);
    assert.deepEqual(await db.buildNode.findMany({ orderBy: { id: "asc" } }), original);
    const race = await Promise.all(["one", "two"].map(value => post(report([success(a, value)]))));
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    const winner = race[0].ok ? "one" : "two";
    const saved = await node(a.id);
    assert.equal(saved.revision, 2);
    assert.equal(nodeSpec.parse(saved.spec).watch?.seen, winner);
    await send([success(a)], 409);
    await send(current.slice(1).map(r => success(r)));
    assert.ok(!("watchPoll" in ((await control()).worker as object)));
    assert.deepEqual((await poll()).map(r => r.id), [omitted.id]);
    assert.doesNotMatch(JSON.stringify(await state()), /watch-v1-/);
  });

  await t.test("changed, closed and recreated references cannot redirect a check or spend another receipt", async () => {
    await reset(5);
    const [changed, closed, replaced, moved, other] = await poll();
    await operator(admin, { action: "watch-update", id: changed.id, status: "watching" });
    await operator(admin, { action: "watch-update", id: closed.id, status: "rejected" });
    await db.buildNode.delete({ where: { id: replaced.id } });
    await operator(admin, { action: "watch", url: replaced.url, screenIds: [] });
    const spec = nodeSpec.parse((await node(moved.id)).spec);
    const url = moved.url + "?ref=changed";
    assert.equal(watchId(url), moved.id);
    await db.buildNode.update({ where: { id: moved.id }, data: { spec: { ...spec, watch: { ...spec.watch!, url } } } });
    const before = await state();
    for (const stale of [changed, { ...changed, revision: 2 }, closed, replaced, moved, { ...moved, url }])
      await send([success(stale)], 409);
    assert.deepEqual(await state(), before);
    await send([success(other)]);
    const fresh = await poll();
    assert.equal(fresh.length, 3);
    await send(fresh.map(r => success(r)));
  });

  await t.test("expiry, failure and next-day replay preserve the first successful baseline", async () => {
    await reset(1);
    const [lost] = await poll();
    const original = await node(lost.id);
    t.mock.timers.tick(5 * 60_000);
    await send([success(lost)], 409);
    assert.deepEqual(await node(lost.id), original);
    const [retry] = await poll();
    assert.notEqual(retry.receipt, lost.receipt);
    await send([{ ...retry, summary: "Check failed" }]);
    const read = async () => nodeSpec.parse((await node(lost.id)).spec).watch!;
    assert.equal((await read()).seen, undefined);
    assert.equal((await read()).latest, undefined);
    const failed = await node(lost.id);
    for (const elapsed of [0, 1, 86_399_999]) {
      t.mock.timers.tick(elapsed);
      assert.deepEqual(await poll(), []);
      assert.deepEqual(await node(lost.id), failed);
    }
    t.mock.timers.tick(1);
    const [baseline] = await poll();
    await send([success(retry)], 409);
    await send([success(baseline)]);
    assert.equal((await read()).seen, "first");
    t.mock.timers.tick(86_400_001);
    await send([success(baseline, "delayed")], 409);
    const [next] = await poll();
    await send([success({ ...baseline, revision: next.revision }, "delayed")], 409);
    await send([success(next, "second")]);
    t.mock.timers.tick(86_400_001);
    const [unavailable] = await poll();
    await send([{ ...unavailable, summary: "Unavailable" }]);
    assert.equal((await read()).latest, "second");
    assert.equal((await read()).seen, "first");
    assert.equal(await db.buildJob.count(), 0);
    assert.equal(await db.buildTalk.count(), 0);
  });

  await t.test("a failed receipt write rolls back the report and allows recovery", async () => {
    await reset(2);
    const batch = (await poll()).map(r => success(r));
    const before = await state();
    sql("-c", `ALTER TABLE "BuildControl" ADD CONSTRAINT force_failure CHECK (worker ? 'watchPoll')`);
    await send(batch, 500);
    assert.deepEqual(await state(), before);
    sql("-c", 'ALTER TABLE "BuildControl" DROP CONSTRAINT force_failure');
    await send(batch);
    await send(batch, 409);
    assert.deepEqual(await poll(), []);
  });
});
