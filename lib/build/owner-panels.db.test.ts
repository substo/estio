import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec } from "./contract";
import { ownerPanel, playbookSourcesHeader } from "./owner-panels-api";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import architectureSnapshot from "./architecture-source.json";
import { architecture } from "./architecture-api";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const trial = "DEARBUILD_OWNER_LOOKUP_ONLY";
const setup = "DEARBUILD_OWNER_PILOT_SETUP_ENABLED";
const memory = "DEARBUILD_OWNER_MEMORY_ENABLED";
const identity = "DEARBUILD_OWNER_IDENTITY_ENABLED";
const endpoint = origin + "/api/build/owner-panels";
const time = "2026-12-20T08:30:00.000Z";
const head = "b".repeat(40);

test("owner panels read the pilot ledger without expanding lookup authority", { skip: !bin }, async t => {
  for (const key of [trial, setup, memory, identity]) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const { admin, db, sql, request, session, ambient, blocked } = await reviewFixture(t, bin!);
  const projectId = admin.project.projectId;
  const { GET } = await import("../../app/api/build/owner-panels/route");
  const { POST: identityPost } = await import("../../app/api/build/product-identity/route");
  const { POST: memoryPost } = await import("../../app/api/build/product-memory/route");
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network request"));
  const requestHeaders = { "sec-fetch-site": "same-origin", "x-studio-tenant": null, cookie: "__session=fixture" };
  const get = (query: string, patch: Record<string, string | null> = {}) => GET(request({
    method: "GET", url: endpoint + query, body: null, headers: { ...requestHeaders, ...patch },
  }));
  async function expect(error: Promise<Response>, status: number) {
    const result = await error;
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    const payload = await result.json();
    assert.equal(result.status, status, JSON.stringify(payload));
    if (status !== 200) assert.deepEqual(Object.keys(payload), ["error"]);
    return payload;
  }
  const panel = async (query: string) => ownerPanel.parse(await expect(get(query), 200));

  await t.test("mode, owner membership and the original session must all match", async () => {
    await expect(get("?view=work"), 403);
    process.env[trial] = "typo";
    await expect(get("?view=work"), 403);
    process.env[trial] = "1";
    await expect(get("?view=work"), 403);
    sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','REVIEWER')`);
    await expect(get("?view=work"), 403);
    await db.buildProjectMember.updateMany({ data: { role: "OWNER" } });
    for (const patch of [{ host: "substo.com" }, { "sec-fetch-site": "same-site" },
      { origin: "https://substo.com" }, { authorization: "Bearer private" }] as Record<string, string>[])
      await expect(get("?view=work", patch), 403);
    session.actor = {};
    await expect(get("?view=work"), 403);
    session.actor = null;
    const mismatched = request({ method: "GET", url: endpoint + "?view=work", headers: requestHeaders, body: null });
    ambient().set("cookie", "__session=other");
    await expect(GET(mismatched), 403);
    await db.buildProjectMember.updateMany({ data: { revokedAt: new Date() } });
    await expect(get("?view=work"), 403);
    await db.buildProjectMember.updateMany({ data: { revokedAt: null } });
    assert.equal(await db.buildControl.count(), 0);
  });

  await t.test("empty reads and invalid selectors do not create workspace state", async () => {
    await expect(get("?view=architecture&projectId=other"), 400);
    await expect(get("?view=architecture&app=both"), 400);
    await expect(get("?view=architecture&app=estio&app=substo"), 400);
    await expect(get("?view=architecture", { "sec-fetch-site":"cross-site" }), 403);
    // The uncompiled application never reads the source tree to fill a missing snapshot.
    await expect(get("?view=architecture"), 503);
    const { planningTrail } = await import("./architecture");
    const selected = "pilot-20261220-studio-source-import";
    assert.equal(planningTrail(projectId,"estio",selected), undefined);
    // Populate only this isolated test module with the same data as the webpack loader.
    const scan = require("../../scripts/build/source-graph.cjs").graph(process.cwd());
    Object.assign(architectureSnapshot,scan);
    const graph = architecture.parse(await expect(get("?view=architecture&app=substo"),200));
    assert.equal(graph.digest,scan.digest);
    assert.equal(graph.app,"substo");
    assert.ok(graph.entries.some(e=>e.name==="Import video"));
    assert.ok(graph.entries.every(e=>e.app!=="estio"));
    assert.match(planningTrail(projectId,"substo",selected)!, /library-import-form\.tsx.*studio\/studio_records/);
    for (const app of ["estio","substo"] as const) {
      const trail=planningTrail(projectId,app,"pilot-20261220-studio-watch-channel")!;
      assert.match(trail,/trends-monitor\.tsx.*"via":"fetch".*app\/api\/studio\/trends\/monitors\/route\.ts.*studio\/studio_trends_monitor_consents/);
      assert.doesNotMatch(trail,/\?token|locationId|X-Studio-Tenant/);
    }
    assert.equal(planningTrail("other","estio",selected), undefined);
    assert.equal(planningTrail(projectId,"estio",null), undefined);
    assert.equal(planningTrail(projectId,"estio",selected+"; echo x"), undefined);
    assert.equal(planningTrail(projectId,"substo","pilot-20261220-estio-properties"), undefined);
    assert.ok(planningTrail(projectId,"estio","pilot-20261220-estio-properties"));
    assert.equal(planningTrail(projectId,"estio","pilot-20261220-substo-brand-setup"), undefined);
    assert.ok(planningTrail(projectId,"substo","pilot-20261220-substo-brand-setup"));
    delete process.env[trial];
    assert.equal(planningTrail(projectId,"estio",selected), undefined);
    process.env[trial] = "1";
    await expect(get("?view=architecture", { "sec-fetch-site":"cross-site" }), 403);
    for (const query of ["", "?view=work&view=home", "?view=work&app=both", "?view=work&projectId=other", "?view=home&job=hidden"])
      await expect(get(query), 400);
    await expect(get("?view=work", { "x-build-project": "estio-pilot" }), 400);
    await expect(GET(request({ method: "POST", url: endpoint + "?view=work", headers: requestHeaders })), 403);
    assert.deepEqual(await panel("?view=home"), {
      mode: "lookup-only", app: null, view: "home", attention: { items: [], more: false }, blockers: { items: [], more: false },
    });
    const settings = await panel("?view=settings&app=substo");
    assert.equal(settings.view, "settings");
    assert.equal(settings.queue, "unavailable");
    assert.equal(settings.worker.lastSeenAt, null);
    assert.equal(settings.inventory, null);
    assert.equal(settings.permissions.pilotSetup, "off");
    assert.equal(await db.buildControl.count(), 0);
  });

  delete process.env[trial];
  process.env[identity] = process.env[memory] = "1";
  const subjectId = "library-import";
  await db.buildNode.create({ data: { id: subjectId, projectId, spec: {
    kind: "feature", name: "Import video", purpose: "Add video", app: "both", product: "studio", intent: "Keep notes",
    journey: "Paste URL", observed: "private-node-observation", sourceRefs: [], sourceRevision: "r1",
    freshness: "unknown", checks: [], coverage: "inferred",
  } } });
  const post = (handler: typeof memoryPost, input: unknown) =>
    handler(request({ headers: requestHeaders, body: JSON.stringify(input) }));
  assert.equal((await post(identityPost, { action: "confirm-feature", id: subjectId, name: "Import video",
    revision: 1, app: "both", primaryArea: "Studio", aliases: [], priorKeys: [] })).status, 200);
  async function addDecision(app: "estio" | "substo" | "both", accepted: boolean) {
    const feedbackRecordId = `note-${app}`, recordId = `rule-${app}`, draftEventId = `draft-${app}`;
    const target = { subjectId, app, nodeRevision: 2, kind: "feature" };
    const write = (command: unknown) => post(memoryPost, { action: "write", target, command });
    for (const command of [
      { action: "feedback", submissionId: `original-${app}`, recordId: feedbackRecordId, eventId: `capture-${app}`,
        expectedRevision: 0, text: `private-feedback-${app}`, reason: "private-original-reason" },
      { action: "draft", eventId: draftEventId, recordId, kind: "decision", expectedRevision: 0,
        text: `Guidance for ${app}.`, reason: "private-draft-reason", feedbackRecordId, feedbackRevision: 1 },
      ...(accepted ? [{ action: "accept", eventId: `accept-${app}`, recordId, expectedRevision: 1,
        reason: "private-accept-reason", draftEventId, activeRevision: null }] : []),
    ]) {
      const result = await write(command);
      assert.equal(result.status, 200, await result.text());
    }
  }
  await addDecision("estio", true);
  await addDecision("substo", true);
  await addDecision("both", false);
  await db.buildControl.update({ where: { projectId_id: { projectId, id: "build" } }, data: { paused: false, worker: {
    id: "private-worker-id", lastSeenAt: time, scannedAt: time, head, memory: [{ text: "private-legacy-memory" }],
    daily: { enabled: true, grantId: "private-daily-grant" }, autoApprove: { mode: "record", actor: "private-auto-actor" },
    playbook: { talk: { text: "Ask three concise questions before drafting a plan.", previous: "private-old-instruction" } },
    docs: { files: [{ path: "AGENTS.md", text: "private-raw-doc" }, { path: ".agents/skills/../SKILL.md", text: "private-path" }] },
  } } });
  await db.buildNode.createMany({ data: [
    { id: "estio-work", projectId, spec: { app: "estio" } },
    { id: "substo-work", projectId, spec: { app: "substo" } },
  ] });
  const job = jobSpec.parse({
    title: "Work item", reason: "private-scope-reason", outcome: "Keep saved notes", scope: ["private-scope/path.ts"],
    acceptance: ["Notes survive import"], baseRevision: head, endpoint: "review", taskType: "implementation",
    profileId: "auto", nodeIds: [], quality: 2, tools: ["git-read"], owner: "estio-build",
  });
  await db.buildJob.createMany({ data: [
    { id: "estio-proposal", state: "proposed", title: "Review Estio proposal", nodeIds: ["estio-work"], checkpoint: {} },
    { id: "substo-proposal", state: "proposed", title: "Review Substo proposal", nodeIds: ["substo-work"], checkpoint: {} },
    { id: "mixed", state: "review", title: "Review mixed-edition result", nodeIds: ["estio-work", "substo-work"], checkpoint: {} },
    { id: "paused-task", state: "blocked-lease-expired", title: "Inspect stopped work", nodeIds: [], checkpoint: { reason: "private-lease-reason" } },
    { id: "in-progress", state: "approved", title: "Inspect queued work", nodeIds: [], checkpoint: {} },
    { id: "external-t3:private-thread", state: "external-done", title: "Review reported result", nodeIds: [],
      checkpoint: { external: { note: "private-external-note", threadId: "private-thread" } } },
    { id: "merged", state: "done", title: "Review completed work", nodeIds: [],
      checkpoint: { merge: { state: "merged", sha: "private-merge-sha" }, workflow: { state: "done", kind: "merge" },
        evidence: { ok: true, errors: ["private-evidence"] }, story: {
          area: "Studio", concept: "Keep the original.", achieved: ["Preserved the note."], howItWorks: [], next: [],
          by: "worker", updatedAt: time,
        } } },
    { id: "deploy-blocked", state: "done", title: "Inspect blocked deploy", nodeIds: [],
      checkpoint: { workflow: { state: "blocked", kind: "deploy", reason: "private-workflow-reason" } } },
  ].map(({ nodeIds, title, checkpoint, ...row }) => ({
    ...row, key: row.id, projectId, spec: { ...job, title, nodeIds },
    checkpoint: checkpoint as import("@prisma/client").Prisma.InputJsonValue,
  })) });
  await db.buildTalk.create({ data: { projectId, title: "private-talk", messages: [{ text: "private-conversation" }] } });

  process.env[trial] = "1";
  delete process.env[identity];
  delete process.env[memory];
  const snapshot = () => Promise.all([
    db.buildTalk.findMany(), db.buildJob.findMany(), db.buildNode.findMany(), db.buildControl.findMany(), db.buildMemoryEvent.findMany(),
  ]);
  const before = await snapshot();

  await t.test("Home lists actionable work and Work preserves real progress, blockers and results", async () => {
    const home = await panel("?view=home&app=estio");
    assert.equal(home.view, "home");
    assert.deepEqual(home.attention.items.map(row => row.title), ["Review Estio proposal"]);
    assert.deepEqual(home.blockers.items.map(row => row.status).sort(), ["blocked-lease-expired", "deploy-blocked"]);
    assert.doesNotMatch(JSON.stringify(home), /private-|Review Substo proposal|Review mixed-edition result|Inspect queued work/);
    const work = await panel("?view=work");
    assert.equal(work.view, "work");
    assert.deepEqual(work.attention.items.map(row => row.status).sort(), ["proposed", "proposed", "review"]);
    assert.deepEqual(work.progress.items.map(row => row.status), ["approved"]);
    assert.deepEqual(work.results.items.map(row => row.status).sort(), ["external-done", "merged"]);
    const done = work.results.items.find(row => row.status === "merged");
    assert.deepEqual(done?.story?.achieved, ["Preserved the note."]);
    assert.equal(done?.evidence, "passed");
    assert.doesNotMatch(JSON.stringify(work), /private-|updatedAt.*by/);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("Playbook exposes approved decisions and current instructions without private sources", async () => {
    const playbook = await panel("?view=playbook&app=estio");
    assert.equal(playbook.view, "playbook");
    assert.equal(playbook.approved.status, "complete");
    assert.deepEqual(playbook.approved.items.map(row => row.text), ["Guidance for estio."]);
    assert.equal(playbook.approved.items[0].source, undefined);
    const requested = await expect(get("?view=playbook&app=estio", { [playbookSourcesHeader]: "v1" }), 200);
    const source = requested.approved.items[0].source;
    assert.deepEqual(source, { position:3, revision:2, target:{kind:"feature",subjectId,nodeRevision:2,app:"estio"} });
    assert.doesNotMatch(JSON.stringify(requested), /private-|note-estio|rule-estio|draft-estio|accept-estio/);
    const wrong = structuredClone(requested);
    wrong.approved.items[0].source.target.app="substo";
    assert.equal(ownerPanel.safeParse(wrong).success,false);
    assert.deepEqual(await expect(get("?view=playbook&app=estio", { [playbookSourcesHeader]: "unknown" }),200), playbook);
    assert.equal(playbook.instructions[0].source, "saved");
    assert.equal(playbook.instructions[1].source, "default");
    assert.deepEqual(playbook.repositoryGuidance, ["AGENTS.md"]);
    assert.doesNotMatch(JSON.stringify(playbook), /private-|Guidance for both\.|Guidance for substo\./);
    const all = await panel("?view=playbook");
    assert.equal(all.view, "playbook");
    assert.equal(all.approved.status, "complete");
    assert.deepEqual(all.approved.items.map(row => row.app).sort(), ["estio", "substo"]);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("Settings separates saved configuration from effective lookup permissions", async () => {
    process.env[setup] = "1";
    const settings = await panel("?view=settings&app=substo");
    assert.equal(settings.view, "settings");
    assert.equal(settings.app, "substo");
    assert.deepEqual(settings.project, {
      name: "Estio and Substo", editions: ["estio", "substo"], repositories: ["github.com/substo/estio"],
    });
    assert.equal(settings.queue, "enabled");
    assert.equal(settings.dailyReview, "on");
    assert.equal(settings.autopilot, "record");
    assert.deepEqual(settings.worker, { lastSeenAt: time });
    assert.deepEqual(settings.inventory, { scannedAt: time, head });
    assert.deepEqual(settings.permissions, {
      role: "owner", execution: "off", externalReports: "off", reviewCapture: "off", workflowActions: "off", pilotSetup: "available",
    });
    assert.doesNotMatch(JSON.stringify(settings), /private-/);
    assert.deepEqual(await snapshot(), before);
    delete process.env[setup];
  });

  await t.test("busy lanes keep independent limits and invalid output does not disclose stored data", async () => {
    await db.buildJob.createMany({ data: Array.from({ length: 18 }, (_, index) => ({
      projectId, key: `completed-${index}`, state: "done", spec: job,
    })) });
    const data = await panel("?view=work");
    assert.equal(data.view, "work");
    assert.equal(data.results.items.length, 16);
    assert.equal(data.results.more, true);
    assert.equal(data.attention.items.length, 3);
    assert.equal(data.attention.more, false);

    const malformed = await db.buildJob.create({
      data: { projectId, key: "malformed", state: "proposed", spec: { ...job, title: { "private-stored-key": true } } },
    });
    assert.deepEqual(await expect(get("?view=home"), 503), { error: "DearBuild panel unavailable" });
    await db.buildJob.delete({ where: { id: malformed.id, projectId } });
  });

  await t.test("a membership revocation while Work is reading discards the response", async () => {
    const result = await blocked('LOCK TABLE "BuildJob" IN ACCESS EXCLUSIVE MODE',
      () => get("?view=work"), async tx => {
        await tx.buildProjectMember.updateMany({ data: { revokedAt: new Date() } });
      });
    assert.equal(result.status, 403);
    assert.deepEqual(await result.json(), { error: "Forbidden" });
  });

  assert.equal(network.mock.callCount(), 0);
});
