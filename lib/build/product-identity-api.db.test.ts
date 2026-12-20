import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec, nodeSpec, profilesSpec } from "./contract";
import { productMap } from "./features";
import { ownerIdentityReceipt, type OwnerIdentityRequest } from "./product-identity-api";
import { ownerMemoryPage, ownerMemoryReceipt, type OwnerMemoryRequest } from "./product-memory-api";
import { BuildForbidden, getAdminProject } from "./project-access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const build = "https://estio.co/api/build";
const url = build + "/product-identity";
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: BodyInit, extra: Record<string, string> = {}, query = "") =>
  new Request(url + query, { method: "POST", headers: { ...headers, ...extra }, body, duplex: "half" } as RequestInit);
const errors = { 400: "Invalid product identity request", 403: "Forbidden", 404: "Product identity disabled",
  409: "Product identity conflict", 503: "Product identity unavailable" };
type Status = 200 | keyof typeof errors;
const id = "library-add-source";
const feature = nodeSpec.parse({ kind: "feature", app: "both", name: "Add source", product: "studio", purpose: "Save URL",
  intent: "Keep notes", journey: "Paste URL", observed: "Review pending", sourceRevision: "r1", sourceRefs: ["lib/video.ts"],
  freshness: "verified", checks: ["Preserve notes"], evidenceRevision: "r1", coverage: "inferred" });
const review = { action: "confirm-feature", id, revision: 1, name: feature.name, primaryArea: "Studio",
  app: "estio", aliases: [], priorKeys: [] } satisfies OwnerIdentityRequest;
const privateFields = /private-|clerk|actorId|previousName|productIdentity|confirmations|priorKeys|aliases|submissionId/;

test("owner identity POST on isolated PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-identity/route");
  const { confirmProductIdentity, newProcessId } = await import("./product-identity-store");
  const assign = { action: "assign-process", id: newProcessId(), revision: 0, name: "Sync", purpose: "Keep notes",
    primaryArea: "Studio", app: "estio", aliases: ["private-alias"], priorKeys: ["process:sync"] } satisfies OwnerIdentityRequest;
  for (const key of ["DEARBUILD_OWNER_IDENTITY_ENABLED", "DEARBUILD_OWNER_MEMORY_ENABLED"]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  async function check(response: Response, status: Status) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const text = await response.text();
    assert.doesNotMatch(text, privateFields);
    assert.ok(Buffer.byteLength(text) < 180);
    const data: unknown = JSON.parse(text);
    if (status === 200) assert.deepEqual(ownerIdentityReceipt.parse(data), data);
    else assert.deepEqual(data, { error: errors[status] });
    return data;
  }
  const send = async (req: Request, status: Status) => check(await POST(req), status);
  const post = (body: unknown, status: Status = 200) => send(request(JSON.stringify(body)), status);
  const node = (id: string) => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id } } });
  const state = () => Promise.all([db.buildNode.findMany({ orderBy: { id: "asc" } }), db.buildControl.findMany(),
    db.buildEdge.findMany(), db.buildJob.findMany({ orderBy: { id: "asc" } }), db.buildTalk.findMany(), db.buildMemoryEvent.findMany()]);

  await t.test("authority before rollout, selectors or body, including with memory enabled", async () => {
    sql("-c", `INSERT INTO "User" VALUES ('member','estio','STANDARD','member'), ('other','estio','PLATFORM_ADMIN','other')`);
    const original = { ...session };
    for (const patch of [{ host: "substo.com" }, { host: "tenant.example" }, { actor: {} }, { userId: "" }, { userId: "member" }]) {
      Object.assign(session, original, patch);
      const req = request("{", { authorization: "Bearer private-token" }, "?projectId=x");
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    Object.assign(session, original);
    const invalid: Record<string, string>[] = [
      { origin: "" }, { origin: "https://estio.co/" }, { origin: "https://substo.com" },
      { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" },
      { host: "substo.com", origin: "https://substo.com" }, { origin: "https://x.test", "x-forwarded-host": "x.test" },
    ];
    for (const patch of invalid) {
      const req = request("{", patch);
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    await send(new Request(url, { headers }), 403);
    process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
    for (const setting of [undefined, "true", "0", "1 "]) {
      if (setting !== undefined) process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = setting;
      const req = request(JSON.stringify(assign));
      await send(req, 404);
      assert.equal(req.bodyUsed, false);
    }
    delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    assert.deepEqual(await state(), [[], [], [], [], [], []]);
  });

  process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = "1";
  await t.test("strict bounded JSON and explicit identity fields", async () => {
    const body = JSON.stringify(review);
    const malformed = new TextEncoder().encode(body);
    malformed[malformed.indexOf(65)] = 0xff;
    for (const req of [
      request(body, {}, "?app=estio"), request(body, {}, "?project_id=x"), request(body, { "x-dearbuild-project": "other" }),
      request(body, { "content-type": "text/plain" }), request(""), request("{"), request(malformed),
      request(new ReadableStream({ start(c) { c.error(new Error("private-stream")); } })),
      request(body.replace("{", '{"act\\u0069on":"assign-process",')),
      request(body.replace("{", '{"aliases":{"projectId":"other"},')), request(body.replace("{", '{"id":"other",')),
      ...["-4", "1.5", "1e2", "65537", "1", "3,3", "0", ""].map(length => request(body, { "content-length": length })),
    ]) await send(req, 400);
    for (const patch of [{ action: "start" }, { action: "accept" }, { projectId }, { actor: admin }, { kind: "feature" },
      { revision: 0 }, { revision: "1" }, { revision: 1.1 }, { revision: 2147483647 }, { revision: undefined },
      { id: undefined }, { id: "file-library" }, { id: "area:library" }, { id: "page:library" }, { id: assign.id },
      { app: undefined }, { app: "either" }, { primaryArea: undefined }, { primaryArea: "Library" }, { name: undefined },
      { name: " " }, { name: "x".repeat(161) }, { name: "a\0b" }, { aliases: ["\ud800"] }, { priorKeys: ["process:sync"] },
      { priorKeys: undefined }, { aliases: undefined }, { aliases: Array(13).fill("a") }, { purpose: "new" },
      { decision: "approve" }, { history: [] }, { nodeIds: [id] }, { sourceRefs: [] }, { jobId: "job" }])
      await post({ ...review, ...patch }, 400);
    for (const patch of [{ purpose: undefined }, { purpose: " " }, { purpose: "\udfff" }, { revision: 1 },
      { id: "process:sync" }, { id }, { id: "op-not-a-uuid" }, { priorKeys: ["area:sync"] }])
      await post({ ...assign, ...patch }, 400);
    let cancelled = false;
    await send(request(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(body.padEnd(65536))); c.enqueue(new Uint8Array([32])); },
      cancel() { cancelled = true; },
    })), 400);
    assert.ok(cancelled);
    assert.deepEqual(await state(), [[], [], [], [], [], []]);
  });

  const restore = () => sql("-c", `DELETE FROM "User" WHERE id = 'replacement';
    UPDATE "User" SET "clerkId" = 'clerk', "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-owner'`);
  await t.test("a stream cannot transfer approval to a replacement administrator", async () => {
    const readActor = await getAdminProject();
    assert.ok(readActor);
    for (const actor of [readActor, { ...admin }])
      await assert.rejects(confirmProductIdentity(request("{}"), assign, actor), BuildForbidden);
    for (const revoke of [
      `UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`,
      `UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner';
        INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`,
    ]) {
      let finish!: () => void;
      const req = request(new ReadableStream({
        start(c) { finish = () => { c.enqueue(new TextEncoder().encode(JSON.stringify(assign))); c.close(); }; },
      }));
      const pending = POST(req);
      for (let i = 0; i < 200 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(req.bodyUsed);
      sql("-c", revoke);
      finish();
      await check(await pending, 403);
      restore();
    }
    assert.deepEqual(await state(), [[], [], [], [], [], []]);
  });

  type Tx = Prisma.TransactionClient;
  async function blocked(lock: (tx: Tx) => Promise<unknown>, body: OwnerIdentityRequest, during: (tx: Tx) => Promise<unknown>) {
    let pending!: Promise<Response>;
    await db.$transaction(async tx => {
      await lock(tx);
      pending = POST(request(JSON.stringify(body)));
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await during(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected PostgreSQL lock wait");
    });
    return pending;
  }
  await db.buildNode.create({ data: { projectId, id, spec: feature } });
  await t.test("demotion at ledger, node and foreign key waits rolls back even control initialization", async () => {
    const ledger = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
    const row = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${id} FOR UPDATE`;
    const project = (tx: Tx) => tx.$queryRaw`SELECT id FROM "BuildProject" WHERE id = ${projectId} FOR UPDATE`;
    for (const [lock, command] of [[ledger, review], [row, review], [project, assign]] as const) {
      const before = await state();
      await check(await blocked(lock, command, tx =>
        tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`), 403);
      restore();
      assert.deepEqual(await state(), before);
    }
  });

  await t.test("a late failure rolls back the assignment and redacts the database exception", async () => {
    const before = await state();
    sql("-c", `CREATE FUNCTION fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private-database-detail'; END $$;
      CREATE TRIGGER fixture_abort AFTER INSERT ON "BuildNode" FOR EACH ROW EXECUTE FUNCTION fixture_fail()`);
    await post(assign, 503);
    sql("-c", 'DROP TRIGGER fixture_abort ON "BuildNode"');
    assert.deepEqual(await state(), before);
  });

  const profiles = profilesSpec.parse([{ id: "fake", enabled: true, model: "fake", account: "test", provider: "fake",
    billing: "subscription", options: {}, quotaBucket: "test", taskTypes: ["implementation", "review"],
    tools: ["git-read", "code-write"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [] }]);
  await db.buildControl.create({ data: { projectId, profiles, paused: true, worker: { head: "b".repeat(40) } } });
  await t.test("process assignment retries recover only the exact first approval", async () => {
    const receipt = { id: assign.id, revision: 1 };
    const exact = JSON.stringify(assign).padEnd(65536);
    assert.deepEqual(await Promise.all([send(request(exact, { "content-length": "65536",
      "content-type": "application/json; charset=utf-8", "sec-fetch-site": "same-origin" }), 200), post(assign)]), [receipt, receipt]);
    const before = await state();
    assert.deepEqual(await post(assign), receipt);
    await check(await blocked(tx => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${assign.id} FOR UPDATE`,
      assign, tx => tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`), 403);
    restore();
    for (const patch of [{ name: "Other" }, { purpose: "Different" }, { aliases: [] }, { priorKeys: [] }, { primaryArea: "CRM" }, { app: "both" }])
      await post({ ...assign, ...patch }, 409);
    session.userId = "other";
    await post(assign, 409);
    session.userId = "clerk";
    const edit = { action: "edit-process", ...receipt, app: assign.app, name: assign.name,
      primaryArea: assign.primaryArea, aliases: [], priorKeys: [] } satisfies OwnerIdentityRequest;
    await post(edit, 409);
    await post({ ...edit, name: "Refresh", app: "both" }, 409);
    await post({ ...edit, name: "Refresh", primaryArea: "CRM" }, 409);
    await post({ ...edit, name: "Refresh", purpose: "New" }, 400);
    assert.deepEqual(await state(), before);
    const rename = { ...edit, name: "Refresh", aliases: [assign.name] };
    assert.deepEqual(await post(rename), { id: assign.id, revision: 2 });
    const after = await state();
    await post(assign, 409);
    await post(rename, 409);
    assert.deepEqual(await state(), after);
    assert.equal(after[0].filter(n => n.id.startsWith("op-")).length, 1);
    const spec = nodeSpec.parse((await node(assign.id)).spec);
    assert.equal(spec.purpose, assign.purpose);
    assert.equal(spec.productIdentity?.confirmations.length, 2);
    assert.deepEqual(spec.sourceRefs, []);
  });

  await t.test("an independent insert wins the index. Recheck the entry account before recovering its receipt", async () => {
    const source = { ...assign, id: newProcessId(), priorKeys: [] };
    await post(source);
    const { spec } = await node(source.id);
    for (const replace of [false, true]) {
      const command = { ...source, id: newProcessId() };
      const insert = (tx: Tx) => tx.buildNode.create({ data: { projectId, id: command.id, spec: spec as Prisma.JsonObject } });
      const response = await blocked(insert, command, async tx => {
        if (replace) {
          await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner'`;
          await tx.$executeRaw`INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`;
        }
      });
      if (replace) await check(response, 403);
      else assert.deepEqual(await check(response, 200), { id: command.id, revision: 1 });
      restore();
      assert.deepEqual((await node(command.id)).spec, spec);
    }
  });

  await t.test("competing approvals and key claims serialize. Only explicit additions change history", async () => {
    for (const key of ["a", "b", "c"])
      await db.buildNode.create({ data: { projectId, id: key, spec: { ...feature, name: "Contest", sourceRefs: [] } } });
    async function compete(commands: OwnerIdentityRequest[]) {
      const responses = await Promise.all(commands.map(c => POST(request(JSON.stringify(c)))));
      assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
      for (const r of responses) await check(r, r.status === 200 ? 200 : 409);
    }
    await compete(["First", "Second"].map(name => ({ ...review, id: "a", name })));
    const winner = await node("a");
    const spec = nodeSpec.parse(winner.spec);
    assert.equal(winner.revision, 2);
    assert.equal(spec.productIdentity?.confirmations.length, 1);
    assert.deepEqual(spec.productIdentity?.confirmations[0].aliases, []);
    const change = { ...review, id: "a", revision: 2, name: spec.name };
    for (const patch of [{}, { name: " " + spec.name }, { primaryArea: "CRM", name: "Edit" },
      { app: "substo", name: "Edit" }, { app: "both", name: "Edit" }, { aliases: ["Hi", " HI "] }])
      await post({ ...change, ...patch }, 409);
    assert.deepEqual(await node("a"), winner);
    const additions = { ...change, aliases: ["private-search"], priorKeys: ["area:approved"] };
    await post(additions);
    await post({ ...additions, revision: 3, aliases: [] }, 409);
    await post({ ...additions, revision: 3, priorKeys: [], aliases: [" PRIVATE-search "] }, 409);
    assert.equal((await node("a")).revision, 3);
    await compete(["b", "c"].map(id => ({ ...review, id, name: "Contest", app: "both", priorKeys: ["area:contested"] })));
    assert.deepEqual([(await node("b")).revision, (await node("c")).revision].sort(), [1, 2]);
  });

  await t.test("Library confirmation, feedback, decision, alias and Talk retain exact evidence and links", async () => {
    const { POST: memory } = await import("../../app/api/build/product-memory/route");
    const { POST: link } = await import("../../app/api/build/product-link/route");
    const { POST: operator, GET } = await import("../../app/api/build/route");
    const { readSubjectBriefing: brief } = await import("./subject-briefing");
    async function call(handler: typeof POST, path: string, input: unknown, status = 200) {
      const response = await handler(new Request(build + path, { method: "POST", headers, body: JSON.stringify(input) }));
      assert.equal(response.status, status);
      const text = await response.text();
      assert.doesNotMatch(text, privateFields);
      return JSON.parse(text);
    }
    const sibling = "other-add-source", task = "story-only", page = "library-page";
    const single = "single-feature", singleTask = "single-story", singleName = "Check duplicates";
    await db.buildNode.createMany({ data: [
      { projectId, id: page, spec: { ...feature, kind: "page", name: "Library", route: "/studio/library",
        sourceRefs: ["app/(main)/studio/library/page.tsx"] } },
      { projectId, id: sibling, spec: { ...feature, app: "substo" } },
      { projectId, id: single, spec: { ...feature, name: singleName } },
      { projectId, id: "resource", spec: { ...feature, kind: "resource" } },
    ] });
    await db.buildEdge.create({ data: { projectId, fromId: page, toId: id, kind: "contains",
      evidence: { source: "Review", revision: "r1", coverage: "confirmed" } } });
    for (const key of [id, task, singleTask]) {
      const linked = key === id;
      const area = key === singleTask ? singleName : feature.name;
      const spec = jobSpec.parse({ title: area, reason: "Synthetic", outcome: "Checked", nodeIds: linked ? [id] : [],
        scope: ["lib/video.ts"], acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
        profileId: "fake", quality: 2, tools: ["git-read"], owner: "estio-build" });
      await db.buildJob.create({ data: { projectId, id: key, key, state: "done", spec,
        approval: { nodes: linked ? [{ id, revision: 1 }] : [] },
        checkpoint: { story: { area, concept: "Keep notes", updatedAt: new Date().toISOString() } } } });
    }
    const links = () => Promise.all([db.buildJob.findMany({ orderBy: { id: "asc" } }), db.buildEdge.findMany(), db.buildControl.findMany()]);
    const original = await links();
    async function readProduct() {
      const workspace = await GET(new Request(build, { headers }));
      assert.equal(workspace.status, 200);
      const wire = await workspace.text();
      assert.doesNotMatch(wire, privateFields);
      return productMap(JSON.parse(wire));
    }
    const before = await readProduct();
    for (const key of [page, "resource", task, "missing", sibling]) await post({ ...review, id: key }, 409);
    assert.deepEqual(await post(review), { id, revision: 2 });
    const afterFirst = await readProduct();
    await post({ ...review, id: single, name: singleName });
    const afterSingle = await readProduct();
    assert.deepEqual([before, afterFirst, afterSingle].map(map =>
      [map.byJob.get(task), map.byJob.get(singleTask), map.byJob.get(id)]),
      Array(3).fill(["area:add-source", "area:check-duplicates", id]));
    assert.deepEqual(afterFirst.byId.get(sibling)?.jobIds, []);
    assert.equal(afterSingle.byId.get(single)?.status, "idea");
    assert.deepEqual(await links(), original);
    await post(review, 409);
    await post({ ...review, id: sibling, app: "substo" });
    const first = await node(id);
    const target = { subjectId: id, kind: "feature", app: "estio", nodeRevision: 2 } as const;
    const selection = { id, app: target.app, revision: 2 };
    const discuss = (subject: typeof selection, status = 200) =>
      call(operator, "", { action: "talk", text: "Improve how we add videos.", subject }, status);
    const old = await discuss(selection);
    assert.deepEqual(old.plan.subject, selection);
    const read = { action: "read", target } satisfies OwnerMemoryRequest;
    await call(memory, "/product-memory", read, 404);
    process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
    type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];
    const submit = async (command: Command) =>
      ownerMemoryReceipt.parse(await call(memory, "/product-memory", { action: "write", target, command }));
    const feedback = "  Keep my original human note on a duplicate URL. 📚  ";
    const text = "Reuse the source and preserve human notes.", reason = "Do not lose owner edits.";
    await submit({ action: "feedback", submissionId: "private-token", recordId: "note", eventId: "capture", expectedRevision: 0,
      text: feedback, reason: "Original feedback" });
    await submit({ action: "draft", kind: "decision", recordId: "rule", eventId: "draft", expectedRevision: 0,
      text, reason: "Handle duplicates", feedbackRecordId: "note", feedbackRevision: 1 });
    const accepted = await submit({ action: "accept", recordId: "rule", eventId: "accept", expectedRevision: 1,
      draftEventId: "draft", activeRevision: null, reason });
    assert.equal(accepted.revision, 2);
    const events = () => db.buildMemoryEvent.findMany({ orderBy: { position: "asc" } });
    const journal = await events();
    const scope = { projectId, subjectId: id, app: target.app };
    const scopes = [{ app: target.app, accepted: [{ kind: "decision", text, reason,
      citation: { ...scope, recordId: "rule", revision: 2 },
      feedback: { text: feedback, citation: { ...scope, recordId: "note", revision: 1 } } }], omitted: 0 }];
    assert.deepEqual(await brief(selection), { status: "found", scopes,
      subject: { ...selection, kind: "feature", scope: target.app, name: feature.name } });
    const alias = { alias: feature.name, app: target.app };
    assert.deepEqual(await call(link, "/product-link", alias), { kind: "review" });

    const rename = { ...review, revision: 2, name: "Import video", aliases: [feature.name], priorKeys: ["area:old-library"] };
    const current = { ...selection, revision: 3 };
    assert.deepEqual(await post(rename), { id, revision: 3 });
    await post(rename, 409);
    assert.deepEqual(await links(), original);
    assert.deepEqual(await events(), journal);
    const { productIdentity, ...saved } = nodeSpec.parse((await node(id)).spec);
    assert.deepEqual(saved, { ...feature, app: target.app, naming: "owner", coverage: "confirmed", name: rename.name });
    assert.deepEqual(productIdentity?.confirmations[0], nodeSpec.parse(first.spec).productIdentity?.confirmations[0]);
    assert.deepEqual(productIdentity?.confirmations.map(c => [c.actorId, c.previousName, c.aliases, c.priorKeys]),
      [["private-owner", undefined, [], []], ["private-owner", feature.name, rename.aliases, rename.priorKeys]]);

    await call(memory, "/product-memory", read, 409);
    const refreshed = ownerMemoryPage.parse(await call(memory, "/product-memory", { ...read, target: { ...target, nodeRevision: 3 } }));
    assert.equal(refreshed.items[2].current, true);
    assert.equal(refreshed.items[0].text, feedback);
    const destination = { kind: "subject", id, primaryArea: "Studio" };
    assert.deepEqual(await call(link, "/product-link", alias), destination);
    assert.deepEqual(await call(link, "/product-link", { hash: "#!subject/" + id }), destination);
    assert.deepEqual(await call(link, "/product-link", { hash: "#" + id }),
      { kind: "job", id, title: feature.name, state: "done" });
    assert.deepEqual(await call(link, "/product-link", { ...alias, app: "substo" }), { kind: "review" });
    const expected = { status: "found", scopes, subject: { ...current, kind: "feature", scope: target.app, name: rename.name } };
    for (const query of [current, alias, { app: target.app, priorKey: rename.priorKeys[0] }])
      assert.deepEqual(await brief(query), expected);
    for (const query of [selection, { ...current, app: "substo" as const }, { ...current, id: task }])
      assert.deepEqual(await brief(query), { status: "review", reason: "identity" });
    assert.deepEqual(await brief({ id: sibling, revision: 2, app: "substo" }), {
      status: "unknown", reason: "no-accepted-memory", scopes: [{ app: "substo", accepted: [], omitted: 0 }],
      subject: { id: sibling, revision: 2, app: "substo", scope: "substo", kind: "feature", name: feature.name },
    });
    await discuss(selection, 409);
    await discuss({ ...selection, id: sibling }, 409);
    const previous = await GET(new Request(build + "?talk=" + old.id, { headers }));
    assert.equal(previous.status, 200);
    const { plan } = await previous.json();
    assert.deepEqual(plan.subject, selection);
    assert.equal(plan.subjectReview, true);
    assert.deepEqual((await discuss(current)).plan.subject, current);
    assert.equal(await db.buildTalk.count(), 2);
    const map = await readProduct();
    assert.deepEqual(map.byJob, before.byJob);
    assert.deepEqual(map.featuresOfPage.get(page), [id]);

    // A later matching name within the same edition vetoes an alias lookup.
    // Selection by the reviewed ID still returns the exact same citations.
    const neighbor = "new-add-source";
    await db.buildNode.create({ data: { projectId, id: neighbor, spec: feature } });
    assert.deepEqual((await readProduct()).byJob, before.byJob);
    await post({ ...review, id: neighbor });
    assert.deepEqual((await readProduct()).byJob, before.byJob);
    assert.deepEqual(await call(link, "/product-link", alias), { kind: "review" });
    assert.deepEqual(await brief(alias), { status: "review", reason: "identity" });
    assert.deepEqual(await brief(current), expected);
    const other = ownerMemoryPage.parse(await call(memory, "/product-memory",
      { ...read, target: { ...target, subjectId: neighbor } }));
    assert.deepEqual(other.items, []);
    assert.deepEqual(await events(), journal);
    assert.deepEqual(await links(), original);
  });
});
