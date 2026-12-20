import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, renameSync, rmSync } from "node:fs";
import test from "node:test";
import type { RoutingCandidate } from "./routing-inspection";
import { previewRouting, type RoutingPreviewInput } from "./routing-preview";
import type { InspectionProbe } from "./talk-destination";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import { importVideo } from "./test-fixtures/library-routing.test.data";
import { git } from "./test-fixtures/talk-checkout.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("inspect one filed Library request without access to thread contents", { skip: !bin, timeout: 90000 }, async t => {
  const { db, session, entry, event, blocked, network, inspectRoutingCandidate, run, root, worktreePath, fileUnder,
    search, selected, talk, profile, alternate, worker, control, evidence, receipt, probes, forbidden, fixture, state, denied }
    = await inspectionFixture(t, bin!);
  const { projectId } = selected;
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
    for (const key of Object.keys(fixture().enrollment)) {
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
