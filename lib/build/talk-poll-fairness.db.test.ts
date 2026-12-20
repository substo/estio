import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { profileSpec } from "./contract";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const workerId = "fixture", projectId = "estio-pilot";
const ready = profileSpec.parse({
  id: "ready", enabled: true, model: "model-a", provider: "first", account: "test",
  billing: "subscription", options: {}, quotaBucket: "first", taskTypes: ["review"], tools: ["git-read"],
  dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const held = { ...ready, id: "private-profile", account: "private-account" };
const states = ["queued", "waiting"];
function row(state: string, i: number, blocked = false) {
  const id = state + String(i).padStart(5, "0") + (blocked ? "-private-id" : "");
  return { id, projectId, state, title: blocked ? "private-title" : "ready", updatedAt: new Date(i),
    threadId: state === "queued" ? null : "thread-" + id, base: "b".repeat(40), profile: blocked ? held : ready,
    messages: [{ role: "owner", sent: false, text: blocked ? "private-question" : "question", id: "turn-" + id }] };
}
type Page = { cursor: string; talks: { id: string; unsent: { id: string; text: string }[] }[] };
const ids = (page: Page) => page.talks.map(t => t.id);
const both = (i: number) => states.map(state => row(state, i).id);

test("bounded Talk polling through the worker POST on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  // Make a timestamp vs timestamptz regression observable even on a UTC host.
  sql("-c", "ALTER DATABASE postgres SET timezone = 'Asia/Nicosia'");
  const { POST } = await import("../../app/api/build/worker/route");
  const secret = randomBytes(32).toString("hex"), reporter = randomBytes(32).toString("hex");
  Object.assign(process.env, { BUILD_WORKER_HTTP_SECRET: secret, BUILD_WORKER_ID: workerId, BUILD_EXTERNAL_SECRET: reporter });
  await db.buildControl.create({ data: { projectId, profiles: [ready], worker: {}, paused: true } });
  const policy = (profiles: typeof ready[]) => db.buildControl.update({ where: { id: "build" }, data: { profiles } });
  const snapshot = () => Promise.all([db.buildTalk.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany(), db.buildJob.findMany()]);
  async function seed(holds: number, count = 1, tied = false) {
    await db.buildTalk.deleteMany({ where: { projectId } });
    await db.buildTalk.createMany({ data: states.flatMap(state => Array.from({ length: holds + count }, (_, i) =>
      ({ ...row(state, i, i < holds), updatedAt: new Date(tied ? 123 : i) })).reverse()) });
  }
  async function request(extra: object, status = 200, credential = secret) {
    const response = await POST(new Request("https://estio.co/api/build/worker", {
      method: "POST", headers: { host: "estio.co", authorization: "Bearer " + credential },
      body: JSON.stringify({ action: "talk-poll", workerId, ...extra }),
    }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    for (const value of [secret, reporter, "foreign-private"]) assert.ok(!text.includes(value));
    if (status !== 200) assert.deepEqual(Object.keys(JSON.parse(text)), ["error"]);
    return JSON.parse(text);
  }
  async function poll(cursor?: string): Promise<Page> {
    const page = await request({ cursor });
    assert.deepEqual(Object.keys(page).sort(), ["cursor", "talks"]);
    assert.doesNotMatch(JSON.stringify(page), /private-/);
    assert.match(page.cursor, /^[A-Za-z0-9_-]+$/);
    assert.doesNotMatch(Buffer.from(page.cursor, "base64url").toString(), /private-|queued|waiting/);
    return page;
  }

  for (const holds of [24, 25, 26, 127]) {
    await t.test(`${holds} holds in each group, no acknowledgements or mutations`, async () => {
      await seed(holds);
      const before = await snapshot();
      let cursor: string | undefined;
      for (let sweep = 0; sweep < 2; sweep++) {
        for (let i = 0; i <= holds; i += 25) {
          const page = await poll(cursor);
          assert.deepEqual(ids(page), i + 25 > holds ? both(holds) : []);
          cursor = page.cursor;
        }
      }
      assert.deepEqual(await snapshot(), before);
    });
  }

  await t.test("tied rows survive both caps, independent groups wrap and a moving tail cannot prevent restart", async () => {
    await seed(78, 13, true);
    await db.buildTalk.deleteMany({ where: { state: "waiting", profile: { path: ["id"], equals: held.id } } });
    const before = await snapshot();
    let cursor: string | undefined;
    for (let i = 0; i < 6; i++) {
      const page = await poll(cursor);
      const expected = (state: string) => Array.from({ length: 13 }, (_, j) => row(state, j + 78).id)
        .slice(i % 3 * 5, i % 3 * 5 + 5);
      assert.deepEqual(ids(page), [...(i < 3 ? [] : expected("queued")), ...expected("waiting")]);
      cursor = page.cursor;
    }
    assert.deepEqual(await snapshot(), before);
    const first = await poll();
    await db.buildTalk.updateMany({ where: { state: "waiting", id: { in: ids(first) } }, data: { updatedAt: new Date(500) } });
    const second = await poll(first.cursor), third = await poll(second.cursor);
    assert.deepEqual(ids(third), [88, 89, 90].map(i => row("waiting", i).id));
    assert.deepEqual(ids(await poll(third.cursor)).slice(-5), ids(second));
  });

  await t.test("restart, replay, invalid binding, tampering and obsolete boundaries cannot change authority", async () => {
    await seed(25);
    const before = await snapshot();
    const first = await poll(), restarted = await poll();
    assert.deepEqual(ids(restarted), []);
    assert.notEqual(first.cursor, restarted.cursor);
    assert.equal(first.cursor.length, (await poll(first.cursor)).cursor.length);
    const corrupt = (first.cursor[0] === "A" ? "B" : "A") + first.cursor.slice(1);
    assert.deepEqual(ids(await poll(corrupt)), []);
    await request({ cursor: first.cursor }, 403, reporter);
    await request({ cursor: first.cursor, workerId: "different" }, 403);
    await request({ cursor: first.cursor, projectId: "other" }, 400);
    await request({ cursor: { id: "private-id" } }, 400);
    await request({ cursor: "x".repeat(1025) }, 400);
    process.env.BUILD_WORKER_ID = "different";
    assert.deepEqual(ids(await request({ cursor: first.cursor, workerId: "different" })), []);
    process.env.BUILD_WORKER_ID = workerId;
    assert.deepEqual(ids(await poll(first.cursor)), both(25));
    assert.deepEqual(await snapshot(), before);
    await db.buildTalk.deleteMany({ where: { id: { in: states.map(state => row(state, 24, true).id) } } });
    assert.deepEqual(ids(await poll(first.cursor)), both(25));
    await policy([]);
    const revoked = await snapshot();
    assert.deepEqual(ids(await poll(first.cursor)), []);
    assert.deepEqual(await snapshot(), revoked);
    await policy([ready]);
    const restored = await poll(first.cursor);
    assert.deepEqual(restored.talks.map(t => t.unsent), both(25).map(id => [{ id: "turn-" + id, text: "question" }]));
    await policy([ready, held]);
    const original = await request({ cursor: restored.cursor }) as Page;
    assert.deepEqual(ids(original), states.flatMap(state => [0, 1, 2, 3, 4].map(i => row(state, i, true).id)));
    for (const talk of original.talks) assert.deepEqual(talk.unsent, [{ id: "turn-" + talk.id, text: "private-question" }]);
    await policy([ready]);
  });

  await t.test("an earlier busy turn waits for wrap, unrelated work proceeds before unlock", async () => {
    await seed(25, 2);
    const first = await poll(), before = await snapshot();
    const next = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildTalk" WHERE id IN (${both(25)[0]}, ${both(25)[1]}) FOR UPDATE`;
      const page = await poll(first.cursor);
      assert.deepEqual(ids(page), both(26));
      return page;
    });
    const wrapped = await poll(next.cursor);
    assert.deepEqual(ids(wrapped), []);
    assert.deepEqual(ids(await poll(wrapped.cursor)), states.flatMap(state => [25, 26].map(i => row(state, i).id)));
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("only 25 locks per group during rollback and concurrent policy revocation", async () => {
    await seed(25, 30);
    const before = await snapshot(), first = await poll();
    for (const cancel of [true, false]) {
      let pending!: Promise<Page>;
      await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "BuildControl" WHERE id = 'build' FOR UPDATE`;
        pending = request({ cursor: first.cursor }, cancel ? 500 : 200);
        for (let i = 0; i < 200; i++) {
          const [wait] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
          if (wait) {
            const free = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM "BuildTalk" FOR UPDATE SKIP LOCKED`;
            const unlocked = new Set(free.map(r => r.id));
            const locked = before[0].filter(r => !unlocked.has(r.id)).map(r => r.id);
            assert.deepEqual(locked, states.flatMap(state => Array.from({ length: 25 }, (_, i) => row(state, i + 25).id)));
            if (cancel) await tx.$queryRaw`SELECT pg_cancel_backend(${wait.pid}::int)`;
            else await tx.buildControl.update({ where: { id: "build" }, data: { profiles: [] } });
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Expected the poll to wait on the policy row");
      });
      const result = await pending;
      if (cancel) assert.deepEqual(await snapshot(), before);
      else assert.deepEqual(result.talks, []);
    }
    await policy([ready]);
    assert.deepEqual(ids(await poll(first.cursor)), states.flatMap(state => [25, 26, 27, 28, 29].map(i => row(state, i).id)));
  });

  await t.test("scope precedes limits and every continuation checks current subjects and execution links", async () => {
    // Only the disposable copy allows a second project with the same IDs and thread bindings.
    sql("-c", `CREATE SCHEMA original;
      ALTER TABLE public."BuildTalk" SET SCHEMA original;
      CREATE TABLE public."BuildTalk" (LIKE original."BuildTalk" INCLUDING DEFAULTS, PRIMARY KEY ("projectId", id))`);
    await seed(25, 3);
    await db.buildTalk.createMany({ data: states.flatMap(state => Array.from({ length: 100 }, (_, i) =>
      ({ ...row(state, i), projectId: "other", title: "foreign-private", updatedAt: new Date(0) }))) });
    const first = await poll();
    assert.deepEqual(ids(first), []);
    const plan = { runId: "", items: [], started: [], at: "fixture" };
    await db.buildTalk.updateMany({ where: { projectId, id: { in: both(25) } },
      data: { updatedAt: new Date(25), plan: { ...plan, subject: { id: "missing", app: "estio", revision: 1 } } } });
    await db.buildTalk.create({ data: { ...row("waiting", 80), id: "execution-missing", state: "execution",
      updatedAt: new Date(26), plan: { ...plan, executionJobId: "missing" } } });
    const before = await snapshot();
    assert.deepEqual(ids(await poll(first.cursor)), states.flatMap(state => [26, 27].map(i => row(state, i).id)));
    assert.deepEqual(await snapshot(), before);
  });
});
