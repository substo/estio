import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { getEventListeners, once } from "node:events";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import test, { type TestContext } from "node:test";
import { jobSpec, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import type { LocalEnrollment } from "./local-briefing-bridge";
import { ownerDelimiter, playbookText } from "./playbook";
import type { OwnerMemoryRequest } from "./product-memory-api";
import { planKey } from "./talk-policy";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const projectId = "estio-pilot", base = "b".repeat(40);
const subject = { id: "synthetic-import-video", app: "estio", revision: 2 } as const;
const profile = profileSpec.parse({ id: "private-profile", enabled: true, model: "fake", provider: "fake",
  account: "default", billing: "subscription", options: {}, quotaBucket: "fixture", quality: 3,
  taskTypes: ["implementation", "review"], tools: ["git-read", "code-write"],
  dataScope: "estio-repository", concurrency: 1, maxAttempts: 1, fallbacks: [] });
const caller = { harnessId: "private-harness", environmentId: "private-env", harnessProjectId: "private-project",
  threadId: "private-thread", runId: "private-run", workerId: "private-worker", projectId, base, profile,
  repositoryId: inventoryRepository.id, repository: inventoryRepository.identity };
const jobId = "private-job", talkId = "private-talk", planRunId = "private-plan";
const paused = { status: "paused", input: null, paused: true };
type Command = Extract<OwnerMemoryRequest, { action: "write" }>["command"];

async function assigned(t: TestContext) {
  const fixture = await buildTestDatabase(t, bin!);
  const { db } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-owner");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { writeOwnerMemory } = await import("./product-memory-store");
  const { operator } = await import("./store");
  const request = () => new Request("https://estio.co/api/build", {
    method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
  });
  await db.buildControl.create({ data: { projectId, profiles: [profile], worker: { head: base,
    catalog: [{ provider: "fake", model: "fake", name: "Synthetic" }], memory: ["private-worker-data"] } } });
  const feature = { name: "Import video", kind: "feature", app: "both", product: "studio", purpose: "Save URL",
    intent: "Keep notes", journey: "Paste URL", observed: "private-observation", sourceRefs: [],
    sourceRevision: base, freshness: "unknown", checks: [], coverage: "inferred" };
  await db.buildNode.create({ data: { id: subject.id, projectId, spec: feature } });
  await confirmProductIdentity(request(), { action: "confirm-feature", id: subject.id, revision: 1,
    name: feature.name, aliases: [], priorKeys: [], primaryArea: "Studio", app: "both" });
  const submit = (command: Command) => writeOwnerMemory(request(), {
    target: { subjectId: subject.id, app: subject.app, kind: "feature", nodeRevision: subject.revision }, command,
  });
  await submit({ action: "feedback", expectedRevision: 0, recordId: "feedback", eventId: "capture",
    submissionId: "private-submission", text: libraryFeedback.text, reason: "private-feedback" });
  async function accept(recordId: string, text: string) {
    session.actor = null;
    const draftEventId = recordId + "-draft";
    await submit({ action: "draft", kind: "decision", expectedRevision: 0, recordId, eventId: draftEventId,
      feedbackRecordId: "feedback", feedbackRevision: 1, text, reason: "private-draft" });
    await submit({ action: "accept", expectedRevision: 1, recordId, eventId: recordId + "-accept",
      activeRevision: null, draftEventId, reason: "Preserve the original notes." });
    session.actor = {}; // No interactive session during the hook.
  }
  await accept("duplicate", libraryRules.current);
  const item = { title: "private-title", outcome: "private-outcome", reason: "private-reason",
    scope: ["lib/video.ts"], acceptance: ["private-check"] };
  const key = planKey(talkId, planRunId, 0);
  const plan = { subject, runId: planRunId, items: [item], at: new Date().toISOString(), started: [] };
  await db.buildTalk.create({ data: { projectId, id: talkId, plan, title: item.title, base, profile,
    threadId: caller.threadId, messages: [{ text: "private-transcript" }] } });
  const spec = jobSpec.parse({ ...item, nodeIds: [subject.id], baseRevision: base, endpoint: "review", quality: 2,
    taskType: "implementation", tools: ["git-read", "code-write"], profileId: profile.id, owner: "estio-build" });
  await db.buildJob.create({ data: { projectId, id: jobId, key, spec, checkpoint: { talkId } } });
  await operator(admin, { action: "approve", id: jobId, revision: 1 });
  const leaseToken = randomUUID(), leaseUntil = new Date(Date.now() + 90_000);
  const attempt = { profile, policyRevision: 1, startedAt: new Date().toISOString(), routingReason: "approved primary",
    count: 1, quota: "unknown", exhaustedBuckets: [], history: [] };
  const job = await db.buildJob.update({ where: { id: jobId }, data: {
    state: "working", workerId: caller.workerId, leaseToken, leaseUntil, attempt,
  } });
  const proof = { caller, jobId, revision: job.revision, policyRevision: 1, talkId, planRunId, subject,
    leaseDigest: createHash("sha256").update(leaseToken).digest("hex"), expiresAtMs: leaseUntil.getTime() };
  return { db, proof, accept, leaseToken };
}

async function launch(t: TestContext) {
  const child = spawn(process.execPath, ["--disable-warning=DEP0205", "--import", "tsx", "lib/build/local-briefing-harness.test.fixture.ts"], {
    env: { NODE_ENV: "test", TSX_DISABLE_CACHE: "1" }, stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  const exit = once(child, "close");
  const pipe = child.stdio[3], control = child.stdio[4];
  assert.ok(pipe instanceof Duplex && control instanceof Duplex);
  let logged = false;
  for (const stream of [child.stdout, child.stderr]) stream!.on("data", () => { logged = true; });
  const lines = createInterface({ input: control })[Symbol.asyncIterator]();
  const next = async () => {
    const line = await lines.next();
    assert.ok(!line.done);
    return JSON.parse(line.value);
  };
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await exit;
    assert.ok(pipe.destroyed && control.destroyed && !logged);
  });
  const { environment, args } = await next();
  assert.deepEqual(args, []);
  // macOS may add the Core Foundation encoding key at process startup.
  assert.deepEqual(environment.filter((key: string) => key !== "__CF_USER_TEXT_ENCODING").sort(),
    ["NODE_ENV", "TSX_DISABLE_CACHE"]);
  const command = (name: string) => { control.write(name + "\n"); return next(); };
  const stop = async () => {
    control.write("stop\n");
    assert.deepEqual(await exit, [0, null]);
  };
  return { child, pipe, command, stop };
}

test("one inherited pipe for one enrolled synthetic run", { skip: !bin, timeout: 60_000 }, async t => {
  const { db, proof, accept, leaseToken } = await assigned(t);
  const { serveLocalBriefing } = await import("./local-briefing-bridge");
  const { pullAgentBriefing } = await import("./subject-briefing");
  async function connect(t: TestContext, change?: (e: LocalEnrollment) => LocalEnrollment | undefined) {
    const harness = await launch(t);
    const revoke = new AbortController();
    const active = structuredClone(proof);
    const auth: LocalEnrollment = {
      current: () => ({ process: harness.child, caller: active.caller }),
      assignment: phase => ({ ...active, phase }), revoked: revoke.signal,
    };
    const done = serveLocalBriefing(harness.child, change ? change(auth) : auth);
    t.after(async () => {
      revoke.abort();
      await done;
      assert.equal(getEventListeners(revoke.signal, "abort").length, 0);
      assert.ok(harness.pipe.destroyed);
    });
    return { ...harness, active, revoke, done };
  }

  await t.test("capture exact first input and fresh updates with both citations and no private fields", async t => {
    const h = await connect(t);
    const question = "  Improve how we add videos.\r\nKeep my notes. 🎬  ";
    const next = "Show the saved source after reuse. 🎥";
    const location = { projectId, subjectId: subject.id, app: subject.app };
    const unit = (recordId: string, text: string) => ({
      kind: "decision", text, reason: "Preserve the original notes.",
      citation: { ...location, recordId, revision: 2 }, feedbackCitation: { ...location, recordId: "feedback", revision: 1 },
    });
    const expected = [unit("duplicate", libraryRules.current)];
    for (const phase of ["startup", "before-edit", "before-edit"] as const) {
      const result = await pullAgentBriefing(phase, { caller: () => caller, assignment: phase => ({ ...proof, phase }) });
      assert.ok("subject" in result);
      assert.deepEqual(result.scopes[0].accepted, expected);
      const captured = await h.command(phase);
      const input = phase === "startup" ? playbookText(undefined, "task") + "\n\n" + result.promptBlock + ownerDelimiter + question
        : result.promptBlock;
      assert.deepEqual(captured, { status: "delivered", input, paused: false });
      assert.doesNotMatch(input, /private-|transcript|leaseToken|submissionId|clerk|DATABASE_URL|BUILD_WORKER_HTTP_SECRET/i);
      for (const hidden of [leaseToken, proof.leaseDigest, libraryFeedback.text.split("\r")[0]]) assert.ok(!input.includes(hidden));
      if (phase === "startup") {
        await accept("reuse", next);
        expected.push(unit("reuse", next));
      }
    }
    await h.stop();
    assert.equal(await h.done, "paused");
  });

  await t.test("missing enrollment returns unsupported and closes the hook", async t => {
    const h = await connect(t, () => undefined);
    assert.equal(await h.done, "unsupported");
    assert.deepEqual(await h.command("startup"), paused);
    await h.stop();
  });

  await t.test("unverified metadata and a different process cannot receive evidence", async t => {
    const other = await launch(t);
    for (const current of [() => undefined, () => ({ process: other.child, caller })]) {
      const h = await connect(t, e => ({ ...e, current }));
      assert.deepEqual(await h.command("startup"), paused);
      assert.equal(await h.done, "paused");
      await h.stop();
    }
    await other.stop();
  });

  await t.test("reject caller fields, replay, wrong phase and oversized input before the server pull", async t => {
    const request = "read-context startup 1 " + "a".repeat(32);
    for (const raw of [request + ' {"threadId":"private","subject":"other","token":"x"}',
      request.replace("startup", "before-edit"), request.replace(" 1 ", " 2 "), request + "\n" + request,
      "x".repeat(129)]) {
      let observations = 0;
      const h = await connect(t, e => ({ ...e, current() { observations++; return e.current(); } }));
      h.pipe.emit("data", Buffer.from(raw + "\n"));
      assert.equal(await h.done, "paused");
      assert.equal(observations, 1);
      assert.deepEqual(await h.command("startup"), paused);
      await h.stop();
    }
  });

  for (const cause of ["assignment", "run", "hook", "revocation", "policy", "duplicate startup"]) {
    await t.test(cause + " invalidates the run without reusing the first block", async t => {
      const h = await connect(t);
      assert.equal((await h.command("startup")).status, "delivered");
      if (cause === "assignment") h.active.expiresAtMs--;
      if (cause === "run") h.active.caller.runId = "other";
      if (cause === "revocation") h.revoke.abort();
      if (cause === "policy") await db.buildControl.updateMany({ data: { paused: true } });
      assert.deepEqual(await h.command(cause === "hook" ? "replace" : cause === "duplicate startup" ? "startup" : "before-edit"), paused);
      assert.equal(await h.done, "paused");
      if (cause === "policy") await db.buildControl.updateMany({ data: { paused: false } });
      assert.deepEqual(await h.command("before-edit"), paused);
      await h.stop();
    });
  }

  await t.test("lost authorization after staging stops the same in-flight delivery", async t => {
    const h = await connect(t);
    h.pipe.on("data", chunk => {
      if (chunk.toString().startsWith("ready ")) h.active.caller.runId = "other";
    });
    assert.deepEqual(await h.command("startup"), paused);
    assert.equal(h.active.caller.runId, "other");
    assert.equal(await h.done, "paused");
    await h.stop();
  });

  await t.test("a review result pauses even when an earlier read succeeded", async t => {
    const h = await connect(t);
    assert.equal((await h.command("startup")).status, "delivered");
    await accept("unsafe", "Cookie: private-data");
    assert.deepEqual(await h.command("before-edit"), paused);
    await h.stop();
  });
});
