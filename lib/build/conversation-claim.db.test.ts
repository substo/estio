import assert from "node:assert/strict";
import test from "node:test";
import { jobSpec, nodeSpec, profileSpec } from "./contract";
import { controlKey, projectForDatabaseOperator, projectIdOf } from "./project-access";
import { scanSources, sourceFileId } from "./scanner";
import { planKey, type ThreadMessage } from "./talk-policy";
import type { TalkMessage, TalkPlan } from "./talk";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const head = "b".repeat(40);
const owner = "fixture-owner";
const workerId = "fixture-worker";
const source = "app/studio/fixture-library/page.tsx";
const helper = "lib/fixture-library.ts";
const nodeId = sourceFileId(source);
const helperId = sourceFileId(helper);
const profile = profileSpec.parse({
  id: "fixture-profile", enabled: true, provider: "fixture-provider", account: "fixture-account",
  billing: "subscription", model: "fixture-model", options: {}, quotaBucket: "fixture-quota",
  taskTypes: ["review", "implementation"], tools: ["git-read", "code-write"],
  dataScope: "estio-repository", quality: 3, concurrency: 1, maxAttempts: 1, fallbacks: [],
});
const change = {
  title: "Keep the existing source note",
  reason: "A duplicate URL can have a note",
  outcome: "Keep the saved note on a duplicate URL",
  scope: [source],
  acceptance: ["The existing note is still visible"],
};
const secondChange = {
  title: "Label the helper result",
  reason: "Give the caller a stable label",
  outcome: "A caller can identify the result",
  scope: [helper],
  acceptance: ["The result has a label"],
};

test("DearBuild hands a conversation plan to the worker in disposable PostgreSQL", { skip: !bin, timeout: 60_000 }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin } = await buildTestAdmin(t, fixture, owner);
  const { operator, reconcile, worker } = await import("./store");
  const { talk, talkOwner, talkWorker } = await import("./talk");
  const project = projectForDatabaseOperator();
  const projectId = projectIdOf(project);
  const control = () => db.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const readJob = (key: string) => db.buildJob.findUniqueOrThrow({ where: { projectId_key: { projectId, key } } });
  const readNode = (id: string) => db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id } } });
  const pause = (paused: boolean) => operator(admin, { action: "pause", paused });
  const claim = (id = workerId) => worker(project, { action: "claim", workerId: id, implementation: true });

  await reconcile(project, scanSources(head, [source, helper], path => path === source
    ? 'import { label } from "@/lib/fixture-library"; export default function Page() { return label; }'
    : 'export const label = "Fixture library";'));
  await worker(project, {
    action: "poll", workerId, catalog: [{ provider: profile.provider, model: profile.model, name: "Fixture model" }],
  });
  await operator(admin, { action: "profiles", revision: (await control()).revision, profiles: [profile] });
  const page = await readNode(nodeId);
  const dependency = await readNode(helperId);
  const savedPlan = async (id: string) => {
    const plan = (await talk(project, id)).plan as TalkPlan | null;
    assert.ok(plan);
    return plan;
  };
  const checkApproval = async (key: string) => {
    const job = await readJob(key);
    const approval = job.approval as { at: string } | null;
    assert.equal(job.state, "approved");
    assert.ok(approval && Number.isFinite(Date.parse(approval.at)));
    assert.deepEqual(approval, {
      actor: owner, at: approval.at, revision: job.revision, policyRevision: (await control()).revision,
      spec: job.spec, profile, nodes: [{ id: nodeId, revision: page.revision }],
    });
    return job;
  };

  async function propose(threadId: string, items: (typeof change)[]) {
    const text = "Keep the Library note when a URL already exists.";
    const created = await talkOwner(admin, { action: "talk", text, profileId: profile.id });
    assert.equal(created.projectId, projectId);
    assert.equal(created.state, "queued");
    assert.equal(created.base, head);
    assert.deepEqual(created.profile, profile);
    const relay = await talkWorker(project, { action: "talk-poll", workerId });
    assert.ok("talks" in relay);
    const pending = relay.talks.find(row => row.id === created.id);
    assert.ok(pending);
    assert.equal(pending.threadId, null);
    assert.deepEqual(pending.unsent.map(message => message.text), [text]);
    const sent = { action: "talk-sent" as const, workerId, id: created.id, threadId, messageIds: pending.unsent.map(message => message.id) };
    const delivered = await talkWorker(project, sent);
    assert.ok("threadId" in delivered);
    assert.equal(delivered.threadId, threadId);
    assert.deepEqual(delivered, { id: created.id, threadId });
    assert.deepEqual((await talk(project, created.id)).messages, (created.messages as TalkMessage[]).map(message => ({ ...message, sent: true })));
    assert.deepEqual(await talkWorker(project, sent), delivered);

    const runId = "fixture-plan";
    const messages: ThreadMessage[] = [
      { role: "user", text, runId: "fixture-request" },
      { role: "assistant", runId, text: "```json\n" + JSON.stringify({ plan: items }) + "\n```" },
    ];
    await talkWorker(project, { action: "talk-sync", workerId, id: created.id, messages, running: false, needsAnswer: false });
    const plan = await savedPlan(created.id);
    assert.equal(plan.runId, runId);
    assert.deepEqual(plan.items, items);
    assert.deepEqual(plan.started, []);
    const jobs = await Promise.all(items.map((_, index) => readJob(planKey(created.id, runId, index))));
    for (const job of jobs) {
      assert.equal(job.state, "proposed");
      assert.equal(job.approval, null);
      assert.deepEqual(job.checkpoint, { talkId: created.id });
    }
    return { id: created.id, runId, jobs };
  }

  await t.test("Start approves the delivered plan and one concurrent claim wins", async () => {
    const threadId = "fixture-plan-thread";
    const { id, runId, jobs: [proposal] } = await propose(threadId, [change]);
    const start = () => talkOwner(admin, { action: "talk-start", id, runId });
    const spec = jobSpec.parse(proposal.spec);
    assert.equal(spec.baseRevision, head);
    assert.equal(spec.profileId, profile.id);
    assert.equal(spec.taskType, "implementation");
    assert.deepEqual(spec.tools, ["git-read", "code-write"]);
    assert.deepEqual(spec.scope, [source]);
    assert.deepEqual(spec.nodeIds, [nodeId]);
    assert.equal((await control()).paused, true);
    assert.deepEqual(await claim(), { job: null });

    await start();
    assert.equal((await control()).paused, false);
    assert.deepEqual((await savedPlan(id)).started, [proposal.key]);
    const approved = await checkApproval(proposal.key);
    assert.equal(approved.revision, proposal.revision);
    assert.deepEqual(approved.spec, spec);

    await pause(true);
    await start();
    assert.equal((await control()).paused, true);
    assert.deepEqual(await claim(), { job: null });
    assert.deepEqual(await readJob(proposal.key), approved);
    await pause(false);

    const workerIds = [workerId, "other-fixture-worker"];
    const before = Date.now();
    const results = await Promise.all(workerIds.map(claim));
    const after = Date.now();
    assert.equal(results.filter(result => "job" in result && result.job).length, 1);
    const winner = results.findIndex(result => "job" in result && result.job);
    const result = results[winner];
    assert.ok(result && "job" in result && result.job && "context" in result.job);
    assert.deepEqual(results[1 - winner], { job: null });
    const job = result.job;
    assert.equal(job.id, proposal.id);
    assert.equal(job.projectId, projectId);
    assert.equal(job.state, "working");
    assert.equal(job.workerId, workerIds[winner]);
    assert.ok(job.leaseToken);
    assert.ok(job.leaseUntil && job.leaseUntil.getTime() >= before + 60_000 && job.leaseUntil.getTime() <= after + 60_000);
    assert.deepEqual(job.spec, spec);
    assert.deepEqual(job.approval, approved.approval);
    assert.deepEqual(job.conversation, { threadId, base: head, profile });
    const attempt = job.attempt as { profile: unknown; count: number };
    assert.deepEqual(attempt.profile, profile);
    assert.equal(attempt.count, 1);
    assert.deepEqual(job.context.affected.map(({ id, revision, sourceRefs, sourceRevision }) => ({ id, revision, sourceRefs, sourceRevision })),
      [{ id: nodeId, revision: page.revision, sourceRefs: [source], sourceRevision: nodeSpec.parse(page.spec).sourceRevision }]);
    assert.deepEqual(job.context.linked.map(({ id, revision, sourceRefs }) => ({ id, revision, sourceRefs })),
      [{ id: helperId, revision: dependency.revision, sourceRefs: [helper] }]);
    assert.deepEqual(job.context.links.map(({ projectId, fromId, toId, kind }) => ({ projectId, fromId, toId, kind })),
      [{ projectId, fromId: nodeId, toId: helperId, kind: "uses" }]);
    const leased = await readJob(proposal.key);
    assert.equal(leased.leaseToken, job.leaseToken);
    assert.deepEqual(leased.leaseUntil, job.leaseUntil);
    assert.deepEqual(await claim(job.workerId!), { job: null });
    assert.deepEqual(await readJob(proposal.key), leased);
    assert.equal(await db.buildJob.count({ where: { projectId } }), 1);
  });

  await t.test("manual approval of one card starts only that card without plan Start", async () => {
    // Reset the disposable ledger between scenarios so the first lease cannot block this claim.
    sql("-c", 'TRUNCATE "BuildJob", "BuildTalk"');
    await pause(true);
    const threadId = "fixture-card-thread";
    const { id, jobs: [selected, sibling] } = await propose(threadId, [change, secondChange]);
    await operator(admin, { action: "approve", id: selected.id, revision: selected.revision });
    assert.equal((await control()).paused, false);
    assert.deepEqual((await savedPlan(id)).started, [selected.key]);
    await checkApproval(selected.key);
    const result = await claim();
    assert.ok("job" in result && result.job && "context" in result.job);
    assert.equal(result.job.id, selected.id);
    assert.equal(result.job.state, "working");
    assert.deepEqual(result.job.conversation, { threadId, base: head, profile });
    assert.deepEqual(await readJob(sibling.key), sibling);
  });
});
