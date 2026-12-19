import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import { jobSpec, nodeSpec, undescribed } from "./contract";
import { activePage, removedObservation } from "./pages";
import { productMap } from "./features";
import { scanSources } from "./scanner";

// Opt in with the directory of PostgreSQL 17 tools. Never connect to a supplied database.
const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("persisted pre-move map, identical scans, daily admission and restoration", { skip: !bin }, async t => {
  assert.equal(globalThis.prisma, undefined, "Run this fixture in a fresh test process");
  const dir = mkdtempSync("/tmp/dearbuild-pages-");
  const pg = (cmd: string, ...args: string[]) => execFileSync(`${bin}/${cmd}`, args, { env: { LC_ALL: "C", PATH: process.env.PATH } });
  let started = false;
  let disconnect: (() => Promise<void>) | undefined;
  t.after(async () => {
    await disconnect?.();
    if (started) pg("pg_ctl", "-D", dir + "/db", "-m", "immediate", "-w", "stop");
    rmSync(dir, { recursive: true, force: true });
  });
  pg("initdb", "-D", dir + "/db", "--username=fixture", "--encoding=UTF8", "--no-locale", "--auth=trust");
  pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55439`, "-w", "start");
  started = true;
  const sql = (...args: string[]) => pg("psql", "-X", "-h", dir, "-p", "55439", "-U", "fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args);
  sql("-c", 'CREATE TABLE "User" (id text PRIMARY KEY)');
  for (const migration of ["20261103120000_build_workspace", "20261104120000_build_talk", "20261219311000_dearbuild_project_foundation"]) {
    sql("-f", `prisma/migrations/${migration}/migration.sql`);
  }
  process.env.DATABASE_URL = process.env.DIRECT_URL = `postgresql://fixture@127.0.0.1:55439/postgres?host=${encodeURIComponent(dir)}`;
  process.env.BUILD_RELEASE_MANIFEST = dir + "/absent";
  const { default: db } = await import("../db");
  disconnect = () => db.$disconnect();
  const { reconcile, worker, snapshot, json } = await import("./store");
  const old = "app/(main)/admin/platform/build", current = "app/(main)/dearbuild";
  const files = (root: string) => [root + "/page.tsx", root + "/design/page.tsx", "lib/common.ts"];
  const scan = (head: string, paths: string[]) => scanSources(head.repeat(40), paths, path => path.startsWith("app/") ? 'import "@/lib/common"' : "");
  const first = scan("a", [...files(old), "app/unrelated/page.tsx"]);
  const second = scan("b", files(current));
  const [build, design, common, missing] = first.files, [workspace, form] = second.files;
  const read = async (id: string) => {
    const n = await db.buildNode.findUniqueOrThrow({ where: { id } });
    return { ...n, spec: nodeSpec.parse(n.spec) };
  };
  const save = async (id: string, patch: object) => db.buildNode.update({ where: { id }, data: {
    spec: json(nodeSpec.parse({ ...(await read(id)).spec, ...patch })), revision: { increment: 1 },
  } });
  const curatedEdges = (data: { edges: { evidence: unknown }[] }) =>
    data.edges.filter(e => (e.evidence as { source: string }).source === "owner");
  const state = async () => {
    const data = await snapshot();
    const nodes = data.nodes.map(n => ({ ...n, spec: nodeSpec.parse(n.spec) }));
    const jobs = data.jobs.map(j => ({ ...j, spec: jobSpec.parse(j.spec), updatedAt: j.updatedAt.toISOString() }));
    return { nodes, jobs, edges: data.edges.sort((a, b) => a.id.localeCompare(b.id)) };
  };
  assert.equal((await reconcile(first)).changed, 4);
  const original = (await read(build.id)).spec;
  await save(build.id, { name: "Team workshop", naming: "owner", purpose: "Plan", intent: "Keep decisions",
    freshness: "verified", checks: ["Historical check"], evidenceRevision: original.sourceRevision, coverage: "confirmed" });
  const watch = { status: "watching", latest: "second", seen: "first", checkable: true, url: "https://example.test/" };
  await db.buildNode.createMany({ data: [
    { id: "feature-old", spec: json({ ...original, kind: "feature", name: "Old feature" }) },
    { id: "rule-old", spec: json({ ...original, kind: "rule", name: "Old rule" }) },
    { id: "watch-old", spec: json({ ...original, kind: "reference", name: "Reference", watch }) },
  ] });
  const link = (fromId: string, toId: string, kind: string) => ({ fromId, toId, kind, evidence: { source: "owner", revision: "a", coverage: "confirmed" } });
  await db.buildEdge.createMany({ data: [link(build.id, "feature-old", "contains"), link(build.id, "rule-old", "governed-by"), link("feature-old", common.id, "uses"), link("watch-old", design.id, "inspires")] });
  const historical = jobSpec.parse({ title: "Plan", outcome: "Keep work", reason: "Test", scope: [build.path], nodeIds: [build.id],
    acceptance: ["Inspect"], baseRevision: first.head, endpoint: "review", taskType: "review", profileId: "test", quality: 2, tools: ["git-read"], owner: "estio-build" });
  const work = await db.buildJob.create({ data: { key: "history", state: "done", spec: historical,
    approval: { actor: "owner", nodes: [{ id: build.id, revision: 2 }] }, checkpoint: { result: { text: "Decisions: keep the ledger" } } } });
  const before = await state();
  assert.equal(before.nodes.filter(activePage).length, 3);
  assert.equal((await reconcile(second)).changed, 5);
  const moved = await state();
  assert.deepEqual(moved.nodes.filter(activePage).map(n => n.id).sort(), [workspace.id, form.id].sort());
  assert.deepEqual(moved.jobs, before.jobs);
  assert.equal((moved.jobs[0].checkpoint as { result?: { decisions?: string } }).result?.decisions, "keep the ledger");
  assert.deepEqual(await db.buildJob.findUnique({ where: { id: work.id } }), work);
  assert.deepEqual(curatedEdges(moved), curatedEdges(before));
  assert.deepEqual((await read(build.id)).spec, { ...before.nodes.find(n => n.id === build.id)!.spec, observed: removedObservation, freshness: "stale" });
  assert.equal((await read(workspace.id)).spec.purpose, undescribed);
  assert.equal((await read(workspace.id)).spec.evidenceRevision, undefined);
  const map = productMap(moved);
  assert.deepEqual(map.history.get(workspace.id), { previousId: build.id, entryIds: ["feature-old", "job:" + work.id] });
  assert.equal(map.history.get(form.id)?.previousId, design.id);
  assert.equal(map.featuresOfPage.size, 0);
  assert.deepEqual(await reconcile(second), { head: second.head, changed: 0, affected: 0, renamed: 0 });
  assert.deepEqual(await state(), moved);

  // Every remaining active page has verified evidence. The retired watch, blank and stale
  // records must neither dispatch nor consume the standing grant or watch update.
  for (const f of [workspace, form]) await save(f.id, { purpose: "Recorded", freshness: "verified", checks: ["Check"], evidenceRevision: (await read(f.id)).spec.sourceRevision });
  const profile = { id: "test", enabled: true, provider: "fake", account: "test", model: "fake", billing: "subscription", options: {}, quotaBucket: "test",
    taskTypes: ["review"], tools: ["git-read"], dataScope: "estio-repository", quality: 2, concurrency: 1, maxAttempts: 1, fallbacks: [] };
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 19, 12) });
  const daily = { enabled: true, actor: "owner", profileId: "test", grantId: "grant", policyRevision: 1, lastNodeId: missing.id };
  const control = () => db.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  await db.buildControl.update({ where: { id: "build" }, data: { paused: false, profiles: [profile], worker: json({
    ...(await control()).worker as object, daily, usage: { test: { remaining: 90, windows: [], at: new Date().toISOString() } },
  }) } });
  const nextDay = async () => {
    t.mock.timers.tick(86_400_000);
    await worker({ action: "usage", workerId: "fixture", usage: { test: { remaining: 90, windows: [], at: new Date().toISOString() } } });
  };
  const claim = () => worker({ action: "claim", workerId: "fixture", review: true });
  assert.deepEqual(await claim(), { job: null });
  assert.deepEqual(((await control()).worker as { daily: unknown }).daily, daily);
  assert.deepEqual((await read("watch-old")).spec.watch, watch);
  assert.equal(await db.buildJob.count(), 1);
  const priorApproval = { standingGrantId: "grant", revision: 1, policyRevision: 1, nodes: [{ id: build.id, revision: (await read(build.id)).revision }] };
  await db.buildJob.create({ data: { key: "previous-daily", state: "approved", approval: priorApproval, spec: historical } });
  assert.deepEqual(await claim(), { job: null });
  const blocked = await db.buildJob.findUniqueOrThrow({ where: { key: "previous-daily" } });
  assert.equal(blocked.state, "blocked-stale-approval");
  assert.deepEqual(blocked.approval, priorApproval);

  // An active second link still works. Repeating inventory cannot queue it a second time.
  await db.buildEdge.create({ data: link("watch-old", form.id, "inspires") });
  const curated = curatedEdges(await state());
  const expectReview = async (target: typeof form, reason: string) => {
    const result = await claim();
    assert.ok("job" in result && result.job);
    const spec = jobSpec.parse(result.job.spec);
    assert.deepEqual(spec.nodeIds, [target.id]);
    assert.deepEqual(spec.scope, [target.path]);
    assert.ok(spec.title.startsWith("Daily " + reason + " review"));
    await db.buildJob.update({ where: { id: result.job.id }, data: { state: "done" } });
  };
  await expectReview(form, "watch-list");
  assert.equal((await read("watch-old")).spec.watch?.queued, "second");
  await reconcile(second);
  assert.deepEqual(await claim(), { job: null });
  await nextDay();
  assert.deepEqual(await claim(), { job: null });
  assert.equal(await db.buildJob.count(), 3);

  // Identical file contents at the original path reactivate the same record.
  await reconcile(scan("c", [...files(current), build.path, design.path]));
  const restored = await state();
  assert.equal(restored.nodes.filter(activePage).length, 4);
  assert.equal(productMap(restored).history.size, 0);
  assert.equal((await read(build.id)).spec.name, "Team workshop");
  assert.equal((await read(build.id)).spec.freshness, "stale");
  assert.equal((await read(design.id)).spec.purpose, undescribed);
  assert.deepEqual(curatedEdges(restored), curated);
  assert.deepEqual(productMap(restored).featuresOfPage.get(build.id), ["feature-old"]);
  await expectReview(design, "page");
  await nextDay();
  await save(design.id, { purpose: "Restored", freshness: "verified", checks: ["Check"], evidenceRevision: (await read(design.id)).spec.sourceRevision });
  await expectReview(build, "page");
  assert.deepEqual((await read("watch-old")).spec.watch, { ...watch, queued: "second" });
});
