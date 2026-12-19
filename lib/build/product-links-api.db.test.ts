import assert from "node:assert/strict";
import test from "node:test";
import { autoArchive } from "./conversations";
import { planKey } from "./talk-policy";
import { jobSpec, nodeSpec, proposalDraft } from "./contract";
import { externalCommand, trackExternal } from "./external";
import { productHash, productLinkResult } from "./product-links";
import { projectIdOf } from "./project-access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const url = "https://estio.co/api/build/product-link";
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: BodyInit, extra: Record<string, string> = {}, query = "") =>
  new Request(url + query, { method: "POST", headers: { ...headers, ...extra }, body, duplex: "half" } as RequestInit);
const spec = jobSpec.parse({ title: "Import video", reason: "private-reason", outcome: "private-outcome",
  scope: ["lib/private-file.ts"], acceptance: ["private-check"], baseRevision: "a".repeat(40), endpoint: "review",
  taskType: "implementation", profileId: "auto", nodeIds: [], quality: 2, tools: ["git-read"], owner: "estio-build" });
const feature = nodeSpec.parse({ name: "Library", kind: "feature", app: "both", product: "studio", purpose: "Import",
  journey: "Add", intent: "Keep notes", observed: "Review", sourceRefs: [], sourceRevision: "r1", checks: [],
  coverage: "inferred", freshness: "unknown" });
const unknown = { kind: "unknown" }, review = { kind: "review" }, choose = { kind: "choose-app" };
const subject = (id: string) => ({ kind: "subject", id, primaryArea: "Studio" });
const job = (id: string, state: string) => ({ kind: "job", id, title: spec.title, state });

test("private read-only Product link POST", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-owner");
  const { project } = admin, projectId = projectIdOf(project);
  const { POST } = await import("../../app/api/build/product-link/route");
  const { confirmProductIdentity: confirm } = await import("./product-identity-store");
  const { readProductLink } = await import("./product-links.server");
  const { snapshot } = await import("./store");
  const errors = { 400: "Invalid product link", 403: "Forbidden", 503: "Product link unavailable" };
  async function send(req: Request, status: 200 | keyof typeof errors = 200) {
    const response = await POST(req);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.status, status);
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /private-|scope|approval|checkpoint|lease|actor|transcript|projectId|priorKeys/);
    if (status !== 200) assert.deepEqual(data, { error: errors[status] });
    else assert.deepEqual(productLinkResult.parse(data), data);
    return data;
  }
  const post = (body: unknown, status?: Parameters<typeof send>[1]) => send(request(JSON.stringify(body)), status);

  await t.test("gate and exact first-party origin precede all body reads", async () => {
    sql("-c", `INSERT INTO "User" VALUES ('member','estio','STANDARD','member')`);
    const original = { ...session };
    for (const patch of [{ host: "substo.com" }, { host: "tenant.example" }, { actor: {} }, { userId: "" }, { userId: "member" }]) {
      Object.assign(session, original, patch);
      const req = request("{");
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    Object.assign(session, original);
    const disallowed: Record<string, string>[] = [
      { origin: "" }, { origin: "https://substo.com" }, { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" }, { origin: "https://other.example", "x-forwarded-host": "other.example" },
    ];
    for (const patch of disallowed) {
      const req = request("{", patch);
      await send(req, 403);
      assert.equal(req.bodyUsed, false);
    }
    await assert.rejects(readProductLink({ ...admin }, { hash: "#id" }), /Operator required/);
  });

  await t.test("reject selectors, malformed bytes and undeclared streamed overflow", async () => {
    const valid = '{"hash":"#missing"}';
    for (const req of [request(valid, {}, "?project_id=x"), request(valid, {}, "?hash=x"),
      request(valid, { "x-dearbuild-project": "other" }), request(valid, { "content-length": "5000" }),
      request(valid, { "content-type": "text/plain" }), request(""), request("{"), request(new Uint8Array([0xff])),
      request('{"hash":"#id","projectId":"private-other","projectId":null}')]) await send(req, 400);
    for (const body of [null, [], {}, { projectId, hash: "#id" }, { hash: "#id", alias: "A" },
      { hash: "#%zz" }, { hash: "#x%253Ay" }, { hash: "#!job/" }, { alias: " " }, { alias: "x".repeat(161) },
      { hash: "#id", app: null }, { hash: "#id", app: "both" }, { hash: "#id", actor: admin }]) await post(body, 400);
    const bytes = new TextEncoder().encode(valid.padEnd(4096));
    assert.deepEqual(await send(request(bytes)), unknown);
    let cancelled = false;
    await send(request(new ReadableStream({
      start(c) { c.enqueue(bytes); c.enqueue(new Uint8Array([32])); }, cancel() { cancelled = true; },
    })), 400);
    assert.equal(cancelled, true);
    assert.equal(await db.buildControl.count(), 0);
  });

  async function add(id: string, app: "estio" | "substo" | "both", aliases: string[], priorKeys: string[]) {
    await db.buildNode.create({ data: { projectId, id, spec: feature } });
    await confirm(request("{}"), { action: "confirm-feature", id, app, name: "Library", revision: 1,
      primaryArea: "Studio", aliases, priorKeys });
  }
  const external = await db.$transaction(tx => trackExternal(tx, project, externalCommand.parse({
    key: "library", threadId: "00000000-0000-4000-8000-000000000001", spec, note: "private-report", status: "working",
  })));
  const id = external.id, raw = new URL(external.link, url).hash;
  await add(id, "both", ["Add videos"], ["area:old-library", "area:current"]);
  await add("east", "estio", ["Add source", "Upload"], ["area:old"]);
  await add("west", "substo", ["Add source"], ["area:old"]);

  await t.test("unfiltered lookups combine concrete editions without guessing or matching similar names", async () => {
    for (const query of [{ alias: " ADD   VIDEOS " }, { hash: "#area:old-library" }, { hash: "#!subject/" + id }])
      assert.deepEqual(await post(query), subject(id));
    for (const query of [{ alias: "Add source" }, { hash: "#area:old" }]) {
      assert.deepEqual(await post(query), choose);
      assert.deepEqual(await post({ ...query, app: "estio" }), subject("east"));
      assert.deepEqual(await post({ ...query, app: "substo" }), subject("west"));
    }
    assert.deepEqual(await post({ hash: "#east" }), subject("east"));
    assert.deepEqual(await post({ alias: "Upload" }), subject("east"));
    assert.deepEqual(await post({ alias: "Upload", app: "substo" }), unknown);
    assert.deepEqual(await post({ alias: "Library" }), review);
    assert.deepEqual(await post({ alias: "Upload video" }), unknown);
    assert.deepEqual(await post({ hash: "#!job/east" }), unknown);
    await add("another", "substo", ["Add videos"], []);
    assert.deepEqual(await post({ alias: "Add videos", app: "substo" }), review);
    assert.deepEqual(await post({ alias: "Add videos" }), choose);
  });

  await t.test("raw and typed jobs survive collisions, dropped work and 201 newer records without writes", async () => {
    const key = planKey("private-talk", "r", 0);
    const plan = { runId: "r", items: [proposalDraft.parse(spec)], started: [key], at: "now" };
    await db.buildTalk.create({ data: { projectId, id: "private-talk", title: "private-title",
      messages: [{ text: "private-transcript" }], plan } });
    const details = { projectId, spec: { ...spec, nodeIds: ["east"] }, approval: { nodes: [{ id: "west" }],
      spec: { nodeIds: [id] }, actor: "private-actor" }, checkpoint: { talkId: "private-talk", result: "private-result" },
      workerId: "private-worker", attempt: { profile: "private-profile" } };
    const legacy = "cly1legacyabcd12345678901";
    await db.buildJob.createMany({ data: [
      { ...details, id: legacy, key, state: "done" },
      { ...details, id: "job:old", key: "different", state: "revoked", leaseToken: "private-lease", leaseUntil: new Date() },
    ] });
    assert.ok(autoArchive({ state: "idle", plan }, await db.buildJob.findMany({ where: { projectId, key } })));
    const time = Date.now() + 1000;
    await db.buildJob.createMany({ data: Array.from({ length: 201 }, (_, n) => ({
      projectId, spec, id: "new-" + n, key: "new-" + n, state: "done", createdAt: new Date(time + n),
      checkpoint: { story: { area: n === 200 ? "Current" : "Another area", concept: "private-concept", updatedAt: "now" } },
    })) });
    const orderBy = { id: "asc" } as const;
    const before = () => Promise.all([db.buildTalk.findMany({ orderBy }), db.buildJob.findMany({ orderBy }),
      db.buildControl.findMany({ orderBy }), db.buildNode.findMany({ orderBy }), db.buildEdge.findMany({ orderBy })]);
    const records = await before();
    const view = await snapshot(project);
    assert.equal(view.jobs.length, 200);
    assert.ok(view.jobs.every(row => row.id.startsWith("new-")));
    for (const app of [undefined, "estio", "substo"]) {
      for (const hash of [raw, "#" + encodeURIComponent(id), productHash({ kind: "job", id })])
        assert.deepEqual(await post({ hash, app }), job(id, "external-working"));
      assert.deepEqual(await post({ hash: "#!subject/" + id, app }), subject(id));
      assert.deepEqual(await post({ hash: "#" + legacy, app }), job(legacy, "done"));
      assert.deepEqual(await post({ hash: "#job:old", app }), job("job:old", "revoked"));
      assert.deepEqual(await post({ hash: "#!job/job:old", app }), job("job:old", "revoked"));
    }
    assert.deepEqual(await post({ hash: "#different" }), unknown);
    assert.deepEqual(await post({ hash: "#area:current" }), review);
    assert.deepEqual(await post({ hash: "#area:another-area" }), { kind: "display", id: "area:another-area" });
    assert.deepEqual(await post({ hash: "#!subject/area:another-area" }), unknown);
    assert.deepEqual(await before(), records);
  });

  await t.test("a new administrator with the same Clerk ID cannot replace the original during body read", async () => {
    let release!: (data: Uint8Array) => void;
    const req = request(new ReadableStream<Uint8Array>({
      start(c) { release = data => { c.enqueue(data); c.close(); }; },
    }));
    const pending = send(req, 403);
    for (let i = 0; i < 100 && !req.bodyUsed; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(req.bodyUsed);
    sql("-c", `UPDATE "User" SET "clerkId" = 'previous' WHERE id = 'private-owner';
      INSERT INTO "User" VALUES ('replacement','estio','PLATFORM_ADMIN','clerk')`);
    release(new TextEncoder().encode(JSON.stringify({ hash: raw })));
    await pending;
    sql("-c", `DELETE FROM "User" WHERE id = 'replacement'; UPDATE "User" SET "clerkId" = 'clerk' WHERE id = 'private-owner'`);
  });

  for (const [role, status] of [["PLATFORM_ADMIN", 503], ["STANDARD", 403]] as const) {
    await t.test(`serialization conflict keeps the original actor, returns ${status} and never retries the lookup`, async () => {
      let pending!: Promise<unknown>;
      await db.$transaction(async tx => {
        await tx.$executeRaw`UPDATE "User" SET "platformRole" = ${role}::"PlatformRole" WHERE id = 'private-owner'`;
        pending = post({ hash: raw }, status);
        for (let i = 0; i < 100; i++) {
          const waits = await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
          if (waits.length) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Lookup did not wait for account update");
      });
      await pending;
      await post({ hash: raw }, status === 403 ? 403 : 200);
      sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-owner'`);
    });
  }

  await t.test("foreign and broken references never fall through to a colliding subject or summary", async () => {
    // Preserve the migrated tables. Only disposable copies admit a second project.
    sql("-c", "CREATE SCHEMA original");
    for (const name of ["BuildJob", "BuildNode", "BuildEdge", "BuildTalk"]) {
      sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
        CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL);
        INSERT INTO public."${name}" SELECT * FROM original."${name}"`);
    }
    const other = { projectId: "other", id: "foreign" };
    await db.buildNode.create({ data: { ...other, spec: feature } });
    await db.buildTalk.create({ data: { ...other, title: "private-title" } });
    await db.buildJob.createMany({ data: ["foreign", "east"].map(id => ({
      ...other, id, key: id, spec: { ...spec, title: "private-foreign" },
    })) });
    for (const hash of ["#foreign", "#!job/foreign", "#!job/east", "#!subject/foreign"]) assert.deepEqual(await post({ hash }), unknown);
    assert.deepEqual(await post({ hash: "#east" }), subject("east"));
    for (const patch of [
      { spec: { ...spec, nodeIds: ["missing"] } }, { spec: { ...spec, nodeIds: ["foreign"] } },
      { approval: { nodes: [{ id: "foreign" }] } }, { approval: { spec: { nodeIds: ["foreign"] } } },
      { approval: { nodes: [{ id: 1 }] } }, { checkpoint: { talkId: "foreign" } }, { checkpoint: { talkId: 1 } },
      { key: "talk-missing-12345678-0" }, { key: "talk-foreign-12345678-0", checkpoint: { talkId: "private-talk" } },
      { spec: { ...spec, scope: [] } }, { state: "private-unrecognized-state" },
    ]) {
      await db.buildJob.update({ where: { id }, data: { spec, state: "done", key: id, approval: {}, checkpoint: {}, ...patch } });
      for (const hash of [raw, "#!job/" + id]) await post({ hash }, 503);
      assert.deepEqual(await post({ hash: "#!subject/" + id }), subject(id));
    }
    await db.buildJob.update({ where: { id }, data: { state: "done" } });
    sql("-c", `UPDATE "BuildNode" SET revision = 1 WHERE id = 'west'`);
    await post({ hash: "#area:old" }, 503);
    await post({ alias: "Add source" }, 503);
    assert.deepEqual(await post({ alias: "Add source", app: "estio" }), subject("east"));
    assert.deepEqual(await post({ hash: raw }), job(id, "done"));
  });
});
