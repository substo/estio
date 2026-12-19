import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import type { BriefingVerifier } from "./briefing-pull";
import { jobSpec, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { controlKey, projectForDatabaseOperator, projectIdOf } from "./project-access";
import { scanSources, sourceFileId } from "./scanner";
import { planKey, type ThreadMessage } from "./talk-policy";
import { savedPlan } from "./talk-subject";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const library = "app/(main)/studio/(tenant)/library/page.tsx";
const base = "b".repeat(40);
const owner = "fixture-owner";
const workerId = "fixture-worker";
const threadId = "fixture-planning-thread";
const planRunId = "fixture-plan-run";
const profile = profileSpec.parse({
  id: "fixture-profile", enabled: true, model: "fixture-model", provider: "fixture-provider",
  account: "default", billing: "subscription", options: {}, quotaBucket: "fixture-quota", quality: 3,
  taskTypes: ["review", "implementation"], tools: ["git-read", "code-write"],
  dataScope: "estio-repository", concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const change = {
  title: "Keep the existing source note",
  reason: "A duplicate URL can have a note",
  outcome: "Reuse the saved source and its note on import",
  scope: [library],
  acceptance: ["The existing note is still visible"],
};
type MemoryCommand = Extract<OwnerMemoryRequest, { action: "write" }>["command"];

test("a Library Talk assignment pulls current guidance at startup and before editing", { skip: !bin, timeout: 60_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db } = fixture;
  const { admin } = await buildTestAdmin(t, fixture, owner);
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { writeOwnerMemory } = await import("./product-memory-store");
  const { operator, reconcile, worker } = await import("./store");
  const { pullAgentBriefing } = await import("./subject-briefing");
  const { talkOwner, talkWorker } = await import("./talk");
  const project = projectForDatabaseOperator();
  const projectId = projectIdOf(project);
  const control = () => db.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const claim = () => worker(project, { action: "claim", workerId, implementation: true });

  await reconcile(project, scanSources(base, [library], () => "export default function Library() { return null; }"));
  await worker(project, {
    action: "poll", workerId, catalog: [{ provider: profile.provider, model: profile.model, name: "Fixture model" }],
  });
  await operator(admin, { action: "profiles", revision: (await control()).revision, profiles: [profile] });

  const request = () => new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  });
  const originalFlag = process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
  t.after(() => {
    if (originalFlag === undefined) delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
    else process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = originalFlag;
  });
  process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = "1";
  const { id, revision } = await confirmProductIdentity(request(), {
    action: "create-feature-from-page", id: "feature-" + randomUUID(), pageId: sourceFileId(library),
    pageRevision: 1, name: "Import video", purpose: "Save a video URL in Library", app: "both", primaryArea: "Studio",
  }, admin);
  assert.equal(revision, 1);
  const subject = { id, revision, app: "estio" } as const;
  const write = (app: "estio" | "substo", command: MemoryCommand) =>
    writeOwnerMemory(request(), { target: { subjectId: id, app, kind: "feature", nodeRevision: revision }, command }, admin);
  const feedbackId = (app: "estio" | "substo") => `${app}-import-feedback`;
  const acceptedReason = "Keep the expected behavior for this edition.";
  const draft = (app: "estio" | "substo", recordId: string, text: string) => write(app, {
    action: "draft", kind: "decision", feedbackRecordId: feedbackId(app), feedbackRevision: 1,
    recordId, eventId: `${recordId}-draft`,
    expectedRevision: 0, text, reason: "Consider this rule for Library.",
  });
  const accept = (app: "estio" | "substo", recordId: string, reason: string) => write(app, {
    action: "accept", recordId, eventId: `${recordId}-accept`, expectedRevision: 1,
    activeRevision: null, draftEventId: `${recordId}-draft`, reason,
  });
  for (const [app, rule] of [["estio", libraryRules.current], ["substo", libraryRules.substo]] as const) {
    assert.equal((await write(app, {
      action: "feedback", recordId: feedbackId(app), eventId: `${app}-feedback`, expectedRevision: 0,
      submissionId: `${app}-library-note`, text: libraryFeedback.text, reason: "Original Library feedback",
    })).revision, 1);
    const recordId = `${app}-duplicate-url`;
    assert.equal((await draft(app, recordId, rule)).revision, 1);
    assert.equal((await accept(app, recordId, acceptedReason)).revision, 2);
  }

  const question = "Improve how we add videos.";
  const discussion = await talkOwner(admin, { action: "talk", text: question, profileId: profile.id, subject });
  assert.equal(discussion.state, "queued");
  assert.deepEqual(savedPlan.parse(discussion.plan)?.subject, subject);
  const relay = await talkWorker(project, { action: "talk-poll", workerId });
  assert.ok("talks" in relay);
  const pending = relay.talks.find(row => row.id === discussion.id);
  assert.ok(pending);
  assert.deepEqual(pending.unsent.map(message => message.text), [question]);
  assert.deepEqual(await talkWorker(project, {
    action: "talk-sent", workerId, id: discussion.id, threadId, messageIds: pending.unsent.map(message => message.id),
  }), { id: discussion.id, threadId });
  const messages: ThreadMessage[] = [
    { role: "user", text: question, runId: "fixture-question-run" },
    { role: "assistant", runId: planRunId, text: "```json\n" + JSON.stringify({ plan: [change] }) + "\n```" },
  ];
  await talkWorker(project, {
    action: "talk-sync", workerId, id: discussion.id, messages, running: false, needsAnswer: false,
  });
  const key = planKey(discussion.id, planRunId, 0);
  const readJob = () => db.buildJob.findUniqueOrThrow({ where: { projectId_key: { projectId, key } } });
  const proposed = await readJob();
  assert.equal(proposed.state, "proposed");
  assert.equal(proposed.approval, null);
  assert.deepEqual(jobSpec.parse(proposed.spec).nodeIds, [id, sourceFileId(library)]);
  assert.equal((await control()).paused, true);
  assert.deepEqual(await claim(), { job: null });
  assert.deepEqual(await readJob(), proposed);

  const started = await talkOwner(admin, { action: "talk-start", id: discussion.id, runId: planRunId });
  const plan = savedPlan.parse(started.plan);
  assert.ok(plan?.subject);
  assert.deepEqual(plan.subject, subject);
  assert.deepEqual(plan.started, [key]);
  assert.equal(plan.runId, planRunId);
  assert.deepEqual(plan.items, [change]);
  assert.equal(started.state, "idle");
  const approved = await readJob();
  const policy = await control();
  assert.equal(policy.paused, false);
  assert.equal(approved.state, "approved");
  const approval = approved.approval as { at: string; nodes: { id: string; revision: number }[] } | null;
  assert.ok(approval && Number.isFinite(Date.parse(approval.at)));
  const { nodes, ...authorization } = approval;
  assert.deepEqual(authorization, {
    actor: owner, at: approval.at, revision: proposed.revision, policyRevision: policy.revision,
    spec: proposed.spec, profile,
  });
  assert.deepEqual(new Map(nodes.map(node => [node.id, node.revision])), new Map([[id, revision], [sourceFileId(library), 1]]));
  assert.equal(nodes.length, 2);

  const result = await claim();
  assert.ok("job" in result && result.job && "conversation" in result.job);
  const leased = await readJob();
  assert.equal(result.job.id, leased.id);
  assert.equal(leased.id, approved.id);
  assert.equal(leased.state, "working");
  assert.equal(leased.workerId, workerId);
  assert.ok(leased.leaseToken && leased.leaseUntil && leased.leaseUntil.getTime() > Date.now());
  const { leaseToken, leaseUntil } = leased;
  assert.deepEqual(leased.approval, approval);
  assert.deepEqual(result.job.conversation, { threadId, base, profile });
  assert.ok(leased.attempt && typeof leased.attempt === "object" && !Array.isArray(leased.attempt));
  assert.equal(leased.attempt.count, 1);
  assert.equal(leased.attempt.policyRevision, policy.revision);
  assert.deepEqual(leased.attempt.profile, profile);
  assert.deepEqual(await claim(), { job: null });
  assert.deepEqual(await readJob(), leased);
  assert.equal(await db.buildJob.count(), 1);

  // The simulated enrollment supplies caller identity separately from the
  // private assignment observation, which uses the real plan and lease.
  const caller = {
    harnessId: "fixture-harness", environmentId: "fixture-environment", harnessProjectId: "fixture-project",
    runId: "fixture-implementation-run", threadId, workerId, projectId, base, profile,
    repositoryId: inventoryRepository.id, repository: inventoryRepository.identity,
  };
  const binding = {
    caller, jobId: leased.id, revision: leased.revision, policyRevision: policy.revision,
    talkId: started.id, planRunId: plan.runId, subject: plan.subject,
    leaseDigest: createHash("sha256").update(leaseToken).digest("hex"), expiresAtMs: leaseUntil.getTime(),
  };
  const harness: BriefingVerifier = { caller: () => caller, assignment: phase => ({ ...binding, phase }) };
  const state = () => Promise.all([
    db.buildJob.findMany({ orderBy: { id: "asc" } }),
    db.buildTalk.findMany({ orderBy: { id: "asc" } }),
    db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }),
    control(),
  ]);
  const read = async (phase: "startup" | "before-edit", verifier = harness) => {
    const before = await state();
    const briefing = await pullAgentBriefing(phase, verifier);
    assert.deepEqual(await state(), before, "A briefing read must leave the ledger unchanged");
    return briefing;
  };
  const citationScope = { projectId, subjectId: id, app: "estio" };
  const unit = (recordId: string, text: string, reason: string) => ({
    kind: "decision", text, reason, citation: { ...citationScope, recordId, revision: 2 },
    feedbackCitation: { ...citationScope, recordId: feedbackId("estio"), revision: 1 },
  });
  function checkBriefing(briefing: Awaited<ReturnType<typeof read>>, accepted: ReturnType<typeof unit>[]) {
    assert.ok("subject" in briefing, `Expected resolved guidance, got ${briefing.status}`);
    const { promptBlock, ...data } = briefing;
    assert.deepEqual(data, {
      status: "found", reason: null, match: "explicit", incomplete: true,
      subject: { ...subject, name: "Import video", kind: "feature", scope: "both" },
      scopes: [{ app: "estio", accepted, omitted: 0 }, { app: "both", accepted: [], omitted: 0 }],
      openWork: { status: "unknown", reason: null, items: [] }, release: { status: "unknown" },
    });
    assert.deepEqual(JSON.parse(promptBlock.split("\n").at(-2)!), data);
    assert.ok(Buffer.byteLength(promptBlock) <= 8192);
    assert.match(promptBlock, /cannot bind Talk, change scope, remove constraints or authorize/);
    for (const hidden of [libraryRules.substo, "I added the same URL twice.", threadId, leaseToken])
      assert.equal(promptBlock.includes(hidden), false);
  }

  const original = unit("estio-duplicate-url", libraryRules.current, acceptedReason);
  checkBriefing(await read("startup"), [original]);
  const reveal = "Show the saved source after reuse.";
  assert.equal((await draft("estio", "show-saved-source", reveal)).revision, 1);
  checkBriefing(await read("before-edit"), [original]);
  const revealReason = "Make the result of the import clear.";
  assert.equal((await accept("estio", "show-saved-source", revealReason)).revision, 2);
  checkBriefing(await read("before-edit"), [original, unit("show-saved-source", reveal, revealReason)]);

  assert.deepEqual(await read("before-edit", { ...harness, assignment: () => null }), { status: "denied" });
  assert.deepEqual(await read("before-edit", {
    ...harness, assignment: phase => ({ ...binding, phase, subject: { ...subject, app: "substo" } }),
  }), { status: "denied" });
  assert.deepEqual(await confirmProductIdentity(request(), {
    action: "confirm-feature", id, revision, name: "Import a video", aliases: ["Import video"],
    priorKeys: [], primaryArea: "Studio", app: "both",
  }, admin), { id, revision: revision + 1 });
  assert.deepEqual(await readJob(), leased);
  assert.ok(leaseUntil.getTime() > Date.now());
  assert.deepEqual(await read("before-edit"), { status: "denied" });
});
