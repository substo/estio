import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { jobSpec, nodeSpec } from "./contract";
import { matches, productMap } from "./features";
import { ownerIdentityReceipt, type OwnerIdentityRequest } from "./product-identity-api";
import { ownerMemoryPage } from "./product-memory-api";
import { scanSources, sourceFileId } from "./scanner";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const build = "https://estio.co/api/build";
const headers = { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" };
const request = (body: unknown, path = "/product-identity", extra = {}) =>
  new Request(build + path, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
const errors = { 400: "Invalid product identity request", 403: "Forbidden", 404: "Product identity disabled",
  409: "Product identity conflict", 503: "Product identity unavailable" };
const library = "app/(main)/studio/(tenant)/library/page.tsx", studio = "app/(main)/studio/(tenant)/page.tsx";
const platform = "app/(main)/dearbuild/page.tsx", old = "app/(main)/admin/platform/build/page.tsx";
const site = "app/(substo-site)/sites/[siteSlug]/page.tsx", unknown = "app/unassigned/page.tsx";
const make = (path = library, name = "Add source") => ({
  action: "create-feature-from-page", id: "feature-" + randomUUID(), pageId: sourceFileId(path), pageRevision: 1,
  name, purpose: "Keep original notes when adding a URL", primaryArea: "Studio", app: "estio",
} satisfies OwnerIdentityRequest);

test("describe a missing feature via the private identity handler on disposable PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-identity/route");
  const { GET } = await import("../../app/api/build/route");
  const { POST: memory } = await import("../../app/api/build/product-memory/route");
  const { reconcile, json } = await import("./store");
  for (const key of ["DEARBUILD_OWNER_IDENTITY_ENABLED", "DEARBUILD_OWNER_MEMORY_ENABLED"]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  async function check(response: Response, status: 200 | keyof typeof errors) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result = await response.json();
    if (status === 200) return ownerIdentityReceipt.parse(result);
    assert.deepEqual(result, { error: errors[status] });
  }
  const post = async (input: unknown, status: 200 | keyof typeof errors = 200) => check(await POST(request(input)), status);
  const node = (id: string) => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id } } });
  const state = async () => ({
    nodes: await db.buildNode.findMany({ orderBy: { id: "asc" } }), edges: await db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    control: await db.buildControl.findMany(), jobs: await db.buildJob.findMany(), talks: await db.buildTalk.findMany(),
    events: await db.buildMemoryEvent.findMany(),
  });
  const map = async () => {
    const response = await GET(new Request(build, { headers }));
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, /private-|productIdentity|confirmations|actorId|priorKeys|aliases|Owner described feature/);
    return productMap(JSON.parse(text));
  };
  const command = make(), { id, pageId } = command;
  const retired = "app/(main)/admin/contacts/page.tsx", slot = "app/(main)/studio/@panel/(.)test/page.tsx";
  const paths = [library, studio, platform, site, unknown, old, retired, slot, "lib/source.ts", "app/page.tsx", "app/api/cron/x/page.tsx"];
  const scan = (paths: string[], head = "a") => reconcile(admin.project,
    scanSources(head.repeat(40), paths, path => path === library ? 'import "@/lib/source"' : ""));
  await scan(paths);
  await t.test("disabled before body access, signed-in owner only and a strict creation contract", async () => {
    const before = await state();
    const req = request(command);
    await check(await POST(req), 404);
    assert.equal(req.bodyUsed, false);
    process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = "1";
    session.actor = {};
    await post(command, 403);
    session.actor = null;
    await check(await POST(request(command, undefined, { origin: "https://substo.com" })), 403);
    await check(await POST(request(command, "?projectId=other")), 400);
    for (const patch of [{ id: undefined }, { id: "feature-123" }, { id: "op-" + randomUUID() }, { pageId: id },
      { pageRevision: undefined }, { pageRevision: 0 }, { pageRevision: 1.5 }, { revision: 0 }, { projectId },
      { app: undefined }, { app: "any" }, { primaryArea: undefined }, { name: "" }, { purpose: " " },
      { purpose: "x".repeat(1001) }, { name: "\ud800" }, { purpose: "\0" }, { aliases: [] }, { priorKeys: [] },
      { edge: {} }, { sourceRefs: [] }, { actorId: "private-owner" }, { action: "confirm-feature" }])
      await post({ ...command, ...patch }, 400);
    assert.deepEqual(await state(), before);
  });

  const previous = { action: "assign-process", id: "op-" + randomUUID(), revision: 0, name: "Refresh",
    purpose: "Check sources", aliases: ["private-alias"], priorKeys: ["process:refresh"], primaryArea: "Studio", app: "both" };
  await post(previous);
  await db.buildJob.create({ data: { id: "story", key: "story", projectId, state: "done",
    spec: jobSpec.parse({ title: command.name, reason: "Synthetic", outcome: "Checked", nodeIds: [pageId],
      scope: [library], acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
      profileId: "fake", quality: 2, tools: ["git-read"], owner: "estio-build" }),
    checkpoint: { story: { area: command.name, concept: "Keep notes", updatedAt: new Date().toISOString() } } } });
  await db.buildTalk.create({ data: { id: "talk", projectId, title: command.name } });
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','other')`);
  await t.test("empty Library page to one confirmed idea, exact scoped link and owner memory read", async () => {
    const original = await map();
    assert.equal(original.featuresOfPage.has(pageId), false);
    const before = await state();
    const receipt = { id, revision: 1 };
    assert.deepEqual(await Promise.all([post(command), post(command)]), [receipt, receipt]);
    const after = await state();
    assert.deepEqual({ ...after, nodes: after.nodes.filter(n => n.id !== id), edges: after.edges.filter(e => e.toId !== id) }, before);
    const page = nodeSpec.parse((await node(pageId)).spec);
    assert.deepEqual(after.edges.filter(e => e.toId === id).map(({ id: _, ...e }) => e), [
      { projectId, fromId: pageId, toId: id, kind: "contains", evidence: { source: "Owner described feature",
        revision: `${pageId}:1:${page.sourceRevision}`, coverage: "confirmed" } },
    ]);
    const spec = nodeSpec.parse((await node(id)).spec);
    assert.deepEqual(spec, { name: command.name, purpose: command.purpose, intent: command.purpose, kind: "feature",
      naming: "owner", coverage: "confirmed", journey: "Not described", app: "estio", product: "studio",
      sourceRevision: "unobserved", observed: "No implementation evidence", freshness: "unknown", sourceRefs: [], checks: [],
      productIdentity: { version: 1, primaryArea: "Studio", confirmations: [{ revision: 1, actorId: "private-owner",
        at: spec.productIdentity!.confirmations[0].at, aliases: [], priorKeys: [] }] } });
    const product = await map(), item = product.byId.get(id)!;
    assert.equal(item.status, "idea");
    assert.equal(item.name, command.name);
    assert.deepEqual(item.areas, ["Studio"]);
    assert.deepEqual(item.jobIds, []);
    assert.deepEqual(item.pageIds, [pageId]);
    assert.deepEqual(product.featuresOfPage.get(pageId), [id]);
    assert.deepEqual(product.byJob, original.byJob);
    assert.ok(matches(item, { app: "estio" }) && !matches(item, { app: "substo" }));
    process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
    const target = { subjectId: id, kind: "feature", nodeRevision: 1, app: "estio" };
    const read = (app: string) => memory(request({ action: "read", target: { ...target, app } }, "/product-memory"));
    const response = await read("estio");
    assert.equal(response.status, 200);
    assert.deepEqual(ownerMemoryPage.parse(await response.json()), { target, items: [], related: [], nextPosition: null });
    assert.equal((await read("substo")).status, 409);
    assert.deepEqual(await post({ ...command, name: " Add source " }), receipt);
    for (const patch of [{ name: "Other" }, { purpose: "Other" }, { app: "both" }, { primaryArea: "CRM" },
      { pageId: sourceFileId(studio) }, { pageRevision: 2 }]) await post({ ...command, ...patch }, 409);
    session.userId = "other";
    await post(command, 409);
    session.userId = "clerk";
    assert.deepEqual(await state(), after);
  });

  const fresh = make(studio, "Compare notes");
  const pageKey = { projectId_id: { projectId, id: fresh.pageId } };
  const page = nodeSpec.parse((await node(fresh.pageId)).spec);
  const replace = (patch: object) => db.buildNode.update({ where: pageKey, data: { spec: json({ ...page, ...patch }) } });
  await t.test("only an unambiguous active scanner file and an applicable edition can establish scope", async () => {
    const before = await state();
    for (const path of [old, slot, unknown, "app/page.tsx", "app/api/cron/x/page.tsx", "lib/source.ts", "app/missing/page.tsx"])
      await post(make(path, "New feature"), 409);
    for (const app of ["substo", "both"]) await post({ ...make(platform, "New feature"), app }, 409);
    for (const app of ["estio", "both"]) await post({ ...make(site, "New feature"), app }, 409);
    await post({ ...fresh, pageRevision: 2 }, 409);
    assert.deepEqual(await state(), before);
    for (const patch of [{ app: "substo" }, { route: "/studio/other" }, { sourceRefs: [library] }, { sourceRefs: [studio, library] },
      { sourceRefs: ["app/studio/page.tsx"] }, { sourceRevision: "r1" }, { observed: "Not scanned" }, { kind: "resource" }]) {
      await replace(patch);
      await post(fresh, 409);
    }
    await replace({ app: "estio" });
    await post({ ...fresh, app: "both" }, 409);
    await replace({ app: "invalid" });
    await post(fresh, 503);
    await replace({});
    await db.buildNode.create({ data: { projectId, id: "second-page", spec: page } });
    await post(fresh, 409);
    await db.buildNode.delete({ where: { projectId_id: { projectId, id: "second-page" } } });
    assert.equal(await db.buildNode.count({ where: { id: fresh.id } }), 0);
    await scan(paths.filter(path => path !== old && path !== retired), "b");
    for (const path of [old, retired]) {
      const removed = make(path, "Moved");
      await post(removed, 409);
      await post({ ...removed, pageRevision: (await node(removed.pageId)).revision }, 409);
    }
    await post({ ...make(site, "Browse posts"), app: "substo", primaryArea: "Website" });
    await post({ ...make(platform, "Select a project"), primaryArea: "Platform" });
  });

  await t.test("overlapping names, approved aliases, unmanaged links and existing assignments require review", async () => {
    const edit = { action: "confirm-feature", id, revision: 1, name: "Import source", primaryArea: "Studio",
      app: "estio", aliases: [command.name], priorKeys: ["area:old"] };
    await post(edit);
    const raw = { ...page, name: "Older feature", kind: "feature", app: "both" };
    await db.buildNode.create({ data: { id: "older", projectId, spec: raw } });
    const before = await state();
    await post(command, 409);
    for (const name of ["  IMPORT   source ", "Add-source", "older FEATURE", "PRIVATE-alias"])
      await post({ ...fresh, name, primaryArea: "CRM" }, 409);
    await post({ ...fresh, name: "Add source", app: "both" }, 409);
    await post(make(library, "A different name"), 409);
    assert.deepEqual(await state(), before);
    const data = { projectId, kind: "contains", fromId: fresh.pageId, toId: "older",
      evidence: { source: "Prior owner", revision: "r0", coverage: "confirmed" } };
    for (const edge of [data, { ...data, fromId: "older", toId: fresh.pageId }]) {
      const row = await db.buildEdge.create({ data: edge });
      const snapshot = await state();
      await post(fresh, 409);
      assert.deepEqual(await state(), snapshot);
      await db.buildEdge.delete({ where: { id: row.id } });
    }
    const sibling = { ...make(library), app: "substo" };
    await post(sibling);
    const product = await map();
    assert.deepEqual(product.featuresOfPage.get(pageId), [id, sibling.id].sort());
    assert.equal(product.byId.get(sibling.id)?.app, "substo");
    assert.deepEqual(await node(id), before.nodes.find(n => n.id === id));
  });

  await t.test("revocation during a database wait and an error between inserts roll back every row", async () => {
    const before = await state();
    async function blocked(lock: (tx: Prisma.TransactionClient) => Promise<unknown>) {
      let pending!: Promise<Response>;
      await db.$transaction(async tx => {
        await lock(tx);
        pending = POST(request(fresh));
        for (let i = 0; i < 200; i++) {
          const waits = await tx.$queryRaw<unknown[]>`
            SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
          if (waits.length) {
            await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'old' WHERE id = 'private-owner'`;
            await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'clerk' WHERE id = 'other'`;
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Expected a PostgreSQL lock wait");
      });
      await check(await pending, 403);
      sql("-c", `UPDATE "User" SET "clerkId" = 'other' WHERE id = 'other';
        UPDATE "User" SET "clerkId" = 'clerk' WHERE id = 'private-owner'`);
      assert.deepEqual(await state(), before);
    }
    await blocked(tx => tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${fresh.pageId} FOR UPDATE`);
    await blocked(tx => tx.$executeRaw`LOCK TABLE "BuildEdge" IN SHARE MODE`);
    sql("-c", `CREATE FUNCTION refuse_link() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF EXISTS (SELECT FROM "BuildNode" WHERE id = NEW."toId") THEN
        RAISE EXCEPTION 'private-failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_edge BEFORE INSERT ON "BuildEdge" FOR EACH ROW EXECUTE FUNCTION refuse_link()`);
    await post(fresh, 503);
    sql("-c", 'DROP TRIGGER reject_edge ON "BuildEdge"');
    assert.deepEqual(await state(), before);
  });

  await t.test("one competing intent wins, the page draft stays intact and incomplete retries never repair the link", async () => {
    const draft = { purpose: "Draft", journey: "Inspect", at: "today", from: "private-review",
      features: [{ name: "Suggested", purpose: "Pending", journey: "Pending" }] };
    await replace({ draft });
    const before = await state();
    await post({ ...fresh, name: "Suggested" }, 409);
    const choices = [fresh, make(studio, "COMPARE  NOTES")].map(c => ({ ...c, app: "both" }));
    const responses = await Promise.all(choices.map(c => POST(request(c))));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const winner = choices[responses.findIndex(r => r.status === 200)];
    const after = await state();
    assert.deepEqual({ ...after, nodes: after.nodes.filter(n => n.id !== winner.id),
      edges: after.edges.filter(e => e.toId !== winner.id) }, before);
    assert.equal((await map()).byId.get(winner.id)?.app, "both");
    await post(winner);
    await db.buildNode.update({ where: pageKey, data: { revision: { increment: 1 } } });
    await post(winner, 409);
    await post({ ...winner, pageRevision: 2 }, 409);
    await db.buildNode.update({ where: pageKey, data: { revision: 1 } });
    await db.buildEdge.updateMany({ where: { toId: winner.id }, data: { evidence: { source: "Other", revision: "r2", coverage: "confirmed" } } });
    await post(winner, 409);
    await db.buildEdge.deleteMany({ where: { toId: winner.id } });
    const broken = await state();
    await post(winner, 409);
    assert.deepEqual(await state(), broken);
  });

  await t.test("scoped lookups cannot claim foreign records, broken links or dangling work", async () => {
    // Use copies without foreign keys. Keep the migrated tables and pilot constraints.
    sql("-c", "CREATE SCHEMA original");
    for (const name of ["BuildNode", "BuildEdge"]) {
      sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
        CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL);
        INSERT INTO public."${name}" SELECT * FROM original."${name}"`);
    }
    const collision = make(studio, "Other intent");
    const foreign = { projectId: "other" };
    await db.buildNode.create({ data: { ...foreign, id: collision.id, spec: json({ ...page, kind: "feature" }) } });
    const foreignPage = make("app/(main)/studio/select/page.tsx", "Foreign page");
    await db.buildNode.create({ data: { ...foreign, id: foreignPage.pageId, spec: json({ ...page,
      sourceRefs: ["app/(main)/studio/select/page.tsx"], route: "/studio/select" }) } });
    const before = await state();
    await post(foreignPage, 409);
    await post(collision, 409);
    assert.deepEqual(await state(), before);
    const attempt = make(studio, "New label");
    await db.buildJob.update({ where: { id: "story" }, data: { spec: { nodeIds: [attempt.id] } } });
    await post(attempt, 409);
    const approved = make(studio, "Prior approval");
    await db.buildJob.update({ where: { id: "story" }, data: { approval: { nodes: [{ id: approved.id, revision: 1 }] } } });
    await post(approved, 409);
    const talk = make(studio, "Talk selection");
    await db.buildTalk.update({ where: { id: "talk" }, data: { plan: { subject: { id: talk.id } } } });
    await post(talk, 409);
    await db.buildEdge.create({ data: { projectId, fromId: collision.pageId, toId: collision.id, kind: "contains",
      evidence: { source: "Foreign endpoint", revision: "r1", coverage: "confirmed" } } });
    const damaged = await state();
    await post(make(studio, "Different"), 409);
    assert.deepEqual(await state(), damaged);
  });
});
