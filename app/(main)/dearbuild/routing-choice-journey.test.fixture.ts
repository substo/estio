import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import {
  associationCommandFor, associationReceiptFor, associationReviewFor,
} from "@/lib/build/review-note-association-api";
import { inspectionFixture } from "@/lib/build/routing-inspection.test.fixture";
import type { ClarificationReaders } from "@/lib/build/routing-outcome-choice";
import { importVideo } from "@/lib/build/test-fixtures/library-routing.test.data";
import { ownerSession } from "./offline-owner.test.fixture";

export const keep = "Reuse the video and preserve its annotations.";
export const warn = "Warn before importing a duplicate URL.";
export const draft = "Unsent draft about importing twice.";
export const filing = "POST /api/build/review-note-association";

export async function routingOwner(t: TestContext, bin: string) {
  const key = "DEARBUILD_ASSOCIATION_REVIEW_KEY";
  const saved = process.env[key];
  process.env[key] = randomBytes(32).toString("hex");
  t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  const { fixture: f, dispatch, post } = await ownerSession(t, async () => {
    const data = await inspectionFixture(t, bin);
    return { ...data, admin: data.entry.actor };
  });
  const { db, event, entry, talk, receipt, run, search } = f;
  const { projectId, eventId } = event;
  const authorId = entry.actor.internalUserId;
  const second = { ...talk, id: "warn-duplicate", threadId: "private-second" };
  const time = new Date("2026-12-19T13:02:00.000Z");
  await db.buildTalk.update({ where: { id: talk.id }, data: { updatedAt: time } });
  await db.buildTalk.create({ data: { ...second, updatedAt: time } });
  await db.buildRoutingInbox.create({ data: { projectId, eventId } });
  const confirmations = [[talk, keep], [second, warn]] as const;
  const versions = await db.$queryRaw<{ id: string; version: string; title: string }[]>`
    SELECT id, xmin::text AS version, title FROM "BuildTalk" ORDER BY id`;
  assert.deepEqual(versions.map(row => [row.id, row.title]), [[talk.id, talk.title], [second.id, talk.title]]);

  // The issuer knows these two discussions and the fixture's filing and send history.
  // Never derive a proof from a browser request, the comparison or an empty inbox.
  function issue(classificationRevision: 1 | 3): ClarificationReaders {
    const scope = { ...event, classificationRevision, subject: importVideo, authorId, recordedAt: receipt.recordedAt };
    const proof = (value: unknown, target: object = scope) => ({
      scope: structuredClone(target), value, verified: true, expiresAtMs: Date.now() + 60000,
    });
    const records = new Map(confirmations.map(([row, text]) => {
      const { id: talkId, threadId } = row;
      const assignmentId = "assignment-" + talkId;
      const inspection = f.fixture(row, assignmentId);
      // A mistaken match to the notes discussion would return wait instead of suggest.
      if (talkId === talk.id && classificationRevision === 1)
        Object.assign(inspection.metadata, { status: "running", activeRunId: "run-1" });
      const target = { ...scope, talkId, threadId, assignmentId, admissionId: "m1", latestRunId: "run-1",
        policyRevision: 7, workerId: "mac", environmentId: "local", t3ProjectId: "project" };
      const work = { talkId, threadId, updatedAt: time.toISOString(), jobs: [] };
      const version = versions.find(v => v.id === talkId)!.version;
      const purpose = proof({ state: "owner-confirmed", confirmedBy: authorId, revision: 1, text }, { ...target, work, version });
      return [talkId, { inspection, work, purpose, eligibility: proof("eligible-online", target) }] as const;
    }));
    const history = proof("verified-unsent");
    const coverage = proof({ complete: true, open: [...records.values()].map(row => row.work) });
    return {
      history: id => id === eventId && history, coverage: id => id === eventId && coverage,
      confirmedPurpose: id => records.get(id)?.purpose, eligibility: id => records.get(id)?.eligibility,
      inspection: id => records.get(id)!.inspection,
    };
  }

  // Another view of the same owner uses the actual filing handler and its fresh review.
  async function correct(revision: number, target: string) {
    const review = associationReviewFor(eventId, revision).parse(await post(filing, { action: "review", eventId }));
    assert.ok(review && review.current?.revision === revision);
    const option = review.options.find(o => o.target?.id === target);
    const command = associationCommandFor(review).parse({ ...option, eventId, disposition: "request",
      reason: "Private filing correction", outcome: "Private intended result" });
    assert.equal(associationReceiptFor(command).parse(await post(filing, command))?.revision, revision + 1);
  }

  // An external attempt becomes visible after the question. Never call a dispatcher.
  async function uncertain() {
    await db.buildRoutingAttempt.create({ data: {
      projectId, eventId, sequence: 1, classificationRevision: 3, attemptId: randomUUID(), historyProofId: randomUUID(),
      policyRevision: 7, workerId: "mac", talkId: talk.id,
      threadDigest: createHash("sha256").update(talk.threadId).digest("hex"),
    } });
  }

  // Include even empty tables, permissions, and row versions (also catches same-value updates).
  const tables = run(`SELECT string_agg(format(
    'SELECT %L AS name, (SELECT jsonb_agg(jsonb_build_array(r.xmin::text, to_jsonb(r)) ORDER BY to_jsonb(r))
      FROM %I.%I r) AS rows', schemaname || '.' || tablename, schemaname, tablename), ' UNION ALL ')
    FROM pg_tables WHERE schemaname IN ('public','studio')`);
  const snapshot = () => createHash("sha256").update(run(`SELECT * FROM (${tables}) data ORDER BY name;
    SELECT oid, relacl FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'studio'::regnamespace) ORDER BY oid`)).digest("hex");

  async function setAccess(allowed: boolean) {
    await db.buildProjectMember.update({ where: { projectId_userId: { projectId, userId: authorId } },
      data: { revokedAt: allowed ? null : new Date() } });
  }

  function verifyProbes() {
    assert.deepEqual(f.forbidden, []);
    assert.equal(f.network.mock.callCount(), 0);
    const pair = confirmations.map(([{ threadId }]) => [{ environmentId: "local", projectId: "project", threadId }]);
    for (let i = 0; i < f.probes.length; i += pair.length)
      assert.deepEqual(f.probes.slice(i, i + pair.length), pair);
  }
  return { db, run, event, receipt, second, entry, dispatch, issue, correct, uncertain, snapshot, setAccess, probes: f.probes, verifyProbes, search };
}
