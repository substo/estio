import { privateLedger } from "./first-question-ledger.test.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { inventoryRepository } from "./inventory-evidence";
import { libraryFixture } from "./library-check.test.fixture";
import { checkBlock } from "./local-briefing-channel";
import { launch } from "./local-briefing-process.test.fixture";
import { planKey } from "./talk-policy";
import { pinPolicy } from "./pin-first-prompt.test.fixture";
import { ownerDelimiter, talkPrompt } from "./playbook";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("one owner-authorized Library check on the first coding question", { skip: !bin, timeout: 60_000 }, async t => {
  const { db, sql, admin, item, release, web, previous } = await libraryFixture(t, bin!);
  const { currentLibraryCheck } = await import("./library-check");
  const { readNewConversationBriefing: read } = await import("./subject-briefing");
  const { serveFirstQuestion } = await import("./new-conversation-bridge");
  const { generation, ledger } = privateLedger(t);
  const projectId = admin.project.projectId;
  const control = await db.buildControl.update({ where: { id: "build" }, data: pinPolicy });
  const member = await db.buildProjectMember.findFirstOrThrow({ where: { projectId, userId: admin.internalUserId } });
  const sample = await currentLibraryCheck("estio", item.id);
  assert.ok(sample);
  const permission = { version: sample.version, ownerVersion: member.reviewVersion };
  const question = "  Improve how we add videos.\r\n🎬  ";
  const selection = { id: item.id, revision: 1, app: "estio" };
  const card = { title: "Private title", outcome: "Private outcome", reason: "Private reason",
    scope: ["lib/video.ts"], acceptance: ["Private criteria"] };
  const talk = await db.buildTalk.create({ data: {
    title: "Private conversation", projectId, threadId: "private-discussion",
    messages: [{ text: "Private transcript" }],
    plan: { runId: "draft", items: [card], started: [], subject: selection, at: new Date().toISOString() },
  } });
  const job = await db.buildJob.create({ data: { projectId, key: planKey(talk.id, "draft", 0),
    checkpoint: { talkId: talk.id }, spec: { ...card, nodeIds: [item.id], baseRevision: release.revision,
      endpoint: "review", taskType: "implementation", profileId: "auto", quality: 1,
      tools: ["git-read", "code-write"], owner: "estio-build" } } });
  const refs = [{ jobId: job.id, revision: job.revision, stage: "proposal" }];
  function reserve(withSample = true, selected = true, withWork = false) {
    const expiresAtMs = Date.now() + 120_000;
    const enrollment = { ledgerGeneration: generation, enrollmentId: randomUUID(), harnessId: "private-harness", environmentId: "private-env",
      harnessProjectId: "private-project", threadId: randomUUID(), runId: randomUUID(), profile: pinPolicy.profiles[0],
      projectId, repositoryId: inventoryRepository.id, repository: inventoryRepository.identity,
      base: release.revision, expiresAtMs };
    const intent = { questionId: randomUUID(), internalUserId: admin.internalUserId, clerkUserId: admin.clerkUserId,
      projectId, query: { app: "estio", question, ...(selected ? { selection } : {}) },
      ...(withWork ? { work: { items: structuredClone(refs), ownerVersion: permission.ownerVersion } } : {}),
      ...(withSample ? { sample: { ...permission } } : {}) };
    const grant = structuredClone({ grantId: randomUUID(), operation: selected ? "read-guidance" : "review-selection",
      enrollment, intent, policyRevision: control.revision, expiresAtMs });
    return { enrollment: () => enrollment, intent: () => intent, authority: () => grant };
  }
  async function exchange(command: "start" | "sample" | "work" | "both", withSample: boolean, withdraw?: () => void) {
    const withWork = command === "work" || command === "both";
    const proof = reserve(withSample, true, withWork);
    const child = await launch(t, "new-conversation");
    const run = { process: child.child, reservation: {}, reserved: true, empty: true, question,
      idle: true, waitingForInput: false, pendingRequestCount: 0, enrollment: proof.enrollment(),
      ...(withWork ? { workReferences: true as const } : {}),
      ...(withSample ? { librarySample: true as const } : {}) };
    if (withdraw) child.pipe.on("data", chunk => {
      if (chunk.toString().startsWith("ready ")) withdraw();
    });
    const [status, report] = await Promise.all([
      serveFirstQuestion(child.child, { ...proof, ledger, current: () => run, revoked: new AbortController().signal }),
      child.command(command),
    ]);
    await child.stop();
    return { status, report };
  }
  const state = () => Promise.all([db.buildMemoryEvent.findMany({orderBy:{eventId:"asc"}}),
    db.buildJob.findMany(), db.buildTalk.findMany(), db.buildChatTurn.findMany()]);
  const before = await state();
  const legacy = await read(reserve(false));
  assert.ok("subject" in legacy && legacy.status === "found");
  assert.deepEqual(legacy.release, { status: "unknown" });
  assert.throws(() => checkBlock(legacy.promptBlock, { sample: true }));
  const result = await read(reserve());
  assert.ok("subject" in result && "differences" in result);
  assert.deepEqual(result.release, sample.result);
  assert.deepEqual(result.differences, ["source"]);
  assert.throws(() => checkBlock(result.promptBlock));
  checkBlock(result.promptBlock, { sample: true });
  for (const [from, to] of [['"differences":["source"]', '"differences":[]'],
    ['"decision":{"recordId":"rule"', '"decision":{"recordId":"other"'],
    ['"edition":"estio"', '"edition":"substo"']]) {
    assert.ok(result.promptBlock.includes(from));
    assert.throws(() => checkBlock(result.promptBlock.replace(from, to), { sample: true }));
  }
  const installed = await exchange("sample", true);
  assert.equal(installed.status, "acknowledged");
  assert.equal(installed.report.input, talkPrompt(undefined) + "\n\n" + result.promptBlock + ownerDelimiter + question);
  for (const secret of [generation, permission.version, member.reviewVersion, admin.clerkUserId, "Private project feedback",
    "ownerSignature", "testSignature", "private-harness", "textDigest"]) assert.ok(!installed.report.input.includes(secret));

  for (const mismatch of [await exchange("sample", false), await exchange("start", true)]) {
    assert.equal(mismatch.status, "paused");
    assert.equal(mismatch.report.wire, "");
  }
  const denied = { status: "denied" };
  assert.deepEqual(await read(reserve(true, false)), denied);
  assert.ok(!result.promptBlock.includes(job.id) && !legacy.promptBlock.includes(job.id));
  for (const withSample of [true, false]) {
    const scoped = await read(reserve(withSample, true, true));
    assert.ok("subject" in scoped);
    assert.deepEqual(scoped.openWork, { status: "verified", items: refs, reason: null });
    assert.deepEqual(scoped.release, withSample ? sample.result : { status: "unknown" });
    assert.throws(() => checkBlock(scoped.promptBlock, { sample: withSample }));
    const attempt = await exchange(withSample ? "both" : "work", withSample);
    assert.equal(attempt.status, "acknowledged");
    assert.equal(attempt.report.input, talkPrompt(undefined) + "\n\n" + scoped.promptBlock + ownerDelimiter + question);
    assert.doesNotMatch(scoped.promptBlock, /Private|private-discussion|lib\/video|checkpoint|talkId/);
  }
  const changed = reserve(true, true, true);
  changed.intent().work!.items[0].stage = changed.authority().intent.work!.items[0].stage = "queued";
  assert.deepEqual(await read(changed), denied);
  const closed = await exchange("both", true, () => sql("-c", `UPDATE "BuildJob" SET state='revoked'`));
  assert.equal(closed.status, "paused");
  assert.match(closed.report.wire, /^first-question /);
  assert.equal(closed.report.input, null);
  sql("-c", `UPDATE "BuildJob" SET state='proposed'`);
  const substituted = reserve();
  substituted.authority().intent.sample!.version = "a".repeat(64);
  assert.deepEqual(await read(substituted), denied);
  substituted.intent().sample!.version = "a".repeat(64);
  assert.deepEqual(await read(substituted), denied);

  for (const withdraw of [
    () => { process.env.DEARBUILD_LIBRARY_CHECKS_ENABLED = "0"; },
    () => { sql("-c", 'UPDATE "BuildProjectMember" SET "reviewVersion"=gen_random_uuid()'); },
  ]) {
    const stopped = await exchange("sample", true, withdraw);
    assert.equal(stopped.status, "paused");
    assert.match(stopped.report.wire, /^first-question /);
    assert.doesNotMatch(stopped.report.wire, /\napply /);
    assert.equal(stopped.report.input, null);
    assert.deepEqual(await read(reserve()), denied);
    process.env.DEARBUILD_LIBRARY_CHECKS_ENABLED = "1";
  }
  permission.ownerVersion = (await db.buildProjectMember.findFirstOrThrow()).reviewVersion;
  assert.deepEqual(await read(reserve()), result);
  await web.publish(previous, release);
  assert.deepEqual(await read(reserve()), denied);
  assert.deepEqual(await state(), before);
});
