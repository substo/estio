import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec } from "./contract";
import { BuildForbidden } from "./project-access";
import { inspectionFixture } from "./routing-inspection.test.fixture";
import type { OutcomeReaders } from "./routing-outcome-choice";
import { routingPreviewFor } from "./routing-owner-preview-api";
import { planKey } from "./talk-policy";
import { importVideo } from "./test-fixtures/library-routing.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const reuse = "Reuse the existing video and keep the notes people added.";
const warn = "Warn me before importing a video URL that is already in the Library.";

test("compare independently verified outcomes for two planning discussions on one Library feature", {
  skip: !bin, timeout: 90000,
}, async t => {
  const { db, session, entry, event, fileUnder, search, talk, receipt, probes, forbidden, fixture, state, network, run }
    = await inspectionFixture(t, bin!);
  const { readRoutingOutcomeChoice } = await import("./routing-outcome-choice");
  const { readRoutingPreview } = await import("./routing-owner-preview");
  const { projectId, eventId } = event;
  const request = { action: "preview-review-note-routing", eventId, classificationRevision: 1 } as const;
  const second = { ...talk, id: "other-plan", threadId: "private-second" };
  const time = new Date("2026-12-19T13:02:00.000Z");
  const item = { title: "Private", outcome: "Send now", reason: "Private", scope: ["lib/video.ts"], acceptance: ["Private"] };
  const plan = { ...talk.plan, items: [item], runId: "private-run" };
  await db.buildTalk.update({ where: { id: talk.id }, data: { updatedAt: time, plan } });
  await db.buildTalk.create({ data: { ...second, updatedAt: time } });
  const job = { projectId, id: "private-job", key: planKey(talk.id, plan.runId, 0), state: "proposed", revision: 1,
    checkpoint: { talkId: talk.id }, spec: jobSpec.parse({ ...item, nodeIds: [importVideo.id], baseRevision: talk.base,
      endpoint: "review", taskType: "implementation", profileId: "private-model", quality: 2,
      tools: ["git-read", "code-write"], owner: "estio-build" }) };
  await db.buildJob.create({ data: job });

  // Independent synthetic records. Neither title nor the original note changes
  // as the issuer confirms a different requested outcome.
  function issue(goals = ["reuse-video"], classificationRevision = 1) {
    const first = fixture(), other = fixture(second, "a2");
    const scope = { ...event, classificationRevision, subject: importVideo, authorId: entry.actor.internalUserId,
      recordedAt: receipt.recordedAt };
    const proof = <T>(value: T, target: object = scope) => ({
      scope: structuredClone(target), value, verified: true, expiresAtMs: Date.now() + 60000,
    });
    const target = ({ id, threadId }: typeof talk, assignmentId: string) => ({
      ...scope, talkId: id, threadId, assignmentId, admissionId: "m1", latestRunId: "run-1", policyRevision: 7,
      workerId: "mac", environmentId: "local", t3ProjectId: "project",
    });
    const open = [talk, second].map(({ id: talkId, threadId }, i) => ({
      talkId, threadId, updatedAt: time.toISOString(), jobs: i ? [] : [{ id: job.id, revision: 1, state: "proposed" }],
    }));
    const history = proof("verified-unsent"), requested = proof(goals), coverage = proof({ complete: true, open });
    const purposes = [proof("reuse-video", target(talk, "a1")), proof("warn-duplicate", target(second, "a2"))];
    const permissions = [proof("eligible-online", target(talk, "a1")), proof("eligible-online", target(second, "a2"))];
    const index = (id: string) => [talk.id, second.id].indexOf(id);
    const readers: OutcomeReaders = {
      requested: id => id === eventId && requested, history: id => id === eventId && history,
      coverage: id => id === eventId && coverage, purpose: id => purposes[index(id)],
      eligibility: id => permissions[index(id)], inspection: id => [first, other][index(id)],
    };
    return { first, other, history, requested, coverage, purposes, permissions, readers };
  }

  const read = (f = issue(), revision = 1) =>
    readRoutingOutcomeChoice({ ...request, classificationRevision: revision }, entry, f.readers);
  async function expect(f: ReturnType<typeof issue>, expected: string, purposes: string[] = [], revision = 1) {
    const result = await read(f, revision);
    assert.ok(result && typeof result !== "string");
    assert.equal(result.advice, expected);
    assert.deepEqual(result.purposes, purposes);
    assert.deepEqual(Object.keys(result).sort(), ["advice", "explanation", "purposes"]);
    assert.doesNotMatch(JSON.stringify(result), /private|keep-notes|other-plan|Send now|70000000|synthetic|threadId/i);
    assert.ok(result.explanation);
    return result;
  }

  const before = await state();
  await t.test("choose by purpose, ask once when both fit and leave the ordinary reader disconnected", async () => {
    const ordinary = await readRoutingPreview(request, entry);
    assert.ok(ordinary && typeof ordinary === "object");
    assert.equal(routingPreviewFor(eventId, 1).parse(ordinary)?.advice, "incomplete");
    await expect(issue(), "suggest", [reuse]);
    await expect(issue(["warn-duplicate"]), "suggest", [warn]);
    const both = await expect(issue(["warn-duplicate", "reuse-video"]), "conversation", [reuse, warn]);
    assert.equal(both.explanation.split("?").length, 2);
    assert.equal(routingPreviewFor(eventId, 1).safeParse({ ...ordinary, ...both }).success, false);
    assert.equal(probes.length, 6);
    // The local ID still says "keep-notes". Only the independent purpose
    // moves the match to the second, busy discussion.
    const swapped = issue();
    swapped.purposes[0].value = "warn-duplicate";
    swapped.purposes[1].value = "reuse-video";
    Object.assign(swapped.other.metadata, { status: "running", activeRunId: "run-1" });
    await expect(swapped, "wait", [reuse]);
  });

  await t.test("a busy match waits and a question blocks without substituting the idle discussion", async () => {
    const f = issue();
    Object.assign(f.first.metadata, { status: "running", activeRunId: "run-1" });
    await expect(f, "wait", [reuse]);
    Object.assign(f.first.metadata, { status: "waiting", pendingRequestCount: 1, waitingForInput: true });
    await expect(f, "blocked");
    f.first.metadata.threadId = second.threadId;
    await expect(f, "destination");
  });

  await t.test("withhold the entire comparison on missing, stale, duplicate or untrusted evidence", async () => {
    const count = probes.length;
    for (const key of ["history", "coverage", "requested", "purpose", "eligibility", "inspection"] as const) {
      const f = issue();
      Reflect.deleteProperty(f.readers, key);
      await expect(f, key === "eligibility" || key === "inspection" ? "destination" : "incomplete");
    }
    for (const patch of [{ classificationRevision: 2 }, { subject: search }, { authorId: "other" },
      { projectId: "other" }, { editionKey: "substo" }, { eventId: randomUUID() }, { recordedAt: "other" }]) {
      const f = issue();
      Object.assign(f.requested.scope, patch);
      await expect(f, "incomplete");
    }
    for (const goals of [[], ["reuse-video", "reuse-video"], ["Send now"], ["keep-notes"]]) await expect(issue(goals), "incomplete");
    const swapped = issue();
    swapped.purposes.reverse();
    await expect(swapped, "incomplete");
    const f = issue();
    f.history.value = "possible-send";
    await expect(f, "delivery");
    f.history.value = "unknown";
    await expect(f, "incomplete");
    f.history.value = "verified-unsent";
    f.coverage.value.open.pop();
    await expect(f, "incomplete");
    const g = issue();
    g.purposes[1].value = "reuse-video";
    await expect(g, "conflicting");
    g.purposes[1].value = "warn-duplicate";
    g.permissions[0].value = "offline";
    await expect(g, "offline");
    g.permissions.reverse();
    await expect(g, "destination");
    for (const change of [{ verified: false }, { expiresAtMs: 1 }, { value: "private" }, { extra: "Send now" }]) {
      const a = issue();
      Object.assign(a.purposes[1], change);
      await expect(a, "incomplete");
    }
    assert.equal(probes.length, count);
  });
  assert.deepEqual(await state(), before);

  await t.test("recheck the earlier candidate, authority and same-stage work after the second probe", async () => {
    const f = issue();
    f.other.response.observe = async () => { f.first.assignment.latestRunId = "replacement"; return f.other.metadata; };
    await expect(f, "incomplete");
    const g = issue();
    g.other.response.observe = async () => { g.requested.value = ["warn-duplicate"]; return g.other.metadata; };
    await expect(g, "stale");
    const h = issue();
    h.other.response.observe = async () => {
      await db.buildJob.update({ where: { id: job.id }, data: { revision: 2 } });
      return h.other.metadata;
    };
    await expect(h, "stale");
    await expect(issue(), "incomplete");
    await db.buildJob.update({ where: { id: job.id }, data: { revision: 1 } });
    const expired = issue();
    expired.other.response.observe = async () => { expired.permissions[0].expiresAtMs = 1; return expired.other.metadata; };
    await expect(expired, "destination");
    const moved = issue();
    moved.other.response.observe = async () => {
      await db.buildTalk.update({ where: { id: talk.id }, data: { threadId: "replacement", updatedAt: time } });
      return moved.other.metadata;
    };
    await expect(moved, "stale");
    await db.buildTalk.update({ where: { id: talk.id }, data: { threadId: talk.threadId, updatedAt: time } });
  });

  await t.test("a temporary assignment cannot borrow the verified purpose", async () => {
    const f = issue();
    const count = probes.length;
    let reads = 0;
    f.first.local.assignment = () => ++reads === 2 ? { ...f.first.assignment, latestRunId: "replacement" } : f.first.assignment;
    await expect(f, "destination");
    assert.equal(probes.length, count);
  });

  await t.test("a foreign author or edition cannot enter inspection and a session change discards results", async () => {
    const count = probes.length;
    run(`INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','other','OWNER')`);
    const [note] = before[3];
    for (const patch of [{ reviewerId: "other" }, { editionKey: "substo", origin: "https://substo.com" }]) {
      const id = randomUUID();
      await db.buildReviewNote.create({ data: { ...note, ...patch, eventId: id } });
      assert.equal(await readRoutingOutcomeChoice({ ...request, eventId: id }, entry, issue().readers), null);
    }
    assert.equal(probes.length, count);
    const f = issue();
    f.first.response.observe = async () => { session.sessionId = "replacement"; return f.first.metadata; };
    try { await assert.rejects(read(f), BuildForbidden); } finally { session.sessionId = entry.sessionId; }
  });

  await t.test("correction and removal invalidate advice even if the same feature is later selected", async () => {
    const f = issue();
    f.first.response.observe = async () => { await fileUnder(1, search); return f.first.metadata; };
    assert.equal(await read(f), "changed");
    await fileUnder(2, null);
    await expect(issue(), "removed", [], 3);
    await fileUnder(3, importVideo);
    await expect(issue(), "incomplete", [], 4);
    await expect(issue(["warn-duplicate"], 4), "suggest", [warn], 4);
  });

  await t.test("an attempt during inspection takes priority even after removal", async () => {
    const f = issue(["reuse-video"], 4);
    f.first.response.observe = async () => {
      await db.buildRoutingInbox.create({ data: { projectId, eventId } });
      await db.buildRoutingAttempt.create({ data: { projectId, eventId, sequence: 1, classificationRevision: 4,
        historyProofId: randomUUID(), attemptId: randomUUID(), talkId: talk.id, policyRevision: 7, workerId: "mac",
        threadDigest: createHash("sha256").update(talk.threadId).digest("hex") } });
      return f.first.metadata;
    };
    await expect(f, "delivery", [], 4);
    await fileUnder(4, null);
    const final = await state(), count = probes.length;
    await expect(issue(), "delivery", [], 5);
    assert.equal(probes.length, count);
    assert.deepEqual(await state(), final);
    assert.equal(final[6].length, 1);
    assert.deepEqual(final[7], []);
  });
  assert.deepEqual(forbidden, []);
  assert.equal(network.mock.callCount(), 0);
});
