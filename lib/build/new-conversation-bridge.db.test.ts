import { privateLedger } from "./first-question-ledger.test.fixture";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test, { type TestContext } from "node:test";
import type { BriefingSearchQuery } from "./briefing-search";
import { receipt } from "./local-briefing-channel";
import { launch } from "./local-briefing-process.test.fixture";
import type { FirstQuestionEnrollment } from "./new-conversation-bridge";
import { firstRequest } from "./new-conversation-hook";
import { first, questionFixture, selection } from "./new-conversation.test.fixture";
import { ownerDelimiter, talkPrompt } from "./playbook";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const question = "  " + first.question + "\r\n🎬  ";
const selected = { ...first, question, selection };
const paused = { status: "paused", input: null, paused: true, wire: "" };

test("one empty run and one confirmed first question", { skip: !bin, timeout: 90_000 }, async t => {
  const { db, sql, read, harness, state } = await questionFixture(t, bin!);
  const { serveFirstQuestion } = await import("./new-conversation-bridge");
  const { generation, ledger } = privateLedger(t);
  const before = await state();
  let serial = 0;
  function issue(query: BriefingSearchQuery = selected, operation: "read-guidance" | "review-selection" = "read-guidance") {
    const n = ++serial;
    const grant = harness(query).authority();
    grant.operation = operation;
    grant.grantId = "grant-" + n;
    Object.assign(grant.enrollment, { enrollmentId: "enrollment-" + n, runId: "run-" + n, threadId: "thread-" + n });
    return { ...grant, enrollment: { ...grant.enrollment, ledgerGeneration: generation } };
  }
  async function connect(t: TestContext, grant = issue(),
    change: (binding: FirstQuestionEnrollment) => FirstQuestionEnrollment | undefined = b => b) {
    const child = await launch(t, "new-conversation");
    const revoke = new AbortController();
    const run = { process: child.child, reservation: {}, reserved: true, empty: true, question,
      idle: true, waitingForInput: false, pendingRequestCount: 0, enrollment: structuredClone(grant.enrollment) };
    const intent = structuredClone(grant.intent);
    const binding = { ledger, current: () => run, intent: () => intent, authority: () => grant, revoked: revoke.signal };
    const sent: string[] = [];
    child.pipe.on("data", chunk => sent.push(chunk.toString()));
    const done = serveFirstQuestion(child.child, change(binding));
    t.after(async () => {
      revoke.abort();
      await done;
      assert.equal(getEventListeners(revoke.signal, "abort").length, 0);
      assert.ok(child.pipe.destroyed);
    });
    async function deny(command = "start", expected = "paused") {
      assert.deepEqual(await child.command(command), paused);
      assert.equal(await done, expected);
      await child.stop();
    }
    return { ...child, revoke, run, intent, grant, sent, done, deny };
  }

  await t.test("the private alias review cannot supply a block or authorize the child", async t => {
    const review = issue({ ...first, question }, "review-selection");
    const result = await read({ enrollment: () => review.enrollment, intent: () => review.intent, authority: () => review });
    assert.deepEqual(result, { status: "review", reason: "confirm-selection", selection });
    await (await connect(t, review)).deny();
    await (await connect(t, { ...review, operation: "read-guidance" })).deny();
    await (await connect(t, { ...issue(), operation: "review-selection" })).deny();
    await (await connect(t, issue({ ...selected, selection: { ...selection, revision: 2 } }))).deny();
    await (await connect(t, issue({ ...selected, selection: { id: "editor", app: "estio", revision: 2 } }))).deny();
  });

  await t.test("only the exact approved block precedes the original CRLF and Unicode question", async t => {
    const review = issue({ ...first, question }, "review-selection");
    const pointer = await read({ enrollment: () => review.enrollment, intent: () => review.intent, authority: () => review });
    assert.deepEqual(pointer, { status: "review", reason: "confirm-selection", selection });
    // The simulated owner explicitly chooses this revision and separately
    // permits disclosure to the original destination. Never promote a pointer.
    const grant = { ...issue(selected, "read-guidance"), enrollment: review.enrollment };
    assert.notEqual(grant.grantId, review.grantId);
    const result = await read({ enrollment: () => grant.enrollment, intent: () => grant.intent, authority: () => grant });
    assert.ok("subject" in result);
    assert.deepEqual(result.subject, { ...selection, kind: "feature", scope: "both", name: "Import video" });
    const scope = { projectId: "estio-pilot", subjectId: selection.id, app: "estio" };
    assert.deepEqual(result.scopes, [{ app: "estio", omitted: 0, accepted: [{
      kind: "decision", text: libraryRules.current, reason: "Keep human notes intact.",
      citation: { ...scope, recordId: "estio-duplicate", revision: 4 },
      feedbackCitation: { ...scope, recordId: "estio-feedback", revision: 1 },
    }] }, { app: "both", accepted: [], omitted: 0 }]);
    const h = await connect(t, grant);
    const captured = await h.command("start");
    assert.equal(await h.done, "acknowledged");
    const request = h.sent[0].trimEnd();
    assert.match(request, /^first-question [a-f0-9]{32} [a-f0-9]{64}$/);
    const challenge = captured.wire.split(" ")[3];
    assert.match(challenge, /^[a-f0-9]{32}$/);
    const frame = request + " " + challenge + " " + Buffer.from(result.promptBlock).toString("base64");
    const digest = receipt(frame);
    assert.equal(h.sent.join(""), request + "\nready " + digest + "\ninstalled " + digest + "\n");
    assert.deepEqual(captured, { status: "installed", paused: false,
      input: talkPrompt(undefined) + "\n\n" + result.promptBlock + ownerDelimiter + question,
      wire: frame + "\napply " + digest + "\n" });
    assert.doesNotMatch(result.promptBlock, /private-|clerk|threadId|grantId|Add source|substo|Improve how|questionId/i);
    for (const hidden of [libraryFeedback.text.trim().split("\r")[0], libraryRules.previous, libraryRules.proposed, libraryRules.substo])
      assert.ok(!captured.input.includes(hidden));
    await h.stop();
    await (await connect(t, structuredClone(grant))).deny();
    await (await connect(t, { ...issue(), grantId: grant.grantId })).deny();
    await (await connect(t, { ...issue(), enrollment: grant.enrollment })).deny();
  });

  await t.test("no proof, wrong child, missing reservation or mismatched private intent discloses nothing", async t => {
    await (await connect(t, issue(), () => undefined)).deny("start", "unsupported");
    await (await connect(t, issue(), b => ({ ...b, ledger: { claim: () => false } }))).deny();
    const wrongLedger = issue();
    wrongLedger.enrollment.ledgerGeneration = "e4495513-2b64-4e8d-a057-eef6685412b8";
    await (await connect(t, wrongLedger)).deny();
    const other = await launch(t, "new-conversation");
    for (const patch of [{ process: other.child }, { empty: false }, { reserved: false }, { idle: false },
      { pendingRequestCount: 1 }, { waitingForInput: true }, { question: question.trim() }])
      await (await connect(t, issue(), b => ({ ...b, current: () => ({ ...b.current()!, ...patch }) }))).deny();
    await other.stop();
    for (const authority of [() => undefined, () => { throw Error("private-error"); }])
      await (await connect(t, issue(), b => ({ ...b, authority }))).deny();
    await (await connect(t, { ...issue(), expiresAtMs: 1 })).deny();
    await (await connect(t, { ...issue(), expiresAtMs: Date.now() + 3000 })).deny();
    const h = await connect(t);
    h.intent.query.selection = { ...selection, app: "substo" };
    await h.deny();
    for (const command of ["trim", "lf", "occupied"]) await (await connect(t)).deny(command);
  });

  await t.test("no caller-selected operation, scope, authority, duplicate request or concurrent replay", async t => {
    const request = firstRequest("a".repeat(32), question);
    for (const line of ["read-context startup 1 " + "b".repeat(32), request + " substo", request + " grantId",
      request.replace("first-question", "review-selection"), request + "\n" + request]) {
      const h = await connect(t);
      h.pipe.emit("data", Buffer.from(line + "\n"));
      assert.equal(await h.done, "paused");
      await h.deny();
    }
    const grant = issue();
    const h = await connect(t, grant);
    await (await connect(t, structuredClone(grant))).deny();
    h.revoke.abort();
    await h.deny();
    await (await connect(t, structuredClone(grant))).deny();
  });

  await t.test("a stale receipt cannot release a staged frame", async t => {
    const h = await connect(t);
    h.pipe.prependListener("data", chunk => {
      if (chunk.toString().startsWith("ready ")) chunk.fill("0", 6, chunk.length - 1);
    });
    const { wire, ...captured } = await h.command("start");
    assert.match(wire, /^first-question [^\n]+\n$/);
    assert.deepEqual(captured, { status: "paused", input: null, paused: true });
    assert.equal(await h.done, "paused");
    await h.stop();
  });

  for (const cause of ["revoke", "reservation", "intent", "expiry"]) {
    await t.test(cause + " during a PostgreSQL journal wait withholds every byte", async t => {
      const h = await connect(t);
      let now = Date.now();
      if (cause === "expiry") t.mock.method(Date, "now", () => now);
      let pending!: ReturnType<typeof h.command>;
      await db.$transaction(async tx => {
        await tx.$executeRaw`LOCK TABLE "BuildMemoryEvent" IN ACCESS EXCLUSIVE MODE`;
        pending = h.command("start");
        for (let i = 0; i < 200; i++) {
          const waiting = await tx.$queryRaw<unknown[]>`
            SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
          if (waiting.length) {
            if (cause === "revoke") h.revoke.abort();
            if (cause === "reservation") h.run.reservation = {};
            if (cause === "intent") h.grant.intent.query.question = h.intent.query.question = question.trim();
            if (cause === "expiry") now = h.grant.expiresAtMs;
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Expected a blocked journal read");
      });
      assert.deepEqual(await pending, paused);
      assert.equal(await h.done, "paused");
      await h.stop();
    });
  }

  for (const cause of ["grant", "run", "occupied", "reservation", "owner", "subject", "revoke"]) {
    await t.test(cause + " changes after staging prevent release", async t => {
      const h = await connect(t);
      h.pipe.on("data", chunk => {
        if (!chunk.toString().startsWith("ready ")) return;
        if (cause === "grant") h.grant.grantId = "replacement";
        if (cause === "run") h.run.enrollment.runId = "replacement";
        if (cause === "occupied") h.run.empty = false;
        if (cause === "reservation") h.run.reserved = false;
        if (cause === "owner") sql("-c", `UPDATE "User" SET "platformRole" = 'STANDARD'`);
        if (cause === "subject") sql("-c", `UPDATE "BuildNode" SET revision = 4 WHERE id = 'synthetic-import-video'`);
        if (cause === "revoke") h.revoke.abort();
      });
      const { wire, ...captured } = await h.command("start");
      assert.match(wire, /^first-question [^\n]+\n$/);
      assert.deepEqual(captured, { status: "paused", input: null, paused: true });
      assert.equal(await h.done, "paused");
      await h.stop();
      if (cause === "owner") sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN'`);
      if (cause === "subject") sql("-c", `UPDATE "BuildNode" SET revision = 3 WHERE id = 'synthetic-import-video'`);
    });
  }

  await t.test("the hook rechecks the exact run at installation and never retries a lost receipt", async t => {
    for (const command of ["replace", "change", "lose", "race", "wait", "refuse"]) {
      const h = await connect(t);
      const { wire, ...captured } = await h.command(command);
      assert.match(wire, /\napply [a-f0-9]{64}\n$/);
      assert.deepEqual(captured, { status: "paused", input: null, paused: true });
      assert.equal(await h.done, "uncertain");
      await h.stop();
      await (await connect(t, h.grant)).deny();
    }
  });

  assert.deepEqual(await state(), before);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
  assert.equal((await db.buildControl.findFirstOrThrow()).paused, true);
});
