import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec } from "./contract";
import { autoArchive } from "./conversations";
import { ownerDiscussions, type OwnerDiscussionsRequest } from "./subject-discussions-api";
import { planKey } from "./talk-policy";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build";
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: string, extra = {}, query = "") =>
  new Request(url + "/product-memory" + query, { method: "POST", headers: { ...headers, ...extra }, body });
const errors = { 400: "Invalid product memory request", 403: "Forbidden", 404: "Product memory disabled",
  409: "Product memory conflict", 503: "Product memory unavailable" };
type Target = OwnerDiscussionsRequest["target"];
const selected: Target = { id: "library", app: "estio", revision: 2 };
const substo: Target = { ...selected, app: "substo" };
const renamed = { ...selected, revision: 3 };
const envelope = (target: Target) => ({ action: "discussions", target } satisfies OwnerDiscussionsRequest);
const at = "2026-12-19T08:00:00.000Z";
const item = { title: "private-plan", outcome: "private-outcome", reason: "private-reason",
  scope: ["lib/video.ts"], acceptance: ["private-check"] };
const plan = (subject: Target) => ({ subject, at, runId: "", items: [], started: [] });
const summary = (talkId: string, subjectRevision = 2, review = false) => ({ talkId, updatedAt: at, subjectRevision, review });

test("strict discussion response rejects extra history, unsafe destinations and inconsistent coverage", () => {
  const valid = { target: renamed, status: "review", items: [summary("a", 2, true), summary("b", 3)], truncated: false };
  assert.deepEqual(ownerDiscussions.parse(valid), valid);
  for (const patch of [
    { status: "verified" }, { status: "unknown" }, { title: "private-question" }, { truncated: undefined },
    { items: [summary("a")] }, { items: [summary("a", 4, true)] }, { items: [...valid.items].reverse() },
    { items: [valid.items[0], valid.items[0]] }, { items: [{ ...valid.items[0], threadId: "private-thread" }] },
    { items: Array.from({ length: 9 }, (_, i) => summary("a" + i, 3)) },
    { status: "verified", items: [] }, { status: "unknown", items: [], truncated: true },
    ...["job:x", "execution-x", "external-t3:x", "abcde123-1234-1234-1234-123456789abc", "x/y"]
      .map(id => ({ items: [summary(id, 3)] })),
  ]) assert.equal(ownerDiscussions.safeParse({ ...valid, ...patch }).success, false);
});

test("private discussions through the memory handler and disposable PostgreSQL", { skip: !bin, timeout: 60_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-memory/route");
  const { GET, POST: command } = await import("../../app/api/build/route");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const previous = process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    else process.env.DEARBUILD_OWNER_MEMORY_ENABLED = previous;
  });
  async function send(req: Request, status: 200 | keyof typeof errors) {
    const response = await POST(req);
    const data: unknown = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (status !== 200) assert.deepEqual(data, { error: errors[status] });
    assert.doesNotMatch(JSON.stringify(data), /private-|messages|threadId|checkpoint|approval|actorId|clerk|profile|prompt|plan"|projectId/i);
    return data;
  }
  const lookup = (target: Target, status: 200 | keyof typeof errors) =>
    send(request(JSON.stringify(envelope(target))), status);
  const read = async (target: Target) => ownerDiscussions.parse(await lookup(target, 200));
  const state = () => Promise.all([
    db.buildMemoryEvent.findMany(), db.buildControl.findMany(), db.buildEdge.findMany(),
    db.buildJob.findMany({ orderBy: { id: "asc" } }), db.buildTalk.findMany({ orderBy: { id: "asc" } }),
    db.buildNode.findMany({ orderBy: { id: "asc" } }),
  ]);
  await t.test("gate, rollout and strict body checks run before lookup", async () => {
    const body = JSON.stringify(envelope(selected));
    session.actor = {};
    await lookup(selected, 403);
    session.actor = null;
    await send(request(body, { origin: "https://substo.com" }), 403);
    await send(request(body, { "sec-fetch-site": "cross-site" }), 403);
    const disabled = request(body);
    await send(disabled, 404);
    assert.equal(disabled.bodyUsed, false);
    process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
    await send(request(body, {}, "?cursor=a"), 400);
    await send(request(body, { "x-build-project": "other" }), 400);
    await send(request(body.replace('"app":', '"app":"substo","app":')), 400);
    await send(request(body.padEnd(65537)), 400);
    for (const patch of [{ app: "both" }, { app: undefined }, { revision: 0 }, { revision: 2 ** 31 },
      { revision: "2" }, { revision: 1.5 }, { alias: "Library" }, { id: "area:library" }, { id: "op-bad" }])
      await send(request(JSON.stringify(envelope({ ...selected, ...patch } as Target))), 400);
    for (const extra of [{ command: {} }, { projectId }, { afterPosition: 0 }, { question: "Library" }])
      await send(request(JSON.stringify({ ...envelope(selected), ...extra })), 400);
    await lookup(selected, 409);
    assert.equal(await db.buildControl.count(), 0);
  });

  const base = { name: "Library", kind: "feature", app: "both", product: "studio", purpose: "Save URL",
    intent: "Keep notes", journey: "Add", observed: "Ready", sourceRefs: [], sourceRevision: "a".repeat(40),
    checks: [], coverage: "inferred", freshness: "unknown" };
  const common = { name: base.name, primaryArea: "Studio", aliases: [], priorKeys: [] } as const;
  const feature = (revision: number, name: string) => confirm(request("{}"), { ...common, action: "confirm-feature",
    id: selected.id, revision, name, app: "both", aliases: revision === 1 ? [] : ["Library"], priorKeys: [] });
  const operation: Target = { id: newProcessId(), app: "estio", revision: 1 };
  await db.buildNode.createMany({ data: [
    { id: selected.id, projectId, spec: base }, { id: "unmanaged", projectId, spec: base },
    { id: "source", projectId, spec: { ...base, kind: "resource", sourceRefs: item.scope } },
  ] });
  await feature(1, base.name);
  await confirm(request("{}"), { ...common, action: "assign-process", id: operation.id, revision: 0, purpose: "Add",
    app: operation.app, aliases: [], priorKeys: [] });
  const row = (id: string, subject: Target) => ({ id, projectId, title: "private-question", updatedAt: new Date(at),
    messages: [{ role: "owner", text: "private-message" }], state: "queued", plan: plan(subject) });
  await db.buildTalk.createMany({ data: [
    row("before", selected), row("other", substo), row("process", operation),
    { ...row("closed", selected), state: "archived" }, { ...row("mirror", selected), state: "execution" },
    { ...row("unbound", selected), title: "Library", plan: { runId: "", items: [], started: [], at } },
    ...Array.from({ length: 40 }, (_, i) => ({ ...row("noise-" + i, substo), updatedAt: new Date(Date.parse(at) + i + 1) })),
  ] });
  await t.test("explicit jobless discussion beyond 20 recent threads, exact process and edition", async () => {
    const before = await state();
    assert.deepEqual(await read(selected), { target: selected, status: "verified", items: [summary("before")], truncated: false });
    assert.deepEqual((await read(operation)).items, [summary("process", 1)]);
    await lookup({ ...operation, app: "substo" }, 409);
    await lookup({ ...operation, id: "unmanaged" }, 409);
    await lookup(renamed, 409);
    const overflow = await read(substo);
    assert.deepEqual(overflow.items.map(i => i.talkId), Array.from({ length: 8 }, (_, i) => "noise-" + (39 - i)));
    assert.equal(overflow.truncated, true);
    assert.equal(overflow.status, "review");
    assert.deepEqual(await state(), before);
  });

  const runId = "private-run", key = planKey("settled", runId, 0);
  const settled = { ...row("settled", selected), state: "idle", threadId: "private-thread",
    plan: { ...plan(selected), runId, items: [item], started: [key] } };
  const spec = jobSpec.parse({ ...item, nodeIds: [selected.id, "source"], baseRevision: base.sourceRevision,
    endpoint: "review", taskType: "implementation", profileId: "private-model", quality: 2,
    tools: ["git-read", "code-write"], owner: "estio-build" });
  const job = { projectId, key, id: "done", spec, state: "done", checkpoint: { talkId: "settled" },
    approval: { spec, revision: 1, nodes: [{ id: selected.id, revision: 2 }, { id: "source", revision: 1 }] } };
  assert.ok(autoArchive(settled, [job]));
  await db.buildTalk.create({ data: settled });
  await db.buildJob.create({ data: job });
  await db.buildJob.create({ data: { id: "external-t3:report", projectId, state: "external-working", key: "external-t3:report",
    spec, checkpoint: { external: { threadId: settled.threadId }, t3: { threadId: settled.threadId } } } });

  await t.test("a separate report cannot suppress planning, and a read never archives finished work", async () => {
    const before = await state();
    assert.deepEqual((await read(selected)).items, [summary("before"), summary("settled")]);
    assert.deepEqual(await state(), before);
  });
  await feature(2, "Import video");
  await db.buildTalk.create({ data: row("current", renamed) });
  const expected = { target: renamed, status: "review", truncated: false,
    items: [summary("before", 2, true), summary("current", 3), summary("settled", 2, true)] };
  await t.test("rename keeps the saved revision and requires review in both the list and authorized detail", async () => {
    const before = await state();
    await lookup(selected, 409);
    assert.deepEqual(await read(renamed), expected);
    const detail = await GET(new Request(url + "?talk=before", { headers }));
    assert.equal(detail.status, 200);
    const talk = await detail.json();
    assert.deepEqual(talk.plan.subject, selected);
    assert.equal(talk.plan.subjectReview, true);
    const reply = await command(new Request(url, { method: "POST", headers,
      body: JSON.stringify({ action: "talk", talkId: "before", text: "private-reply" }) }));
    assert.equal(reply.status, 409);
    assert.deepEqual(await state(), before);
  });

  async function duringWait(change: (tx: Prisma.TransactionClient) => Promise<unknown>, status: 200 | 403) {
    let pending!: Promise<unknown>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "BuildTalk" IN ACCESS EXCLUSIVE MODE`;
      pending = lookup(renamed, status);
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await change(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected a pending discussion query");
    });
    return pending;
  }
  await t.test("one snapshot, late revocation and account transfer", async () => {
    assert.deepEqual(await duringWait(tx => tx.$executeRaw`UPDATE "BuildTalk" SET state='archived' WHERE id='before'`, 200), expected);
    assert.deepEqual((await read(renamed)).items, expected.items.slice(1));
    sql("-c", `UPDATE "BuildTalk" SET state='queued' WHERE id='before'`);
    const before = await state();
    await duringWait(tx => tx.$executeRaw`UPDATE "User" SET "platformRole"='STANDARD'`, 403);
    await lookup(renamed, 403);
    sql("-c", `UPDATE "User" SET "platformRole"='PLATFORM_ADMIN'`);
    await duringWait(async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId"='retired'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
    }, 403);
    sql("-c", `DELETE FROM "User" WHERE id='replacement'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await read(renamed), expected);
    assert.deepEqual(await state(), before);
  });

  // Simulate inconsistent restores in unconstrained copies only.
  sql("-c", `ALTER TABLE "BuildTalk" RENAME TO original_talks; CREATE TABLE "BuildTalk" AS TABLE original_talks;
    ALTER TABLE "BuildNode" RENAME TO original_nodes; CREATE TABLE "BuildNode" AS TABLE original_nodes;
    ALTER TABLE "BuildJob" RENAME TO original_jobs; CREATE TABLE "BuildJob" AS TABLE original_jobs`);
  const reset = (fault: string) => sql("-c", `TRUNCATE "BuildTalk","BuildNode","BuildJob";
    INSERT INTO "BuildTalk" TABLE original_talks; INSERT INTO "BuildNode" TABLE original_nodes;
    INSERT INTO "BuildJob" TABLE original_jobs; ${fault}`);
  const change = (patch: string, id = "settled") => `UPDATE "BuildTalk" SET ${patch} WHERE id='${id}'`;
  const task = (patch: string) => `UPDATE "BuildJob" SET ${patch} WHERE id='done'`;

  await t.test("scope precedes all limits and link checks, with no inference from work or titles", async () => {
    reset(`UPDATE "BuildTalk" SET "projectId"='foreign'; UPDATE "BuildJob" SET "projectId"='foreign';
      UPDATE "BuildNode" SET "projectId"='foreign'; INSERT INTO "BuildTalk" TABLE original_talks;
      INSERT INTO "BuildNode" TABLE original_nodes; INSERT INTO "BuildJob" TABLE original_jobs`);
    assert.deepEqual(await read(renamed), expected);
    reset(`UPDATE "BuildTalk" SET "projectId"='foreign' WHERE plan ? 'subject'`);
    assert.deepEqual(await read(renamed), { target: renamed, items: [], status: "unknown", truncated: false });
    reset(`INSERT INTO "BuildNode" SELECT * FROM original_nodes WHERE id='library'`);
    await lookup(renamed, 409);
    reset(`UPDATE "BuildNode" SET "projectId"='foreign' WHERE id='library'`);
    await lookup(renamed, 409);
  });
  await t.test("an unstarted plan can precede its jobs, but a broken link cannot become a draft", async () => {
    const draft = change(`plan=plan || '{"started":[]}'`);
    reset(draft + `; DELETE FROM "BuildJob" WHERE id='done'`);
    assert.deepEqual(await read(renamed), expected);
    reset(draft + "; " + task(`state='proposed',approval=NULL,checkpoint='{}'`));
    assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2));
    reset(draft + "; " + task(`state='proposed',approval=NULL`));
    assert.deepEqual(await read(renamed), expected);
    reset(draft + "; " + task(`state='proposed',approval=NULL,spec=jsonb_set(spec,'{nodeIds}','["source"]')`));
    assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2));
    reset(change(`plan=jsonb_set(plan,'{runId}','"other"')`));
    assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2));
  });
  await t.test("reject broken cards, missing provenance, duplicate keys and duplicate planning bindings", async () => {
    for (const fault of [
      change(`plan=plan-'subject'`), change(`plan=plan || '{"archived":{}}'`),
      change(`plan=plan || '{"executionJobId":"done"}'`), change(`plan=plan || '{"unexpected":true}'`),
      change(`plan=plan || '{"started":["wrong"]}'`), change(`plan=jsonb_set(plan,'{items,0,title}','"Other"')`),
      change(`"threadId"='invalid/thread'`), change(`"threadId"='private-thread',state='archived'`, "other"),
      change(`"threadId"='private-thread'`, "noise-0"), change(`state='unknown'`),
      task(`"projectId"='foreign'`), task(`checkpoint='{}'`), task(`checkpoint='{"talkId":"other"}'`),
      task(`checkpoint=checkpoint || '{"external":null}'`), task(`checkpoint=checkpoint || '{"projectId":"foreign"}'`),
      task(`checkpoint=checkpoint || '{"t3":{"threadId":"other"}}'`), task(`state='external-done'`),
      task(`approval=NULL`), task(`approval=jsonb_set(approval,'{nodes,0,id}','"other"')`),
      task(`state='proposed',approval=NULL,spec=jsonb_set(spec,'{nodeIds}','["source"]')`),
      `UPDATE "BuildNode" SET "projectId"='foreign' WHERE id='source'`,
      `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{app}','"substo"') WHERE id='source'`,
      `UPDATE "BuildNode" SET spec=jsonb_set(spec,'{sourceRefs}','[]') WHERE id='source'`,
      `INSERT INTO "BuildJob" SELECT * FROM original_jobs WHERE id='done'`,
      `DELETE FROM "BuildJob" WHERE id='done'`,
    ]) {
      reset(fault);
      assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2), fault);
    }
    reset(task(`state='approved'`));
    assert.deepEqual(await read(renamed), expected);
    reset(task(`state='approved',approval=jsonb_set(approval,'{nodes,0,revision}','3')`));
    assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2));
  });
  await t.test("reject invalid selections and local ID collisions even outside this edition", async () => {
    for (const fault of [
      change(`plan=jsonb_set(plan,'{subject,revision}','1')`, "before"),
      change(`plan=jsonb_set(plan,'{subject,revision}','4')`, "before"),
      change(`plan=jsonb_set(plan,'{subject,revision}','"2"')`, "before"),
      change(`id='execution-done'`, "before"), change(`id='job:done'`, "before"),
      change(`id='private-thread'`, "before"), change(`id='not/a/key'`, "before"),
      change(`id='before'`, "other"), change(`"threadId"='before'`, "before"),
      `INSERT INTO "BuildTalk" SELECT * FROM original_talks WHERE id='before'`,
    ]) {
      reset(fault);
      assert.deepEqual((await read(renamed)).items, expected.items.slice(1), fault);
    }
    reset(change(`plan=plan || '{"subjectReview":true}'`, "process"));
    assert.deepEqual(await read(operation), { target: operation, items: [summary("process", 1, true)],
      truncated: false, status: "review" });
    reset(change(`plan=plan || '{"runId":"private-run","started":["invalid-key"]}'`, "process"));
    assert.deepEqual(await read(operation), { target: operation, items: [], truncated: false, status: "review" });
    reset(change(`plan=plan || '{"unknown":true}'`, "process"));
    assert.deepEqual(await read(operation), { target: operation, items: [], truncated: false, status: "review" });
  });
  await t.test("an execution mirror does not compete with planning, but a second planning binding does", async () => {
    reset(change(`"threadId"='private-thread'`, "mirror"));
    assert.deepEqual(await read(renamed), expected);
    reset(change(`"threadId"='private-thread'`, "process"));
    assert.deepEqual(await read(operation), { target: operation, items: [], status: "review", truncated: false });
    assert.deepEqual((await read(renamed)).items, expected.items.slice(0, 2));
  });
  await t.test("stable tie break, output and candidate limits, unavailable read discards all results", async () => {
    const current = { ...substo, revision: renamed.revision };
    await lookup(substo, 409);
    reset(`UPDATE "BuildTalk" SET "updatedAt"='${at}' WHERE id LIKE 'noise-%';
      DELETE FROM "BuildTalk" WHERE id LIKE 'noise-%' AND id NOT IN ('noise-0','noise-1','noise-2','noise-3',
        'noise-4','noise-5','noise-6','noise-7')`);
    const before = await state();
    const result = await read(current);
    assert.deepEqual(result, { target: current, items: Array.from({ length: 8 }, (_, i) => summary("noise-" + i, 2, true)),
      truncated: true, status: "review" });
    assert.deepEqual(await read(current), result);
    assert.deepEqual(await state(), before);
    reset(`UPDATE "BuildTalk" SET plan=plan || '{"malformed":true}' WHERE id LIKE 'noise-%'`);
    assert.deepEqual(await read(current), { target: current, items: [], truncated: true, status: "review" });
    reset(change(`plan=jsonb_set(plan,'{at}',to_jsonb(repeat('x', 524288)))`, "process"));
    assert.deepEqual(await read(operation), { target: operation, items: [], truncated: true, status: "review" });
    reset(`ALTER TABLE "BuildTalk" RENAME TO missing_talks`);
    await lookup(renamed, 503);
    await lookup(selected, 409);
  });
});
