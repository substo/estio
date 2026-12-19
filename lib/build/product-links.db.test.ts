import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec, nodeSpec } from "./contract";
import { externalCommand, trackExternal } from "./external";
import { productHash, type ProductLinkQuery } from "./product-links";
import { projectForDatabaseOperator, projectIdOf } from "./project-access";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const feature = nodeSpec.parse({
  name: "Add source", purpose: "Import a video", intent: "Keep private notes", kind: "feature", app: "both",
  product: "studio", journey: "Paste a URL", observed: "Review pending", sourceRevision: "r1",
  sourceRefs: ["lib/video.ts"], coverage: "inferred", freshness: "unknown", checks: [],
});
const spec = jobSpec.parse({ title: "Private work", reason: "Synthetic", outcome: "Checked", nodeIds: [],
  scope: ["lib/private.ts"], acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review",
  taskType: "implementation", profileId: "auto", quality: 2, tools: ["git-read"], owner: "estio-build" });
const request = new Request("https://estio.co/dearbuild", { method: "POST",
  headers: { host: "estio.co", origin: "https://estio.co" } });
const unknown = { kind: "unknown" }, review = { kind: "review" };
const subject = (id: string) => ({ kind: "subject" as const, id });
const job = (id: string) => ({ kind: "job" as const, id });
const display = (id: string) => ({ kind: "display" as const, id });

test("resolve Product links in the authenticated pilot snapshot", { skip: !bin }, async t => {
  const { db, sql } = await buildTestDatabase(t, bin!);
  sql("-c", `CREATE TYPE "AuthRealm" AS ENUM ('estio','substo');
    CREATE TYPE "PlatformRole" AS ENUM ('STANDARD','PLATFORM_ADMIN');
    ALTER TABLE "User" ADD COLUMN "authRealm" "AuthRealm", ADD COLUMN "platformRole" "PlatformRole", ADD COLUMN "clerkId" text;
    INSERT INTO "User" VALUES ('private-operator','estio','PLATFORM_ADMIN','clerk'),('member','estio','STANDARD','other')`);

  // Simulate Next and Clerk request inputs only. Exercise the real host, realm, account and transaction checks.
  const session = { host: "estio.co", userId: "clerk", actor: null as object | null };
  function mockModule(name: string, exports: object) {
    const path = require.resolve(name), previous = require.cache[path];
    require.cache[path] = { exports } as NodeModule;
    t.after(() => { if (previous) require.cache[path] = previous; else delete require.cache[path]; });
  }
  mockModule("server-only", {});
  mockModule("next/headers", { headers: async () => new Headers({ host: session.host }) });
  mockModule("@clerk/nextjs/server", { auth: async () => session });

  const { resolveProductLink: resolve } = await import("./product-links.server");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const link = (hash: string, app: ProductLinkQuery["app"] = "estio") => resolve({ app, hash });
  const alias = (alias: string, app: ProductLinkQuery["app"] = "estio") => resolve({ app, alias });
  const add = (id: string, patch: object = {}) => db.buildNode.create({
    data: { projectId, id, spec: nodeSpec.parse({ ...feature, ...patch }) },
  });
  const base = { primaryArea: "Studio", app: "both" } as const;
  const create = (id: string) => ({ ...base, action: "confirm-feature" as const, id, revision: 1,
    name: "Add source", aliases: [] as string[], priorKeys: [] as string[] });

  await t.test("the gate precedes validation and clients cannot select a project or supply map evidence", async () => {
    const valid = { ...session };
    for (const change of [{ host: "substo.com" }, { actor: {} }, { userId: "" }, { userId: "other" }]) {
      Object.assign(session, valid, change);
      await assert.rejects(link("#!job/id"), /Operator required/);
      await assert.rejects(alias("Add source"), /Operator required/);
      await assert.rejects(link("#%"), /Operator required/);
    }
    Object.assign(session, valid);
    for (const patch of [{ projectId: "other" }, { projectId }, { actorId: "private-operator" },
      { generated: [] }, { alias: "A" }, { app: "both" }, { hash: "#!job/" }, { hash: "#%" }]) {
      await assert.rejects(resolve({ app: "estio", hash: "#id", ...patch } as ProductLinkQuery), /Invalid product link/);
    }
    assert.equal(await db.buildControl.count(), 0);
  });

  const external = await db.$transaction(tx => trackExternal(tx, project, externalCommand.parse({
    threadId: "00000000-0000-4000-8000-000000000001", key: "library", spec, note: "Private report", status: "working",
  })));
  const id = external.id;
  await add(id);
  await confirm(request, create(id));
  await t.test("a real external job wins the raw fragment even after leaving the latest 200", async () => {
    const raw = new URL(external.link, "https://estio.co").hash;
    assert.deepEqual(await link(raw), job(id));
    await db.buildJob.createMany({ data: Array.from({ length: 201 }, (_, n) => ({
      projectId, id: "recent-" + n, key: "recent-" + n, state: "done", spec,
      createdAt: new Date(Date.now() + n + 1000), approval: { nodes: [] },
      checkpoint: { story: { area: "Video library", concept: "Private story", updatedAt: "today" } },
    })) });
    const recent = await db.buildJob.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, take: 200 });
    assert.equal(recent.length, 200);
    assert.ok(!recent.some(row => row.id === id));
    for (const app of ["estio", "substo"] as const) {
      assert.deepEqual(await link(raw, app), job(id));
      assert.deepEqual(await link("#" + encodeURIComponent(id), app), job(id));
      assert.deepEqual(await link(productHash(job(id)), app), job(id));
      assert.deepEqual(await link(productHash(subject(id)), app), subject(id));
    }
    assert.deepEqual(await link("#!subject/recent-1"), unknown);
    assert.deepEqual(await link("#!job/missing"), unknown);
  });

  await t.test("only explicit approvals survive the rename and aliases stay in their edition", async () => {
    await confirm(request, { ...create(id), revision: 2, name: "Import video",
      aliases: ["Add videos"], priorKeys: ["area:old-library", "area:video-library"] });
    assert.deepEqual(await alias("Add source"), unknown);
    assert.deepEqual(await alias("Import video"), review);
    assert.deepEqual(await alias("Video library"), unknown);
    assert.deepEqual(await alias("lib/video.ts"), unknown);
    assert.deepEqual(await alias(" ADD   VIDEOS "), subject(id));
    assert.deepEqual(await link("#area:old-library", "substo"), subject(id));
    assert.deepEqual(await link("#area:video-library"), review);
    assert.deepEqual(await link("#" + id), job(id));
    await add("crm");
    await confirm(request, { ...create("crm"), app: "substo", primaryArea: "CRM", aliases: ["Add videos"] });
    assert.deepEqual(await alias("Add videos", "substo"), review);
    assert.deepEqual(await alias("Add videos", "estio"), subject(id));
    assert.deepEqual(await link("#crm"), unknown);
    assert.deepEqual(await link("#!subject/crm"), unknown);
    assert.deepEqual(await link("#crm", "substo"), subject("crm"));
    assert.deepEqual(await link("#!job/crm", "substo"), unknown);
  });

  const processId = newProcessId();
  await t.test("current entries, competing process keys and split processes cannot transfer ownership", async () => {
    await confirm(request, { ...base, action: "assign-process", id: processId, name: "Reload",
      app: "estio", purpose: "Reload sources", revision: 0, aliases: ["Update videos"], priorKeys: ["process:refresh"] });
    assert.deepEqual(await link("#process:refresh"), subject(processId));
    assert.deepEqual(await link("#process:reload"), review);
    assert.deepEqual(await alias("Update videos", "substo"), unknown);
    assert.deepEqual(await link("#" + processId, "substo"), unknown);
    await add("queue", { kind: "resource", sourceRefs: ["lib/queue/refresh.ts"] });
    assert.deepEqual(await link("#process:refresh"), review);
    assert.deepEqual(await link("#process:refresh", "substo"), display("process:refresh"));
    await add("cron", { kind: "resource", sourceRefs: ["app/api/cron/refresh/route.ts"] });
    assert.deepEqual(await link("#process:refresh"), review);
    assert.deepEqual(await link("#process:refresh", "substo"), review);
    assert.deepEqual(await link("#process:refresh:queue"), display("process:refresh:queue"));
    assert.deepEqual(await link(productHash(subject(processId))), subject(processId));
    await add("ordinary");
    assert.deepEqual(await link("#ordinary"), display("ordinary"));
    assert.deepEqual(await link("#!subject/ordinary"), unknown);
  });

  await t.test("exact display links never authorize a subject or steal a job", async () => {
    await add("library", { kind: "page", route: "/studio/library", sourceRefs: ["app/(main)/studio/library/page.tsx"] });
    const createdAt = new Date(Date.now() + 10000);
    await db.buildJob.createMany({ data: [
      { projectId, id: "solo", key: "another-key", createdAt, spec },
      { projectId, id: "screen", key: "screen", createdAt, spec: { ...spec, nodeIds: ["library"] } },
      { projectId, id: "job:solo", key: "raw", createdAt, spec },
      { projectId, id: "story", key: "story", createdAt, spec,
        checkpoint: { story: { area: "Fresh work", concept: "Hidden", updatedAt: "now" } } },
    ] });
    assert.deepEqual(await link("#page:library"), display("page:library"));
    assert.deepEqual(await link("#area:fresh-work"), display("area:fresh-work"));
    assert.deepEqual(await link("#!subject/area:fresh-work"), unknown);
    assert.deepEqual(await link("#another-key"), unknown);
    assert.deepEqual(await link("#job:solo"), job("job:solo"));
    assert.deepEqual(await link("#!job/solo"), job("solo"));
    await add("area:fresh-work", { name: "Separate feature" });
    assert.deepEqual(await link("#area:fresh-work"), review);
  });

  await t.test("revocation during the account recheck prevents the read", async () => {
    let pending!: Promise<void>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-operator'`;
      // The gate still sees the committed admin. The FOR SHARE recheck must block.
      pending = assert.rejects(link("#" + id), /40001|serializ|write conflict|Operator required/i);
      for (let i = 0; i < 100; i++) {
        const waits = await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Lookup did not wait for the account");
    });
    await pending;
    await assert.rejects(link("#" + id), /Operator required/);
    sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-operator'`);
  });

  await t.test("foreign jobs, nodes and keys cannot affect the pilot or enter a result", async () => {
    // Only the disposable copies admit a second project. Keep the migrated tables intact.
    sql("-c", "CREATE SCHEMA original");
    for (const name of ["BuildNode", "BuildJob", "BuildEdge"]) {
      sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
        CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL);
        INSERT INTO public."${name}" SELECT * FROM original."${name}"`);
    }
    await db.buildJob.createMany({ data: ["foreign", processId].map(id => ({
      projectId: "other", id, key: id, createdAt: new Date(Date.now() + 20000), spec, checkpoint: { story: { area: "Old library", concept: "Hidden", updatedAt: "now" } },
    })) });
    sql("-c", `INSERT INTO "BuildNode" (id, "projectId", revision, spec, "updatedAt")
      SELECT 'foreign', 'other', revision, spec, "updatedAt" FROM "BuildNode" WHERE id = 'crm'`);
    const before = await Promise.all([db.buildNode.findMany(), db.buildJob.findMany(), db.buildControl.findMany()]);
    assert.deepEqual(await link("#foreign", "substo"), unknown);
    assert.deepEqual(await link("#!job/foreign"), unknown);
    assert.deepEqual(await link("#!subject/foreign", "substo"), unknown);
    assert.deepEqual(await link("#" + processId), subject(processId));
    assert.deepEqual(await link("#area:old-library"), subject(id));
    assert.deepEqual(await Promise.all([db.buildNode.findMany(), db.buildJob.findMany(), db.buildControl.findMany()]), before);
  });

  await t.test("invalid confirmation history fails privately and cannot interfere with a direct job", async () => {
    sql("-c", `UPDATE "BuildNode" SET spec = jsonb_set(spec, '{productIdentity,confirmations,0,actorId}',
      '"private invalid actor"') WHERE id = 'crm'`);
    await assert.rejects(link("#crm", "substo"), { message: "Invalid stored product evidence" });
    assert.deepEqual(await link("#" + id, "substo"), job(id));
  });
});
