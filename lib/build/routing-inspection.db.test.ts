import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, renameSync, rmSync } from "node:fs";
import test from "node:test";
import { profileSpec } from "./contract";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { RoutingCandidate } from "./routing-inspection";
import { previewRouting, type RoutingPreviewInput } from "./routing-preview";
import { scanSources, sourceFileId } from "./scanner";
import type { InspectionAuthority, InspectionProbe } from "./talk-destination";
import { importVideo, preserveNotes } from "./test-fixtures/library-routing.test.data";
import { git, identity, syntheticCheckout } from "./test-fixtures/talk-checkout.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const event = { projectId: "estio-pilot", editionKey: "estio", eventId: preserveNotes.eventId } as const;
const selected = { ...event, classificationRevision: 1, subject: importVideo, talkId: "keep-notes" };
const search = { ...importVideo, id: "synthetic-search" };
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const at = "2026-12-19T13:00:00.000Z";
const profile = profileSpec.parse({
  id: "approved", provider: "fixture", model: "planner", account: "default", billing: "subscription",
  options: { reasoningEffort: "high" }, enabled: true, quotaBucket: "local", taskTypes: ["review"],
  tools: ["git-read"], dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const denied = { status: "unavailable", destination: "denied", reason: "The discussion could not be verified." };

test("inspect one filed Library request without access to thread contents", { skip: !bin, timeout: 90000 }, async t => {
  const { db, sql, admin, request, session, blocked } = await reviewFixture(t, bin!);
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  const { inspectRoutingCandidate } = await import("./routing-inspection");
  const { readRoutingAssociationEvidence } = await import("./routing-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { associationEvidenceDigest, appendReviewNoteAssociation } = await import("./review-note-association-storage");
  const { readLibraryNoteFeatures } = await import("./review-note-features");
  const { reconcile } = await import("./store");
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  const gate = "DEARBUILD_OWNER_MEMORY_ENABLED", saved = process.env[gate];
  t.after(() => { if (saved === undefined) delete process.env[gate]; else process.env[gate] = saved; });
  process.env[gate] = "1";
  const entry = { actor: admin, sessionId: session.sessionId, request: request({
    headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-studio-tenant": null },
  }) };
  const { root, checkout, worktreePath, base, binding } = syntheticCheckout(t);
  const { projectId, editionKey, eventId } = event;
  const owner = { ...event, authorId: admin.internalUserId };
  run(`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const release = { revision: base, buildId: "fixture", fingerprint: "b".repeat(64), at, slot: "blue" } as const;
  const data = reviewNoteColumns(Buffer.from(JSON.stringify(preserveNotes)), {
    projectId, editionKey, reviewerId: owner.authorId, origin, environment: "production",
    sessionVerifier: "d".repeat(64), release,
  });
  assert.ok(data);
  const savedNote = await db.buildReviewNote.create({ data });
  await reconcile(admin.project, scanSources(base, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const pageSourceRevision = (page.spec as { sourceRevision: string }).sourceRevision;
  const targets = [importVideo, search];
  const links = targets.map(({ id }) => ({
    id: "contains-" + id, fromId: pageId, toId: id, kind: "contains" as const,
    evidence: { coverage: "confirmed" as const, source: "Owner described feature",
      revision: [pageId, page.revision, pageSourceRevision].join(":") },
  }));
  await db.buildNode.createMany({ data: targets.map(({ id, revision }, index) => ({
    projectId, id, revision, spec: {
      kind: "feature", coverage: "confirmed", naming: "owner", name: index ? "Search sources" : "Import video",
      purpose: "fixture", app: "estio", product: "studio", intent: "Keep notes", observed: "fixture",
      journey: "Test", sourceRefs: [], sourceRevision: "unobserved", freshness: "unknown", checks: [],
      productIdentity: { version: 1, primaryArea: "Studio",
        confirmations: [{ actorId: owner.authorId, at, revision: 2, aliases: [], priorKeys: [] }] },
    },
  })) });
  await db.buildEdge.createMany({ data: links.map(link => ({ ...link, projectId })) });
  const choices = await readLibraryNoteFeatures(eventId, entry);
  assert.ok(choices && !choices.partial);
  const review = { choices, links, pageId, pageRevision: page.revision, pageSourceRevision, inventoryHead: base };
  const fileUnder = (expectedRevision: number, { id, revision }: typeof importVideo | typeof search, idea = false) =>
    appendReviewNoteAssociation(db, owner, { expectedRevision, changeId: randomUUID(), target: { id, revision },
      disposition: idea ? "idea" : "request", reason: "private", evidenceDigest: associationEvidenceDigest(owner, review) }, review);
  await fileUnder(0, importVideo);

  const talk = { projectId, id: selected.talkId, threadId: "private-thread", state: "idle", base, profile,
    title: "Private", messages: [{ role: "owner", text: "Send now" }],
    plan: { at, subject: importVideo, items: [], runId: "", started: [] } };
  await db.buildTalk.create({ data: talk });
  const alternate = { ...profile, id: "other", model: "other" };
  const worker = { id: "mac", head: base, scannedAt: at,
    catalog: [profile, alternate].map(({ model, provider }) => ({ model, provider, name: model })) };
  const control = { profiles: [profile, alternate], revision: 7, worker };
  await db.buildControl.update({ where: { id: "build" }, data: control });
  const evidence = await readRoutingAssociationEvidence(entry, eventId);
  assert.ok(evidence);
  const receipt = { ...event, status: "accepted", recordedAt: savedNote.recordedAt.toISOString() } as const;

  const probes: unknown[][] = [], forbidden: PropertyKey[] = [];
  function fixture() {
    const enrollment = structuredClone(binding);
    const assignment = {
      operation: "inspect", talkId: "keep-notes", binding: structuredClone(binding), threadId: "private-thread",
      branch: "build/discuss", worktreePath, worktreeId: identity(worktreePath), base, latestRunId: "run-1",
      profile: structuredClone(profile), assignmentId: "a1", admissionId: "m1", expiresAtMs: Date.now() + 60000, policyRevision: 7,
    };
    const admission = { assignmentId: "a1", admissionId: "m1", expiresAtMs: assignment.expiresAtMs, policyRevision: 7,
      operation: "inspect", binding: structuredClone(binding) };
    const local: InspectionAuthority = {
      binding: () => enrollment, assignment: talkId => talkId === "keep-notes" ? assignment : null, admission: () => admission,
    };
    const metadata = {
      environmentId: "local", projectId: "project", threadId: "private-thread", branch: "build/discuss", worktreePath, checkout,
      providerInstanceId: "fixture", model: "planner", account: "default", billing: "subscription",
      options: { reasoningEffort: "high" }, tools: ["git-read"], latestRunId: "run-1", activeRunId: null,
      pendingRequestCount: 0, waitingForInput: false, archived: false, settled: false, snoozed: false, status: "completed",
      workerId: "mac", assignmentId: "a1", admissionId: "m1", profileId: "approved", canInspect: true, source: "planning",
    };
    const response = { observe: async (): Promise<unknown> => metadata };
    const probe = new Proxy<InspectionProbe>({
      capability: "talk-metadata-v1", async metadataOnly(...args) { probes.push(args); return response.observe(); },
    }, { get(target, prop, receiver) {
      if (!Object.hasOwn(target, prop)) { forbidden.push(prop); throw new Error("Forbidden operation"); }
      return Reflect.get(target, prop, receiver);
    } });
    const inspect = (input: RoutingCandidate = selected) => inspectRoutingCandidate(entry, input, local, probe);
    async function deny(expectedCalls = 0, input: RoutingCandidate = selected) {
      const count = probes.length;
      assert.deepEqual(await inspect(input), denied);
      assert.equal(probes.length - count, expectedCalls);
    }
    return { enrollment, assignment, admission, local, metadata, response, probe, inspect, deny };
  }

  const state = () => Promise.all([db.buildTalk.findMany(), db.buildJob.findMany(), db.buildControl.findMany(),
    db.buildReviewNote.findMany(), db.buildReviewNoteAssociation.findMany(), db.buildRoutingInbox.findMany(),
    db.buildRoutingAttempt.findMany(), db.buildRoutingReceipt.findMany(), db.buildMemoryEvent.findMany()]);
  const before = await state();
  await t.test("the current CLI, missing probe and list-only harness stay disconnected", async () => {
    const f = fixture();
    for (const capability of [undefined, "t3-cli", "thread-list"]) {
      const unsupported = { capability, metadataOnly() { forbidden.push("CLI"); } } as unknown as InspectionProbe;
      assert.equal((await inspectRoutingCandidate(entry, selected, f.local, unsupported)).status, "unsupported");
    }
    assert.equal((await inspectRoutingCandidate(entry, selected, f.local)).status, "unsupported");
    assert.equal(probes.length, 0);
  });

  await t.test("only the exact candidate contributes a destination to preview, without loading content", async () => {
    run(`ALTER TABLE "BuildTalk" RENAME COLUMN messages TO inaccessible;
      ALTER TABLE "BuildTalk" RENAME COLUMN title TO hidden;
      ALTER TABLE "BuildReviewNote" RENAME COLUMN comment TO hidden;
      ALTER TABLE "BuildReviewNote" RENAME COLUMN goal TO inaccessible`);
    try {
      for (const [status, kind] of [["idle", "suggest"], ["busy", "wait"], ["question", "hold"]]) {
        const f = fixture();
        if (status !== "idle") Object.assign(f.metadata, { status: "running", activeRunId: "run-1" });
        if (status === "question") Object.assign(f.metadata, { status: "waiting", pendingRequestCount: 1, waitingForInput: true });
        const result = await f.inspect();
        assert.equal(result.status, status);
        assert.deepEqual(Object.keys(result).sort(), ["destination", "reason", "status"]);
        const row = { ...evidence.snapshot.conversations[0], destination: result.destination };
        const snapshot: RoutingPreviewInput["snapshot"] = { ...evidence.snapshot, conversations: [row] };
        assert.deepEqual(previewRouting({ ...evidence, receipt, snapshot }).kind, "hold");
        // Only this fixture supplies independent outcome, coverage, readiness and history.
        const decision = previewRouting({ receipt, association: { ...evidence.association, outcome: "verified" },
          delivery: { ...event, state: "none" }, snapshot: { ...snapshot, coverage: "complete", worker: "online",
            conversations: [{ ...row, outcome: "match" }] } });
        assert.equal(decision.kind, kind);
        if (decision.kind === "hold") assert.equal(decision.reason, "blocked");
      }
      assert.equal(probes.length, 3);
    } finally {
      run(`ALTER TABLE "BuildTalk" RENAME COLUMN inaccessible TO messages;
        ALTER TABLE "BuildTalk" RENAME COLUMN hidden TO title;
        ALTER TABLE "BuildReviewNote" RENAME COLUMN hidden TO comment;
        ALTER TABLE "BuildReviewNote" RENAME COLUMN inaccessible TO goal`);
    }
  });

  await t.test("reject wrong or conflicting assignments, admissions and requests before any probe", async () => {
    for (const change of [{ talkId: "other" }, { threadId: "wrong" }, { operation: "send" }, { operation: "history" },
      { threadId: "external-t3:thread" }, { base: "b".repeat(40) }, { branch: "build/moved" }, { profile: alternate },
      { profile: { ...profile, quality: 1 } }, { latestRunId: null }, { assignmentId: "other" }, { admissionId: "other" }]) {
      const f = fixture();
      Object.assign(f.assignment, change);
      await f.deny();
    }
    for (const key of Object.keys(binding)) {
      const f = fixture();
      Object.assign(f.enrollment, { [key]: "other" });
      await f.deny();
    }
    for (const change of [{ operation: "start" }, { admissionId: "other" }, { binding: null }, { revoked: true }]) {
      const f = fixture();
      Object.assign(f.admission, change);
      await f.deny();
    }
    for (const change of [{ eventId: randomUUID() }, { classificationRevision: 2 }, { subject: search },
      { projectId: "other" }, { editionKey: "substo" }, { talkId: "execution-mirror" }, { talkId: "external-t3:other" },
      { talkId: "thread:private-thread" }, { talkId: randomUUID() }, { prompt: "forbidden" }, { threadId: "private-thread" }]) {
      await fixture().deny(0, { ...selected, ...change } as RoutingCandidate);
    }
    const changed = fixture();
    changed.assignment.binding.workerId = changed.enrollment.workerId = changed.admission.binding.workerId = "other";
    await changed.deny();
    const f = fixture();
    f.assignment.expiresAtMs = f.admission.expiresAtMs = Date.now() - 1;
    await f.deny();
    f.local.assignment = () => [f.assignment, f.assignment];
    await f.deny();
  });

  await t.test("malformed, incomplete or substituted metadata never triggers fallback or access to content", async () => {
    for (const change of [{ projectId: "other" }, { environmentId: "other" }, { threadId: "other" }, { branch: "build/other" },
      { workerId: "other" }, { assignmentId: "other" }, { admissionId: "other" }, { profileId: "other" }, { model: "other" },
      { providerInstanceId: "other" }, { options: {} }, { tools: ["git-read", "code-write"] }, { canInspect: false },
      { account: "other" }, { billing: "api" }, { source: "external" }, { archived: true }, { settled: true }, { snoozed: true },
      { status: "running" }, { status: "running", activeRunId: "other" }, { pendingRequestCount: 1 }, { waitingForInput: true },
      { status: "waiting", activeRunId: "run-1", waitingForInput: true, pendingRequestCount: -1 }, { messages: [] }]) {
      const f = fixture();
      Object.assign(f.metadata, change);
      await f.deny(1);
    }
    for (const key of Object.keys(fixture().metadata)) {
      const f = fixture();
      Reflect.deleteProperty(f.metadata, key);
      await f.deny(1);
    }
    const f = fixture();
    f.response.observe = async () => ({ projectId: "project", threadId: "private-thread", providerInstanceId: "fixture",
      model: "planner", status: "completed", latestRunId: "run-1" });
    await f.deny(1);
    f.response.observe = async () => { throw new Error("private diagnostic"); };
    await f.deny(1);
  });
  assert.deepEqual(await state(), before);

  await t.test("replace a binding, admission, assignment or directory during the metadata wait", async () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => { f.probe.metadataOnly = async () => f.metadata; },
      (f: ReturnType<typeof fixture>) => { f.enrollment.environmentId = "moved"; },
      (f: ReturnType<typeof fixture>) => { f.admission.admissionId = f.assignment.admissionId = "replacement"; },
      (f: ReturnType<typeof fixture>) => { f.assignment.profile.quality = 1; },
      (f: ReturnType<typeof fixture>) => { f.assignment.threadId = "new"; },
      () => { renameSync(worktreePath, root + "/old"); cpSync(root + "/old", worktreePath, { recursive: true }); },
    ]) {
      const f = fixture();
      f.response.observe = async () => { change(f); return f.metadata; };
      await f.deny(1);
    }
    rmSync(worktreePath, { recursive: true });
    renameSync(root + "/old", worktreePath);
    git(worktreePath, "branch", "-m", "build/other");
    await fixture().deny();
    git(worktreePath, "branch", "-m", "build/discuss");
  });

  await t.test("a duplicate or external report cannot supply or share a planning destination", async () => {
    await db.buildTalk.create({ data: { ...talk, id: "duplicate" } });
    await fixture().deny();
    await db.buildTalk.delete({ where: { id: "duplicate" } });
    await db.buildJob.create({ data: { projectId, id: "report", key: "report", state: "external-done", spec: {},
      checkpoint: { t3: { threadId: talk.threadId } } } });
    await fixture().deny();
    await db.buildJob.delete({ where: { id: "report" } });
  });

  await t.test("the current ledger, saved model and operator must survive both reads", async () => {
    const setControl = (data: object) => db.buildControl.update({ where: { id: "build" }, data });
    for (const data of [{ profiles: [alternate] }, { profiles: [{ ...profile, enabled: false }, alternate] },
      { worker: { ...worker, workerAdmission: { state: "revoked" } } },
      { worker: { ...worker, catalog: [] } }, { worker: { ...worker, catalog: worker.catalog.slice(1) } }, { worker: { ...worker, id: "other" } }, { revision: 8 }]) {
      await setControl(data);
      await fixture().deny();
      await setControl(control);
    }
    const updateTalk = (data: object) => db.buildTalk.update({ where: { id: talk.id }, data });
    for (const state of ["queued", "thinking", "waiting"]) {
      await updateTalk({ state });
      assert.equal((await fixture().inspect()).status, state === "waiting" ? "question" : "busy");
    }
    await updateTalk({ state: "idle" });
    for (const change of [
      () => setControl({ profiles: [alternate] }),
      () => updateTalk({ threadId: "new" }),
      () => updateTalk({ threadId: talk.threadId }),
      () => { session.sessionId = "replacement"; },
      () => run('UPDATE "BuildProjectMember" SET role=role'),
      () => run('UPDATE "BuildProjectMember" SET "revokedAt"=now()'),
    ]) {
      const f = fixture();
      f.response.observe = async () => { await change(); return f.metadata; };
      await f.deny(1);
      session.sessionId = entry.sessionId;
      run('UPDATE "BuildProjectMember" SET "revokedAt"=NULL');
      await setControl(control);
      await updateTalk({ threadId: talk.threadId });
    }
    const f = fixture(), n = probes.length;
    assert.deepEqual(await blocked('LOCK TABLE "BuildTalk" IN ACCESS EXCLUSIVE MODE', () => f.inspect(),
      async () => { f.admission.admissionId = "replacement"; }), denied);
    assert.equal(probes.length, n);
  });

  await t.test("a correction to Search sources invalidates the pinned Import video request", async () => {
    const f = fixture();
    f.response.observe = async () => { await fileUnder(1, search); return f.metadata; };
    await f.deny(1);
    await fixture().deny();
    await fixture().deny(0, { ...selected, classificationRevision: 2, subject: search });
    await fileUnder(2, importVideo, true);
    await fixture().deny(0, { ...selected, classificationRevision: 3 });
    await fileUnder(3, importVideo);
    await fixture().deny();
    assert.equal((await fixture().inspect({ ...selected, classificationRevision: 4 })).status, "idle");
  });
  for (const args of probes) assert.deepEqual(args, [{ environmentId: "local", projectId: "project", threadId: "private-thread" }]);
  assert.deepEqual(forbidden, []);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual((await state()).slice(5), before.slice(5));
});
