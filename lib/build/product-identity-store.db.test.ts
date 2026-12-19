import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { jobSpec, nodeSpec } from "./contract";
import { productMap } from "./features";
import { removedObservation } from "./pages";
import { projectForDatabaseOperator, projectIdOf } from "./project-access";
import { scanSources } from "./scanner";
import { buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const unknown = { status: "unknown", reason: "no-match" };
const feature = nodeSpec.parse({
  name: "Add source", purpose: "Add a video", intent: "Keep human notes on duplicate URLs",
  kind: "feature", app: "both", product: "studio", journey: "Paste a URL", observed: "Review pending",
  sourceRevision: "r1", sourceRefs: ["lib/video.ts"], coverage: "inferred", freshness: "unknown", checks: [],
});
const evidence = { source: "Owner inspection", coverage: "confirmed", revision: "r1" };
const page = nodeSpec.parse({ ...feature, name: "Library", kind: "page", route: "/studio/library",
  sourceRefs: ["app/(main)/studio/library/page.tsx"], naming: "derived", observed: "Tracked source",
  checks: ["Preserve notes"], freshness: "verified", evidenceRevision: "r1" });
const request = new Request("https://estio.co/dearbuild", { method: "POST",
  headers: { host: "estio.co", origin: "https://estio.co" } });

test("confirmed product identity on disposable PostgreSQL", { skip: !bin }, async t => {
  const { db, sql, dir } = await buildTestDatabase(t, bin!);
  sql("-c", `CREATE TYPE "AuthRealm" AS ENUM ('estio','substo');
    CREATE TYPE "PlatformRole" AS ENUM ('STANDARD','PLATFORM_ADMIN');
    ALTER TABLE "User" ADD COLUMN "authRealm" "AuthRealm", ADD COLUMN "platformRole" "PlatformRole", ADD COLUMN "clerkId" text;
    INSERT INTO "User" VALUES ('private-identity-actor','estio','PLATFORM_ADMIN','clerk'),('member','estio','STANDARD','other')`);

  // Simulate only framework request context. Run the server gate and account query.
  const session = { host: "estio.co", userId: "clerk", actor: null as object | null };
  function mockModule(name: string, exports: object) {
    const path = require.resolve(name), previous = require.cache[path];
    require.cache[path] = { exports } as NodeModule;
    t.after(() => { if (previous) require.cache[path] = previous; else delete require.cache[path]; });
  }
  mockModule("server-only", {});
  mockModule("next/headers", { headers: async () => new Headers({ host: session.host }) });
  mockModule("@clerk/nextjs/server", { auth: async () => session });

  const { confirmProductIdentity: confirm, lookupProductIdentity: lookup, newProcessId } = await import("./product-identity-store");
  const { operator, operatorCommand, json, reconcile, snapshot } = await import("./store");
  const project = projectForDatabaseOperator(), projectId = projectIdOf(project);
  const send = async (input: unknown) => operator(project, operatorCommand.parse(input), "owner");
  const add = (id: string, spec: unknown) => send({ action: "node", id, revision: 0, spec });
  const edge = (fromId: string, toId: string, kind: string, proof = evidence) =>
    send({ action: "edge", edge: { fromId, toId, kind, evidence: proof } });
  const read = (id: string) => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id } } });
  const state = () => Promise.all([db.buildControl.findMany(), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }), db.buildJob.findMany(), db.buildTalk.findMany()]);
  const studio = { primaryArea: "Studio" as const, app: "both" as const, aliases: [], priorKeys: [] };
  const id = "feature-" + createHash("sha256").update("file-library:add source").digest("hex").slice(0, 24);
  const create = { ...studio, action: "confirm-feature" as const, id, revision: 1, name: "Add source" };
  const estio = { app: "estio" as const }, substo = { app: "substo" as const };
  const find = (name: string) => lookup({ ...estio, name });

  await t.test("authority precedes reads and writes, selectors and attribution cannot be supplied", async () => {
    const valid = { ...session };
    for (const change of [{ host: "substo.com" }, { actor: {} }, { userId: "" }, { userId: "other" }]) {
      Object.assign(session, valid, change);
      await assert.rejects(find("Add source"), /Operator required/);
      await assert.rejects(confirm(request, create), /Operator required/);
    }
    Object.assign(session, valid);
    await assert.rejects(confirm(new Request(request, { headers: { origin: "https://substo.com" } }), create), /Operator required/);
    await assert.rejects(confirm(new Request(request.url + "?projectId=other", request), create));
    await assert.rejects(confirm(request, { ...create, actorId: "forged" } as typeof create), /actorId/);
    await assert.rejects(lookup({ ...estio, projectId } as typeof estio), /projectId/);
    await assert.rejects(lookup({ app: "both" as never, id }));
    await assert.rejects(confirm(request, create));
    assert.deepEqual(await state(), [[], [], [], [], []]);
  });

  await add(id, feature);
  await add("file-library", page);
  await add("file-retired", { ...page, route: "/studio/old", sourceRefs: ["app/(main)/studio/old/page.tsx"],
    observed: removedObservation, freshness: "stale" });
  await add("file-stale", { ...page, route: "/studio/stale", sourceRefs: ["app/(main)/studio/stale/page.tsx"], freshness: "stale" });
  await add("file-private", { ...page, route: "/admin/platform", sourceRefs: ["app/(main)/admin/platform/page.tsx"] });
  await add("file-unknown", { ...page, kind: "resource", sourceRefs: ["lib/queue/refresh.ts"] });
  await add("operation", { ...page, kind: "resource", app: "estio" });
  await add("rule", { ...page, kind: "rule", app: "substo" });
  await add("wrong", { ...page, route: "/studio/wrong", sourceRefs: ["app/(main)/studio/wrong/page.tsx"] });
  for (const from of ["file-library", "file-retired", "file-stale", "file-private"]) await edge(from, id, "contains");
  await edge(id, "wrong", "contains");
  await edge(id, "wrong", "uses");
  await edge("operation", id, "reads");
  await edge("rule", id, "governed-by");
  await edge(id, "rule", "governed-by");
  await edge(id, "file-unknown", "uses");
  await edge(id, "operation", "writes");
  await edge(id, "operation", "uses", { ...evidence, coverage: "inferred" });
  await edge(id, "operation", "reads", { ...evidence, revision: "r0" });
  await db.buildJob.create({ data: { projectId, id: "task", key: "external-task", state: "done",
    spec: jobSpec.parse({ title: "Test", reason: "Synthetic", outcome: "Checked", nodeIds: [id], scope: ["lib/video.ts"],
      acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
      profileId: "auto", quality: 2, tools: ["git-read"], owner: "estio-build" }),
    approval: { nodes: [{ id, revision: 1 }] },
    checkpoint: { story: { area: "Video library", concept: "Keep notes", updatedAt: new Date().toISOString() },
      history: [{ revision: 1, notes: "Preserve" }] } } });
  await db.buildTalk.create({ data: { projectId, title: "Video library", state: "archived" } });

  await t.test("an operator who loses access while waiting for the Build lock cannot confirm", async () => {
    const before = await state();
    let pending!: Promise<void>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
      pending = assert.rejects(confirm(request, create), /Operator required/);
      for (let i = 0; i < 100; i++) {
        const waits = await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) {
          await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-identity-actor'`;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Confirmation did not wait for the Build lock");
    });
    await pending;
    await assert.rejects(find("Add source"), /Operator required/);
    sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-identity-actor'`);
    assert.deepEqual(await state(), before);
  });

  await t.test("Library confirmation, explicit aliases and rename preserve all other evidence", async () => {
    assert.deepEqual(await lookup({ ...estio, id }), unknown);
    const before = await state();
    assert.deepEqual(await confirm(request, create), { id, revision: 2 });
    assert.equal((await find("Add source")).reason, "evidence-only");
    assert.deepEqual(await confirm(request, { ...create, revision: 2, name: "Import video",
      aliases: ["Add videos"], priorKeys: ["area:studio-library"] }), { id, revision: 3 });
    assert.deepEqual(await find("Add source"), unknown);
    assert.deepEqual(await find("Video library"), unknown);
    assert.equal((await find("Import video")).reason, "evidence-only");
    assert.equal((await lookup({ ...estio, key: "area:studio-library" })).reason, "confirmed-key");
    const saved = nodeSpec.parse((await read(id)).spec);
    const { productIdentity, ...rest } = saved;
    assert.deepEqual(rest, { ...feature, coverage: "confirmed", naming: "owner", name: "Import video" });
    assert.equal(productIdentity!.confirmations[1].previousName, "Add source");
    assert.deepEqual(productIdentity!.confirmations.map(c => [c.actorId, c.revision, Number.isFinite(Date.parse(c.at))]),
      [["private-identity-actor", 2, true], ["private-identity-actor", 3, true]]);
    await confirm(request, { ...create, name: "Import video", revision: 3, aliases: ["Add source"] });
    assert.equal((await find("ADD   SOURCE")).reason, "confirmed-alias");
    const workspace = await snapshot(project);
    const jobs = workspace.jobs.map(j => ({ ...j, spec: jobSpec.parse(j.spec), updatedAt: j.updatedAt.toISOString() }));
    const map = productMap({ nodes: workspace.nodes, edges: workspace.edges, jobs });
    // Product consumes the same restricted node shape as the operator response.
    assert.deepEqual(map, productMap(JSON.parse(JSON.stringify(workspace))));
    assert.equal(map.byJob.get("task"), id);
    assert.equal(map.byId.get(id)?.name, "Import video");
    assert.deepEqual(map.byId.get(id)?.areas, ["Studio"]);
    assert.equal(map.byId.get(id)?.app, "both");
    assert.equal(map.byId.get(id)?.status, "done");
    assert.deepEqual(map.featuresOfPage.get("file-library"), [id]);
    assert.equal(map.featuresOfPage.has("file-retired"), false);
    assert.equal(map.byId.get("process:refresh")?.kind, "process");
    const after = await state();
    before[1] = before[1].filter(n => n.id !== id);
    after[1] = after[1].filter(n => n.id !== id);
    assert.deepEqual(after, before);
  });

  await t.test("directed links, historical pages, verification and concrete edition scope", async () => {
    const pages = [
      { id: "file-library", kind: "page", relation: "contains", state: "verified" },
      { id: "file-retired", kind: "page", relation: "contains", state: "historical" },
      { id: "file-stale", kind: "page", relation: "contains", state: "evidence" },
    ];
    const match = { status: "matched", reason: "confirmed-alias", id, kind: "feature", primaryArea: "Studio" };
    assert.deepEqual(await find("add videos"), { ...match, links: [pages[0],
      { ...pages[0], id: "file-private" }, ...pages.slice(1),
      { id: "operation", kind: "resource", relation: "reads", state: "evidence" },
      { id: "operation", kind: "resource", relation: "uses", state: "evidence" },
      { id: "operation", kind: "resource", relation: "writes", state: "verified" }] });
    assert.deepEqual(await lookup({ ...substo, id }), { ...match, reason: "id", links: [
      ...pages, { id: "rule", kind: "rule", relation: "governed-by", state: "verified" }] });
    for (const route of ["/studio/old", "/studio/stale", "/studio/library"])
      assert.deepEqual(await lookup({ ...estio, route }), { status: "review", reason: "evidence-only", candidateIds: [id] });
    for (const route of ["/studio/wrong", "/admin/platform"]) assert.deepEqual(await lookup({ ...substo, route }), unknown);
  });

  const processId = newProcessId();
  const assign = { ...studio, ...estio, id: processId, name: "Refresh sources", purpose: "Refresh saved sources",
    action: "assign-process" as const, revision: 0 as const, priorKeys: ["process:sync-sources"] };
  const edit = { ...studio, ...estio, id: processId, action: "edit-process" as const, revision: 1, name: "Reload" };
  await t.test("assigned processes use independent IDs and only approved prior fragments", async () => {
    for (const bad of ["file-unknown", "process:sync-sources", "job:task", "refresh-sources", id])
      await assert.rejects(confirm(request, { ...assign, id: bad }));
    await assert.rejects(confirm(request, { ...create, id: "operation" }));
    await assert.rejects(confirm(request, { ...assign, priorKeys: ["job:task"] }));
    assert.deepEqual(await confirm(request, assign), { id: processId, revision: 1 });
    await assert.rejects(confirm(request, assign));
    const currentKey = "process:refresh-sources";
    assert.deepEqual(await lookup({ ...estio, key: currentKey }),
      { status: "review", reason: "evidence-only", candidateIds: [processId] });
    await confirm(request, edit);
    assert.deepEqual(await lookup({ ...estio, key: currentKey }), unknown);
    assert.deepEqual(await find(assign.name), unknown);
    await confirm(request, { ...edit, revision: 2, priorKeys: [currentKey] });
    for (const key of [currentKey, ...assign.priorKeys]) {
      assert.deepEqual(await lookup({ ...estio, key }), { status: "matched", reason: "confirmed-key",
        kind: "process", id: processId, primaryArea: "Studio", links: [] });
      assert.deepEqual(await lookup({ ...substo, key }), unknown);
    }
    await edge(processId, "operation", "uses");
    const result = await lookup({ ...estio, id: processId });
    assert.equal(result.status, "matched");
    assert.deepEqual(result.links, [{ id: "operation", kind: "resource", relation: "uses", state: "verified" }]);
    assert.deepEqual(await lookup({ ...substo, id: processId }), unknown);
    assert.deepEqual(await lookup({ ...substo, name: edit.name }), unknown);
    const before = await state();
    await assert.rejects(confirm(request, { ...edit, revision: 3, app: "both" }));
    await assert.rejects(confirm(request, { ...edit, revision: 3, primaryArea: "CRM" }));
    await assert.rejects(confirm(request, { ...edit, revision: 3, priorKeys: [currentKey] }));
    await assert.rejects(confirm(request, { ...assign, id: newProcessId(), app: "both" }), /already confirmed/);
    await assert.rejects(confirm(request, { ...create, revision: 4, aliases: [" Add    videos "] }));
    assert.deepEqual(await state(), before);
  });

  const { GET } = await import("../../app/api/build/route");
  const get = () => GET(new Request("https://estio.co/api/build", { headers: { host: "estio.co" } }));
  const privateIdentity = /productIdentity|confirmations|actorId|previousName|priorKeys|aliases|private-identity-actor|Add source|Add videos|area:studio-library|Refresh sources|process:(sync|refresh)-sources/i;
  await t.test("operator, claim and Talk use current records without copying product approvals", async () => {
    const { POST } = await import("../../app/api/build/worker/route");
    const { talkOwner } = await import("./talk");
    const workerId = "fixture-worker", token = randomBytes(32).toString("hex");
    Object.assign(process.env, { BUILD_WORKER_ID: workerId, BUILD_WORKER_HTTP_SECRET: token,
      BUILD_EXTERNAL_SECRET: randomBytes(32).toString("hex") });
    const post = async (command: object) => {
      const response = await POST(new Request("https://estio.co/api/build/worker", {
        method: "POST", headers: { host: "estio.co", authorization: "Bearer " + token },
        body: JSON.stringify({ ...command, workerId }),
      }));
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.doesNotMatch(text, privateIdentity);
      return JSON.parse(text);
    };
    const records = () => Promise.all([read(id), read(processId)]);
    const before = await records();
    const head = "a".repeat(40);
    const control = await db.buildControl.update({ where: { id: "build" }, data: { worker: { head } } });
    await post({ action: "poll", catalog: [{ provider: "fixture", model: "fixture", name: "Fixture" }] });
    await send({ action: "profiles", revision: control.revision, profiles: [{
      id: "fixture", enabled: true, model: "fixture", account: "test", provider: "fixture", billing: "subscription",
      options: {}, quotaBucket: "test", taskTypes: ["review", "inspect"], tools: ["git-read"],
      dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [],
    }] });
    const text = 'About "Import video" (feature): Keep the note.';
    const talk = await talkOwner(project, { action: "talk", text, profileId: "fixture" }, "owner");
    const relay = await post({ action: "talk-poll" });
    assert.equal(relay.talks[0].id, talk.id);
    assert.equal(relay.talks[0].unsent[0].text, text);

    const key = "read-current-identity";
    await send({ action: "propose", key, spec: {
      title: "Inspect Library", reason: "Synthetic", outcome: "Checked", scope: ["lib/video.ts"],
      nodeIds: [processId, "file-library"], acceptance: ["Checked"], baseRevision: head, endpoint: "review",
      taskType: "inspect", profileId: "auto", quality: 2, tools: ["git-read"], owner: "estio-build",
    } });
    const proposal = await db.buildJob.findUniqueOrThrow({ where: { key } });
    await operator(project, { action: "approve", id: proposal.id, revision: proposal.revision }, "private-task-actor");
    await send({ action: "pause", paused: false });
    const { job } = await post({ action: "claim" });
    assert.equal(job.id, proposal.id);
    assert.ok(job.context.affected.some((n: { id: string }) => n.id === processId));
    assert.ok(job.context.linked.some((n: { id: string }) => n.id === id));

    const workspace = await snapshot(project);
    const response = await get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.deepEqual(body.nodes, JSON.parse(JSON.stringify(workspace.nodes)));
    const map = productMap(body);
    assert.equal(map.byJob.get(proposal.id), processId);
    assert.equal(map.byJob.get("task"), id);
    const processEntry = map.byId.get(processId)!;
    assert.equal(processEntry.name, "Reload");
    assert.equal(processEntry.app, "estio");
    assert.deepEqual(processEntry.areas, ["Studio"]);
    assert.deepEqual(processEntry.pageIds, []);
    assert.deepEqual(processEntry.workPageIds, ["file-library"]);
    assert.doesNotMatch(JSON.stringify(map.features), privateIdentity);
    assert.equal(body.talks[0].id, talk.id);
    assert.equal(body.pastTalks[0].title, "Video library");
    for (const value of [workspace, body]) {
      assert.doesNotMatch(JSON.stringify(value), privateIdentity);
      assert.doesNotMatch(JSON.stringify(value), /private-task-actor|"approval"|leaseToken|leaseUntil/);
    }
    const current = workspace.nodes.find(n => n.id === processId)!;
    assert.deepEqual(current, { id: processId, revision: 3, spec: { kind: "process", name: "Reload",
      purpose: assign.purpose, app: "estio", product: "studio", primaryArea: "Studio", naming: "owner" } });
    assert.equal(nodeSpec.safeParse(current.spec).success, false);
    const subject = workspace.nodes.find(n => n.id === id)!;
    assert.equal(subject.spec.kind, "feature");
    assert.equal(subject.spec.primaryArea, "Studio");
    assert.equal(subject.spec.name, "Import video");
    assert.deepEqual(await records(), before);
    assert.equal((await find("Add videos")).reason, "confirmed-alias");
    assert.equal((await lookup({ ...estio, key: assign.priorKeys[0] })).reason, "confirmed-key");
    assert.deepEqual(await lookup({ ...substo, key: assign.priorKeys[0] }), unknown);
  });

  await t.test("invalid stored evidence fails the entire read without disclosing validation details", async () => {
    const saved = await read(processId);
    const spec = nodeSpec.parse(saved.spec);
    const where = { id: processId };
    try {
      for (const patch of [{ privateUnreviewedHint: "private-identity-actor" },
        { productIdentity: { ...spec.productIdentity, confirmations: [] } }, { freshness: "verified" }]) {
        await db.buildNode.update({ where, data: { spec: json({ ...spec, ...patch }) } });
        await assert.rejects(snapshot(project), /Invalid workspace node/);
        const response = await get();
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), { error: "Build request failed; check database readiness and reload" });
      }
    } finally {
      await db.buildNode.update({ where, data: { spec: json(saved.spec), updatedAt: saved.updatedAt } });
    }
    assert.deepEqual(await read(processId), saved);
    assert.equal((await get()).status, 200);
  });

  await t.test("duplicate labels, aliases and display key collisions require review only in the affected edition", async () => {
    const other = newProcessId();
    await confirm(request, { ...assign, id: other, name: "Sync_sources", aliases: ["Add videos"], priorKeys: [] });
    assert.deepEqual(await lookup({ ...estio, key: assign.priorKeys[0] }),
      { status: "review", reason: "ambiguous", candidateIds: [other, processId].sort() });
    assert.deepEqual(await find("add videos"), { status: "review", reason: "ambiguous", candidateIds: [id, other].sort() });
    assert.equal((await lookup({ ...substo, name: "add videos" })).reason, "confirmed-alias");
    const substoId = newProcessId();
    await confirm(request, { ...assign, ...substo, id: substoId });
    const isolated = await lookup({ ...substo, key: assign.priorKeys[0] });
    assert.equal(isolated.status, "matched");
    assert.equal(isolated.id, substoId);
    await confirm(request, { ...assign, id: newProcessId(), name: "Reload", priorKeys: [] });
    assert.equal((await find("Reload")).reason, "ambiguous");
  });

  await t.test("ordinary replacement, metadata forgery and draft ID reuse fail atomically", async () => {
    const saved = nodeSpec.parse((await read(id)).spec);
    const draft = { purpose: "Draft", journey: "Read", at: new Date().toISOString(), from: "review",
      features: ["Fresh", "Add source"].map(name => ({ name, purpose: "Proposed", journey: "Review" })) };
    await send({ action: "node", id: "file-library", revision: 1, spec: { ...page, draft } });
    const before = await state();
    await assert.rejects(send({ action: "node", id, revision: 4, spec: feature }), /product confirmation/);
    await assert.rejects(send({ action: "node", id: "fake", revision: 0, spec: saved }));
    await assert.rejects(operator(project, { action: "node", id: "fake", revision: 0, spec: saved }, "owner"));
    await assert.rejects(send({ action: "node", id: "fake", revision: 0, spec: { ...saved, draft } }));
    await assert.rejects(send({ action: "node", id: processId, revision: 3, spec: feature }));
    await assert.rejects(send({ action: "draft", id: "file-library", revision: 2, decision: "confirm" }));
    assert.deepEqual(await state(), before);
  });

  await t.test("two same-revision edits and two competing key assignments each yield one commit", async () => {
    const race = await Promise.allSettled(["A", "B"].map(name =>
      confirm(request, { ...edit, name, revision: 3, aliases: ["Winner " + name] })));
    assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    const saved = await read(processId);
    assert.equal(saved.revision, 4);
    const spec = nodeSpec.parse(saved.spec);
    assert.deepEqual(spec.productIdentity!.confirmations.at(-1)!.aliases, ["Winner " + spec.name]);
    assert.equal((await find("Winner " + spec.name)).reason, "confirmed-alias");
    assert.deepEqual(await find("Winner " + (spec.name === "A" ? "B" : "A")), unknown);
    const key = "process:racing";
    const claims = await Promise.allSettled([newProcessId(), newProcessId()].map(id =>
      confirm(request, { ...assign, id, priorKeys: [key] })));
    assert.equal(claims.filter(r => r.status === "fulfilled").length, 1);
    assert.equal((await lookup({ ...estio, key })).reason, "confirmed-key");
  });

  await t.test("late database error rolls back confirmation and leaves the graph unchanged", async () => {
    const before = await state();
    sql("-c", `CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture rollback'; END $$;
      CREATE TRIGGER reject_product AFTER UPDATE ON "BuildNode" FOR EACH ROW EXECUTE FUNCTION refuse_change()`);
    try {
      await assert.rejects(confirm(request, { ...create, revision: 4, name: "Lost", aliases: ["Never"] }), /fixture rollback/);
    } finally { sql("-c", 'DROP TRIGGER reject_product ON "BuildNode"; DROP FUNCTION refuse_change()'); }
    assert.deepEqual(await state(), before);
    assert.deepEqual(await find("Never"), unknown);
  });

  await t.test("inventory reads the extended contract without turning queue files into subjects", async () => {
    const scan = scanSources("b".repeat(40), ["lib/queue/reload.ts"], () => "export const reload = true;");
    const before = await Promise.all([read(id), read(processId), db.buildEdge.findMany({ orderBy: { id: "asc" } })]);
    await reconcile(project, scan);
    assert.equal((await reconcile(project, scan)).changed, 0);
    assert.deepEqual(await Promise.all([read(id), read(processId), db.buildEdge.findMany({ orderBy: { id: "asc" } })]), before);
    const file = await read(scan.files[0].id);
    assert.equal(nodeSpec.parse(file.spec).kind, "resource");
    assert.deepEqual(await lookup({ ...estio, id: file.id }), unknown);
    await assert.rejects(confirm(request, { ...create, id: file.id }));
    assert.deepEqual(await read(file.id), file);
  });

  await t.test("restore the disposable fixture and resolve the same IDs and prior keys", async () => {
    const before = await state();
    const queries = () => Promise.all([lookup({ ...estio, id }), lookup({ ...estio, key: "process:refresh-sources" }), find("Add videos")]);
    const results = await queries();
    const args = ["-h", dir, "-p", "55439", "-U", "fixture", "-d", "postgres"];
    const env = { NODE_ENV: "test" as const, LC_ALL: "C", PATH: process.env.PATH };
    const dump = dir + "/fixture.dump";
    execFileSync(bin + "/pg_dump", [...args, "-Fc", "-f", dump], { env });
    execFileSync(bin + "/pg_restore", [...args, "--exit-on-error", "--single-transaction", "--clean", dump], { env });
    assert.deepEqual(await state(), before);
    assert.deepEqual(await queries(), results);
  });

  await t.test("foreign subjects, edges and endpoints never enter search, suggestions or edits", async () => {
    // Copy migrated data and constraints except FKs for deliberately hostile links.
    sql("-c", "CREATE SCHEMA original");
    for (const name of ["BuildNode", "BuildEdge"]) {
      sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
        CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL);
        INSERT INTO public."${name}" SELECT * FROM original."${name}"`);
    }
    const foreign = { projectId: "other" };
    const foreignId = "foreign-feature";
    const foreignSpec = nodeSpec.parse((await read(id)).spec);
    await db.buildNode.create({ data: { ...foreign, id: foreignId, revision: 4, spec: json({ ...foreignSpec, name: "Private" }) } });
    await db.buildNode.create({ data: { ...foreign, id: "foreign-page", spec: { ...page, app: "estio", route: "/private" } } });
    await db.buildEdge.createMany({ data: [
      { projectId, fromId: "foreign-page", toId: id, kind: "contains", evidence },
      { ...foreign, fromId: "wrong", toId: id, kind: "contains", evidence },
      { projectId, fromId: "file-library", toId: foreignId, kind: "contains", evidence },
      { projectId, fromId: id, toId: "foreign-page", kind: "uses", evidence },
    ] });
    const before = await state();
    await assert.rejects(confirm(request, { ...create, id: foreignId, revision: 4 }));
    assert.deepEqual(await lookup({ ...estio, id: foreignId }), unknown);
    assert.deepEqual(await find("Private"), unknown);
    assert.equal((await find("Add source")).reason, "confirmed-alias");
    for (const route of ["/private", "/studio/wrong"]) assert.deepEqual(await lookup({ ...estio, route }), unknown);
    const result = await lookup({ ...estio, id });
    assert.equal(result.status, "matched");
    assert.doesNotMatch(JSON.stringify(result), /foreign|wrong/);
    assert.deepEqual(await state(), before);
  });
});
