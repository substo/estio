import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PrismaClient } from "@prisma/client";
import { nodeSpec } from "./contract";
import { removedObservation } from "./pages";
import { projectForDatabaseOperator, projectIdOf } from "./project-access";
import { scanSources, type Scan } from "./scanner";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const project = projectForDatabaseOperator();
const projectId = projectIdOf(project);
const foreign = "other";
const scan = (head: string, sources: Record<string, string>) =>
  scanSources(head.repeat(40), Object.keys(sources), path => sources[path]);
const initial = scan("a", {
  "app/dearbuild/page.tsx": 'import "@/lib/old"',
  "app/new/page.tsx": 'import "@/lib/input"',
  "lib/old.ts": "",
  "lib/input.tsx": "",
  "lib/independent.ts": "",
});
const [page, next, old, input, independent] = initial.files;
const changed = scan("b", {
  [page.path]: 'import "@/lib/old"', // Lost target. The unchanged consumer needs the previous graph.
  [next.path]: 'import "@/lib/input"', // New .ts takes precedence over .tsx in the incoming graph.
  [input.path]: "",
  [independent.path]: "",
  "lib/input.ts": "",
});
const added = changed.files.at(-1)!;
const state = async (client: PrismaClient) => ({
  controls: await client.buildControl.findMany({ orderBy: [{ projectId: "asc" }, { id: "asc" }] }),
  nodes: await client.buildNode.findMany({ orderBy: [{ projectId: "asc" }, { id: "asc" }] }),
  edges: await client.buildEdge.findMany({ orderBy: [{ projectId: "asc" }, { id: "asc" }] }),
});

test("scanner identifiers remain compatible with existing inventory", () => {
  assert.equal(page.id, "file-b9f4b0df711f399598459160");
  assert.deepEqual(page.imports, [old.id]);
});

test("reconciliation binds the entire inventory to the trusted project", { skip: !bin }, async t => {
  const { db, sql, url } = await buildTestDatabase(t, bin!);
  const { reconcile, json } = await import("./store");

  await t.test("forged scope, selectors, arbitrary file IDs and invalid imports fail before bootstrap", async () => {
    await assert.rejects(reconcile({ ...project }, initial), /Invalid Build project/);
    const patch = (change: object) => ({ ...initial, files: [{ ...page, ...change }, ...initial.files.slice(1)] });
    for (const bad of [
      { ...initial, projectId }, patch({ projectId: foreign }), patch({ id: "feature-1" }),
      patch({ id: added.id }), patch({ path: "app/../page.tsx" }), patch({ imports: [added.id] }),
      patch({ imports: [old.id, old.id] }), patch({ id: next.id }), patch({ hash: "bad" }),
    ]) await assert.rejects(reconcile(project, bad as Scan));
    assert.deepEqual(await state(db), { nodes: [], controls: [], edges: [] });
  });

  await reconcile(project, initial);
  const template = nodeSpec.parse((await state(db)).nodes.find(n => n.id === page.id)!.spec);
  await t.test("a valid path ID cannot take over a different path, a feature or a rule", async () => {
    for (const patch of [{ sourceRefs: [old.path] }, { kind: "feature" }, { kind: "rule" }]) {
      await db.buildNode.update({ where: { id: page.id }, data: { spec: json({ ...template, ...patch }) } });
      const before = await state(db);
      await assert.rejects(reconcile(project, initial), /identity conflict/);
      assert.deepEqual(await state(db), before);
    }
    await db.buildNode.update({ where: { id: page.id }, data: { spec: template } });
    const unrelated = await db.buildNode.create({ data: { id: "file-manual", spec: { ...template, kind: "feature" } } });
    const before = await state(db);
    await assert.rejects(reconcile(project, { ...initial, files: [{ ...page, id: unrelated.id }, ...initial.files.slice(1)] }),
      /Invalid inventory file identity/);
    assert.deepEqual(await state(db), before);
    const newHead = { ...initial, head: "f".repeat(40) };
    assert.deepEqual(await reconcile(project, newHead), { head: newHead.head, changed: 0, affected: 0, renamed: 0 });
    const after = await state(db);
    assert.equal((after.controls[0].worker as { head: string }).head, newHead.head);
    assert.deepEqual(after.nodes, before.nodes);
    assert.deepEqual(after.edges, before.edges);
  });

  // Keep the migrated tables, constraints and pilot intact. Route only the transaction
  // to disposable schema copies that can represent otherwise impossible foreign data.
  const isolated = (test: TestContext, schema: string) => {
    const client = new PrismaClient({ datasourceUrl: url + "&schema=" + schema });
    const original = db.$transaction;
    test.after(async () => {
      db.$transaction = original;
      await client.$disconnect();
    });
    db.$transaction = client.$transaction.bind(client);
    return client;
  };
  await t.test("global control, node and edge collisions roll back the entire scan", async t => {
    sql("-c", `CREATE SCHEMA hostile;
      CREATE TABLE hostile."BuildControl" (LIKE public."BuildControl" INCLUDING ALL);
      CREATE TABLE hostile."BuildNode" (LIKE public."BuildNode" INCLUDING ALL);
      CREATE TABLE hostile."BuildEdge" (LIKE public."BuildEdge" INCLUDING ALL);`);
    const client = isolated(t, "hostile");
    const reject = async (payload: Scan, error: RegExp | { code: string }) => {
      const before = await state(client);
      await assert.rejects(reconcile(project, payload), error);
      assert.deepEqual(await state(client), before);
    };
    await client.buildControl.create({ data: { id: "build", projectId: foreign, worker: { private: true } } });
    await reject(initial, { code: "P2002" });
    await client.buildControl.deleteMany();
    await reconcile(project, initial);
    await client.buildNode.create({ data: { id: added.id, projectId: foreign, spec: template } });
    await reject(changed, { code: "P2002" });
    for (const [fromId, toId] of [[added.id, page.id], [page.id, added.id], ["missing", page.id], [page.id, "missing"]]) {
      const edge = await client.buildEdge.create({ data: { projectId, fromId, toId, kind: "uses", evidence: { source: "owner" } } });
      await reject(changed, /Invalid inventory edge/);
      await client.buildEdge.delete({ where: { id: edge.id } });
    }
    await client.buildNode.deleteMany({ where: { projectId: foreign } });
    // Conflict on the final insert, after tombstones, names, stale flags, control and deletes.
    await client.buildNode.update({ where: { id: page.id }, data: { spec: { ...template, name: "Old label" } } });
    await client.buildEdge.create({ data: { projectId: foreign, fromId: next.id, toId: added.id, kind: "uses",
      evidence: { source: "build-static-import" } } });
    await reject(changed, { code: "P2002" });
  });

  await t.test("overlapping IDs isolate names, old and new consumers, removals and broad invalidation", async t => {
    sql("-c", `CREATE SCHEMA overlap;
      CREATE TABLE overlap."BuildControl" (LIKE public."BuildControl" INCLUDING DEFAULTS, UNIQUE ("projectId", id));
      CREATE TABLE overlap."BuildNode" (LIKE public."BuildNode" INCLUDING DEFAULTS, UNIQUE ("projectId", id));
      CREATE TABLE overlap."BuildEdge" (LIKE public."BuildEdge" INCLUDING DEFAULTS,
        UNIQUE ("projectId", id), UNIQUE ("projectId", "fromId", "toId", kind));`);
    const client = isolated(t, "overlap");
    const key = (id: string) => ({ projectId_id: { id, projectId } });
    const read = async (id: string) => {
      const row = await client.buildNode.findUniqueOrThrow({ where: key(id) });
      return { ...row, spec: nodeSpec.parse(row.spec) };
    };
    const meta = { memory: ["keep"], daily: { enabled: false } };
    await client.buildControl.create({ data: { projectId, id: "build", worker: meta } });
    await reconcile(project, initial);
    for (const { id } of initial.files) {
      const { spec } = await read(id);
      const label = id === page.id ? { name: "Old label" } : id === next.id ? { name: next.path, naming: "owner" } : {};
      await client.buildNode.update({ where: key(id), data: { spec: json({
        ...spec, ...label, freshness: "verified", checks: ["Check"], evidenceRevision: spec.sourceRevision,
      }) } });
    }
    const local = await state(client);
    await client.buildControl.create({ data: { id: "build", projectId: foreign, worker: { private: true } } });
    await client.buildNode.createMany({ data: local.nodes.map(n => ({ ...n, projectId: foreign, spec: json(n.spec) })) });
    await client.buildEdge.createMany({ data: local.edges.map(e => ({ ...e, projectId: foreign, evidence: json(e.evidence) })) });
    await client.buildEdge.create({ data: { projectId: foreign, fromId: independent.id, toId: old.id, kind: "uses", evidence: { source: "owner" } } });
    const others = async () => {
      const { nodes, controls, edges } = await state(client);
      return [...nodes, ...controls, ...edges].filter(row => row.projectId === foreign);
    };
    const untouched = await others();
    const owner = await read(next.id);
    assert.deepEqual(await reconcile(project, initial), { head: initial.head, changed: 0, affected: 0, renamed: 1 });
    assert.equal((await read(page.id)).spec.name, "Workspace");
    assert.equal((await read(page.id)).spec.freshness, "verified");
    assert.deepEqual(await read(next.id), owner);
    assert.deepEqual(await others(), untouched);
    assert.deepEqual(await reconcile(project, changed), { head: changed.head, changed: 2, affected: 4 });
    assert.equal((await read(old.id)).spec.observed, removedObservation);
    assert.equal((await read(page.id)).spec.freshness, "stale");
    assert.equal((await read(next.id)).spec.freshness, "stale");
    assert.equal((await read(next.id)).spec.name, next.path);
    assert.equal((await read(independent.id)).spec.freshness, "verified");
    assert.equal((await read(input.id)).spec.freshness, "verified");
    const after = await state(client);
    const control = after.controls.find(c => c.projectId === projectId)!;
    assert.equal(control.paused, true);
    const { scannedAt, ...metadata } = control.worker as Record<string, unknown>;
    assert.ok(typeof scannedAt === "string" && Number.isFinite(Date.parse(scannedAt)));
    assert.deepEqual(metadata, { ...meta, head: changed.head });
    assert.deepEqual(after.edges.filter(e => e.projectId === projectId).map(e => [e.fromId, e.toId]), [[next.id, added.id]]);
    assert.deepEqual(await reconcile(project, changed), { head: changed.head, changed: 0, affected: 0, renamed: 0 });
    assert.deepEqual(await state(client), after);
    assert.deepEqual(await others(), untouched);

    const curated = await client.buildEdge.updateMany({ where: { projectId }, data: { evidence: { source: "owner" } } });
    assert.equal(curated.count, 1);
    const kept = (await state(client)).edges;
    const broad = scan("c", {
      [page.path]: 'import "@/lib/old"', [next.path]: 'import "@/lib/input"', [input.path]: 'import("./dynamic")',
      [independent.path]: "", [added.path]: "",
    });
    assert.deepEqual(await reconcile(project, broad), { head: broad.head, changed: 1, affected: 6 });
    assert.equal((await read(independent.id)).spec.freshness, "stale");
    assert.deepEqual((await state(client)).edges, kept);
    assert.deepEqual(await others(), untouched);
  });
  assert.equal(await db.buildProject.count(), 1);
  assert.equal(await db.buildProjectMember.count(), 0);
});
