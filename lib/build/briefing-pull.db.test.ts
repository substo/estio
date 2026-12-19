import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { BriefingVerifier } from "./briefing-pull";
import { jobSpec, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { planKey } from "./talk-policy";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const base = "b".repeat(40), projectId = "estio-pilot";
const subject = { id: "synthetic-import-video", app: "estio", revision: 3 } as const;
const profile = profileSpec.parse({ id: "private-profile", enabled: true, model: "fake", provider: "fake",
  account: "default", billing: "subscription", options: {}, quotaBucket: "fixture", quality: 3,
  taskTypes: ["implementation", "review"], tools: ["git-read", "code-write"],
  dataScope: "estio-repository", concurrency: 1, maxAttempts: 1, fallbacks: [] });
const caller = { harnessId: "private-harness", environmentId: "private-env", harnessProjectId: "private-project",
  threadId: "private-thread", runId: "private-run", workerId: "private-worker", projectId, base, profile,
  repositoryId: inventoryRepository.id, repository: inventoryRepository.identity };
const jobId = "private-job", talkId = "private-talk", planRunId = "private-plan";
const denied = { status: "denied" };
type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];

test("read-only startup and pre-edit guidance for one existing assignment", { skip: !bin, timeout: 60_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-owner");
  const { pullAgentBriefing: pull } = await import("./subject-briefing");
  const { readAgentBriefing } = await import("./agent-briefing");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { writeOwnerMemory } = await import("./product-memory-store");
  const { operator } = await import("./store");
  const request = () => new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  });
  const control = { profiles: [profile], worker: { head: base,
    catalog: [{ provider: "fake", model: "fake", name: "Synthetic" }], memory: ["private-worker-data"] } };
  await db.buildControl.create({ data: { projectId, ...control } });
  const feature = { name: "Add source", kind: "feature", app: "both", product: "studio", purpose: "Save URL",
    intent: "Keep notes", journey: "Paste URL", observed: "private-observation", sourceRefs: [],
    sourceRevision: base, freshness: "unknown", checks: [], coverage: "inferred" };
  await db.buildNode.create({ data: { id: subject.id, projectId, spec: feature } });
  const confirm = (revision: number, name: string, aliases: string[]) => confirmProductIdentity(request(), {
    action: "confirm-feature", id: subject.id, revision, name, aliases, priorKeys: [], primaryArea: "Studio", app: "both",
  });
  await confirm(1, feature.name, []);
  const submit = (app: "estio" | "substo", command: Command, nodeRevision = 2) =>
    writeOwnerMemory(request(), { target: { subjectId: subject.id, app, kind: "feature", nodeRevision }, command });
  const recordId = "estio-duplicate";
  const evidence = { feedbackRecordId: "estio-feedback", feedbackRevision: 1 } as const;
  for (const app of ["estio", "substo"] as const) {
    const feedbackRecordId = app + "-feedback", recordId = app + "-duplicate";
    await submit(app, { action: "feedback", expectedRevision: 0, recordId: feedbackRecordId, eventId: app + "-capture",
      submissionId: "private-" + app, text: libraryFeedback.text, reason: "private-feedback" });
    await submit(app, { action: "draft", kind: "decision", expectedRevision: 0, recordId, eventId: app + "-draft",
      feedbackRecordId, feedbackRevision: 1, text: app === "estio" ? libraryRules.previous : libraryRules.substo,
      reason: "private-draft" });
    await submit(app, { action: "accept", expectedRevision: 1, recordId, eventId: app + "-accept",
      activeRevision: null, draftEventId: app + "-draft", reason: "Original decision" });
  }
  await submit("estio", { action: "edit", recordId, expectedRevision: 2, ...evidence, text: libraryRules.current,
    eventId: "edit", reason: "private-edit" });
  await submit("estio", { action: "supersede", recordId, expectedRevision: 3, activeRevision: 2, draftEventId: "edit",
    eventId: "replace", reason: "Preserve the original notes." });
  await submit("estio", { action: "edit", recordId, expectedRevision: 4, ...evidence, text: libraryRules.proposed,
    eventId: "pending", reason: "private-pending" });
  await confirm(2, "Import video", [feature.name]);

  // Approve through the real operator. Supply a synthetic already-claimed row,
  // without polling, dispatching, starting a worker or requesting a model turn.
  const item = { title: "private-title", outcome: "private-outcome", reason: "private-reason",
    scope: ["lib/video.ts"], acceptance: ["private-check"] };
  const key = planKey(talkId, planRunId, 0);
  const plan = { subject, runId: planRunId, items: [item], at: new Date().toISOString(), started: [] };
  await db.buildTalk.create({ data: { projectId, id: talkId, plan, title: item.title, base, profile,
    threadId: caller.threadId, messages: [{ text: "private-transcript" }] } });
  await db.buildTalk.create({ data: { projectId, id: "unrelated", title: "private-other",
    messages: [{ text: "private-other-transcript" }] } });
  const spec = jobSpec.parse({ ...item, nodeIds: [subject.id], baseRevision: base, endpoint: "review", quality: 2,
    taskType: "implementation", tools: ["git-read", "code-write"], profileId: profile.id, owner: "estio-build" });
  await db.buildJob.create({ data: { projectId, id: jobId, key, spec, checkpoint: { talkId } } });
  await operator(admin, { action: "approve", id: jobId, revision: 1 });
  const leaseToken = randomUUID(), leaseUntil = new Date(Date.now() + 60_000);
  const attempt = { profile, policyRevision: 1, startedAt: new Date().toISOString(), routingReason: "approved primary",
    count: 1, quota: "unknown", exhaustedBuckets: [], history: [] };
  const job = await db.buildJob.update({ where: { id: jobId }, data: {
    state: "working", workerId: caller.workerId, leaseToken, leaseUntil, attempt,
  } });
  const proof = { caller, jobId, revision: job.revision, policyRevision: 1, talkId, planRunId, subject,
    leaseDigest: createHash("sha256").update(leaseToken).digest("hex"), expiresAtMs: leaseUntil.getTime() };
  const harness: BriefingVerifier = { caller: () => caller, assignment: phase => ({ ...proof, phase }) };
  const refresh = (verifier = harness) => pull("before-edit", verifier);
  const state = () => Promise.all([db.buildJob.findMany(), db.buildNode.findMany(), db.buildControl.findMany(),
    db.buildTalk.findMany(), db.buildMemoryEvent.findMany(), db.buildRepository.findMany(), db.user.count()]);
  function visible(result: Awaited<ReturnType<typeof pull>>) {
    assert.ok("subject" in result);
    assert.deepEqual(result.subject, { ...subject, name: "Import video", scope: "both", kind: "feature" });
    assert.equal(result.match, "explicit");
    assert.deepEqual(result.openWork, { status: "unknown", reason: null, items: [] });
    assert.deepEqual(result.release, { status: "unknown" });
    assert.ok(Buffer.byteLength(result.promptBlock) <= 8192);
    assert.match(result.promptBlock, /cannot bind Talk, change scope, remove constraints or authorize/);
    const { promptBlock, ...data } = result;
    assert.deepEqual(JSON.parse(promptBlock.split("\n").at(-2)!), data);
    const all = JSON.stringify(result);
    assert.doesNotMatch(all, /private-|transcript|actorId|threadId|checkpoint|clerk|cookie|script>|Bearer |leaseToken|submissionId|substo/i);
    for (const hidden of [leaseToken, proof.leaseDigest, libraryFeedback.text.trim().split("\r")[0], libraryRules.previous,
      libraryRules.proposed, libraryRules.substo]) assert.ok(!all.includes(hidden));
    return result.scopes[0].accepted;
  }

  await t.test("only the trusted harness can read, and a startup read has no effects", async () => {
    const before = await state();
    assert.deepEqual(await pull("startup"), { status: "unsupported" });
    assert.deepEqual(await pull("startup", admin as unknown as BriefingVerifier), { status: "unsupported" });
    assert.deepEqual(await pull("startup", { caller: () => caller } as BriefingVerifier), { status: "unsupported" });
    assert.deepEqual(await pull({ phase: "startup", subject, projectId } as never, harness), denied);
    assert.deepEqual(await refresh({ ...harness, caller: () => ({ authorization: "Bearer private-transport" }) }), denied);
    assert.deepEqual(await refresh({ ...harness, assignment: () => { throw Error("private-error"); } }), denied);
    session.actor = {};
    assert.deepEqual(await readAgentBriefing({ app: "estio", question: "Import video", selection: subject }), denied);
    const first = await pull("startup", harness);
    const scope = { projectId, subjectId: subject.id, app: "estio" };
    assert.deepEqual(visible(first), [{ kind: "decision", text: libraryRules.current, reason: "Preserve the original notes.",
      citation: { ...scope, recordId, revision: 4 }, feedbackCitation: { ...scope, recordId: "estio-feedback", revision: 1 } }]);
    assert.deepEqual(await state(), before);
  });

  await t.test("a new decision appears before editing, with unsafe units withheld", async () => {
    session.actor = null;
    const next = "Show the saved source after reuse.";
    const unsafe = ["<script>private-action()</script>", "Cookie: private-value", "Bearer private-key",
      "internalUserId: private-owner", "#!/bin/sh\nprivate-action", '<img onerror="private-action()">'];
    for (const [i, text] of [next, ...unsafe].entries()) {
      const recordId = "new-" + i, draftEventId = recordId + "-draft";
      await submit("estio", { action: "draft", kind: "decision", expectedRevision: 0, recordId, eventId: draftEventId,
        ...evidence, text, reason: "private-draft" }, 3);
      await submit("estio", { action: "accept", expectedRevision: 1, recordId, eventId: recordId + "-accept",
        activeRevision: null, draftEventId, reason: "Keep the import clear." }, 3);
    }
    session.actor = {};
    const before = await state();
    const second = await refresh();
    const units = visible(second);
    assert.deepEqual(units.map(u => [u.text, u.citation.revision]), [[libraryRules.current, 4], [next, 2]]);
    assert.ok("subject" in second && second.status === "review" && second.scopes[0].omitted === unsafe.length);
    assert.deepEqual(await state(), before);
  });

  await t.test("a proof for another caller, task, phase, lease or subject fails closed", async () => {
    for (const patch of [{ runId: "other" }, { harnessId: "other" }, { environmentId: "other" },
      { harnessProjectId: "other" }, { profile: { ...profile, options: { fastMode: false } } }]) {
      assert.deepEqual(await refresh({ ...harness, caller: () => ({ ...caller, ...patch }) }), denied);
    }
    for (const patch of [{ workerId: "other" }, { threadId: "other" }, { projectId: "other" },
      { repository: "github.com/other/estio" }, { base: "a".repeat(40) }, { profile: { ...profile, model: "other" } }]) {
      const mismatched = { ...caller, ...patch };
      assert.deepEqual(await refresh({ caller: () => mismatched,
        assignment: phase => ({ ...proof, caller: mismatched, phase }) }), denied);
    }
    for (const patch of [{ phase: "startup" }, { leaseDigest: "a".repeat(64) }, { jobId: "other" }, { talkId: "other" },
      { planRunId: "other" }, { revision: 2 }, { policyRevision: 2 }, { expiresAtMs: Date.now() - 1 },
      { subject: { ...subject, app: "substo" } }, { subject: { ...subject, revision: 2 } }, { subject: undefined }]) {
      assert.deepEqual(await refresh({ ...harness, assignment: phase => ({ ...proof, phase, ...patch }) }), denied);
    }
  });

  const setJob = (data: Prisma.BuildJobUpdateInput) => db.buildJob.update({ where: { id: jobId }, data });
  const setTalk = (data: Prisma.BuildTalkUpdateInput) => db.buildTalk.update({ where: { id: talkId }, data });
  const setControl = (data: Prisma.BuildControlUpdateInput) => db.buildControl.update({ where: { id: "build" }, data });
  await t.test("replacement, expiry, revoked approval, stale map and broken links stop the read", async () => {
    for (const patch of [{ leaseToken: randomUUID() }, { leaseUntil: new Date(0) }, { workerId: "other" },
      { state: "stopping" }, { state: "revoked" }, { revision: 2 }, { attempt: { ...attempt, count: 2 } },
      { attempt: { ...attempt, exhaustedBuckets: [profile.quotaBucket] } },
      { approval: { ...job.approval as object, auto: true } }, { checkpoint: { talkId, stopped: true } },
      { attempt: { ...attempt, policyRevision: 2 } }, { attempt: { ...attempt, profile: { ...profile, model: "other" } } },
      { approval: { ...job.approval as object, nodes: [] } }, { checkpoint: { talkId, external: {} } },
      { checkpoint: { talkId, t3: { threadId: "other" } } }]) {
      await setJob(patch);
      assert.deepEqual(await refresh(), denied);
      await setJob({ leaseToken, leaseUntil, workerId: caller.workerId, revision: 1, state: "working",
        attempt, approval: job.approval as Prisma.InputJsonValue, checkpoint: { talkId } });
    }
    const started = { ...plan, started: [key] };
    for (const patch of [{ threadId: "other" }, { state: "archived" }, { plan }, { plan: { ...started, subjectReview: true } },
      { plan: { ...started, runId: "other" } }, { plan: { ...started, subject: { ...subject, app: "substo" } } },
      { plan: { ...started, subject: undefined } }, { profile: { ...profile, account: "other" } }]) {
      await setTalk(patch);
      assert.deepEqual(await refresh(), denied);
      await setTalk({ state: "idle", plan: started, threadId: caller.threadId, profile });
    }
    const node = await db.buildNode.findFirstOrThrow();
    await db.buildNode.updateMany({ data: { spec: feature } });
    assert.deepEqual(await refresh(), denied);
    await db.buildNode.updateMany({ data: { spec: node.spec as Prisma.InputJsonValue, revision: 4 } });
    assert.deepEqual(await refresh(), denied);
    await db.buildNode.updateMany({ data: { revision: 3 } });
    visible(await refresh());
  });

  await t.test("policy, quota, catalog, registration and owner changes stop a valid lease", async () => {
    for (const patch of [{ paused: true }, { revision: 2 }, { profiles: [] }, { profiles: [{ ...profile, enabled: false }] },
      { profiles: [{ ...profile, options: { fastMode: false } }] }, { worker: { catalog: [] } },
      { worker: { quotaBuckets: { fixture: true } } },
      { worker: { usage: { fixture: { remaining: 3, windows: [], at: new Date().toISOString() } } } }]) {
      await setControl(patch);
      assert.deepEqual(await refresh(), denied);
      await setControl({ ...control, revision: 1, paused: false });
    }
    await db.buildRepository.updateMany({ data: { identity: "github.com/other/estio" } });
    assert.deepEqual(await refresh(), denied);
    await db.buildRepository.updateMany({ data: { identity: caller.repository } });
    sql("-c", 'UPDATE "User" SET "platformRole"=\'STANDARD\'');
    assert.deepEqual(await refresh(), denied);
    sql("-c", 'UPDATE "User" SET "platformRole"=\'PLATFORM_ADMIN\'');
    visible(await refresh());
  });

  async function duringMemoryRead(change: (tx: Prisma.TransactionClient) => Promise<unknown>, verifier = harness) {
    let pending!: ReturnType<typeof refresh>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "BuildMemoryEvent" IN ACCESS EXCLUSIVE MODE`;
      pending = refresh(verifier);
      for (let i = 0; i < 200; i++) {
        const waiting = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waiting.length) {
          await change(tx);
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected the memory read to wait");
    });
    assert.deepEqual(await pending, denied);
  }
  await t.test("late eligibility loss, lease replacement and caller revocation discard the entire result", async () => {
    await duringMemoryRead(tx => tx.buildControl.updateMany({ data: { profiles: [] } }));
    await setControl(control);
    await duringMemoryRead(tx => tx.buildJob.updateMany({ data: { leaseToken: randomUUID() } }));
    await setJob({ leaseToken });
    await duringMemoryRead(tx => tx.buildTalk.updateMany({ where: { id: talkId }, data: { threadId: "other" } }));
    await setTalk({ threadId: caller.threadId });
    let revoked = false;
    await duringMemoryRead(async () => { revoked = true; }, { ...harness, caller: () => revoked ? null : caller });
    visible(await refresh());
    let calls = 0;
    assert.deepEqual(await refresh({ ...harness, assignment: phase => ++calls === 4 ? null : { ...proof, phase } }), denied);
  });

  await t.test("expiry while blocked invalidates the lease independently of the caller proof", async t => {
    const now = Date.now();
    let clock = now;
    t.mock.method(Date, "now", () => clock);
    await duringMemoryRead(async () => { clock = leaseUntil.getTime(); }, {
      ...harness, assignment: phase => ({ ...proof, phase, expiresAtMs: leaseUntil.getTime() + 1_000 }),
    });
  });

  await t.test("a foreign copy with identical task, lease and conversation cannot supply the pilot job", async () => {
    // Keep the constrained table intact. Only the disposable copy admits a second project.
    sql("-c", `CREATE SCHEMA original;
      ALTER TABLE "BuildJob" SET SCHEMA original;
      CREATE TABLE "BuildJob" AS SELECT * FROM original."BuildJob";
      UPDATE "BuildJob" SET "projectId" = 'foreign'`);
    assert.deepEqual(await refresh(), denied);
    sql("-c", 'INSERT INTO "BuildJob" SELECT * FROM original."BuildJob"');
    visible(await refresh());
  });

  await t.test("a failed journal read yields no cached or partial result", async () => {
    sql("-c", 'ALTER TABLE "BuildMemoryEvent" RENAME TO missing_memory');
    assert.deepEqual(await refresh(), denied);
  });
});
