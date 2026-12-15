import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import type { StudioAccess } from "../../lib/studio/access";
import { createStudioDb } from "../../lib/studio/db";
import { parseSubjectUpdates, subjectUpdatesHref } from "../../lib/studio/knowledge-update-review-policy";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run through the disposable Studio AI routing suite.");
const client = new PrismaClient({ datasourceUrl: url });
const db = createStudioDb(client);
const queries: string[] = [];
const queueTimes: number[] = [];
const owner: StudioAccess = { locationId: "phase4-source-fixture", app: "substo", userId: "source-owner", role: "ADMIN", locationName: "Fixture" };
const member: StudioAccess = { ...owner, userId: "phase4-result-member", role: "MEMBER" };
let access = member;
let afterQueueRead: (() => Promise<void>) | undefined;
let failQueueRead = false;
after(() => client.$disconnect());
mock.module("server-only", {});
mock.module("next/cache", { namedExports: { revalidatePath() {} } });
mock.module(new URL("../../lib/db.ts", import.meta.url).href, { defaultExport: client });
mock.module(new URL("../../lib/studio/route-context.ts", import.meta.url).href, {
  namedExports: { studioRouteParams: async () => ({ locationId: access.locationId }) },
});
mock.module(new URL("../../lib/studio/studio-db.ts", import.meta.url).href, { namedExports: { studioDb: {
  ...db,
  rows: async (query: Prisma.Sql) => {
    queries.push(query.sql);
    const queueRead = query.sql.includes("ORDER BY c.created_at,c.id");
    if (queueRead && failQueueRead) {
      failQueueRead = false;
      throw new Error("Injected successor query failure");
    }
    const start = performance.now();
    const rows = await db.rows(query);
    if (queueRead) queueTimes.push(performance.now() - start);
    if (afterQueueRead && queueRead) {
      const decide = afterQueueRead;
      afterQueueRead = undefined;
      await decide();
    }
    return rows;
  },
} } });
mock.module(new URL("../../lib/studio/access.ts", import.meta.url).href, {
  namedExports: { getStudioAccess: async (locationId: string) => locationId === access.locationId ? access : null },
});
mock.module(new URL("../../lib/studio/paid-workspace.ts", import.meta.url).href, {
  namedExports: { requireOwnStudioCommandLocation: async () => access },
});

function receipt(n: number) {
  return `39000000-0000-4000-8000-${String(1000 - n).padStart(12, "0")}`;
}
const pending = (n?: number) => parseSubjectUpdates("1", n === undefined ? undefined : receipt(n));

test("subject review opens the exact receipt across the old boundary with current, visible metadata", async t => {
  const { getSubject } = await import("../../lib/studio/knowledge-base");
  const { readSubjectReview, nextSubjectReviewHref } = await import("../../lib/studio/knowledge-subject-review");
  const { executeV2Change, listV2ReviewEntries } = await import("../../lib/studio/knowledge-v2-review");
  const { listLibraryImportResults } = await import("../../lib/studio/import-results");
  const { submitChangeCommand } = await import("../../app/(main)/studio/(tenant)/knowledge/subjects/actions");
  const record = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_records WHERE location_id=${member.locationId} AND title='Stored instructions'`);
  assert.ok(record);
  const [importResult] = await listLibraryImportResults(member, record.id);
  assert.ok(importResult);
  const subject = await getSubject(member.locationId, importResult.subjectId);
  assert.ok(subject);

  queries.length = 0;
  const first = await readSubjectReview(member, subject, pending());
  assert.equal(first.navigation.local.length, 205);
  assert.equal(first.navigation.current?.id, receipt(1));
  assert.deepEqual(first.navigation.local.map(item => item.id), Array.from({ length: 205 }, (_, i) => receipt(i + 1)));
  assert.equal(queries.filter(query => query.includes('c.receipt\n') || query.includes('c.receipt,')).length, 1);
  assert.equal(queries.filter(query => query.includes('ORDER BY c.created_at,c.id')).length, 1);

  const selectionTimes: number[] = [];
  for (const n of [199, 200, 201, 205]) {
    const start = performance.now();
    const read = await readSubjectReview(member, subject, pending(n));
    selectionTimes.push(performance.now() - start);
    assert.equal(read.selected, true);
    assert.equal(read.navigation.position, n);
    assert.equal(read.navigation.local.length, 205);
    assert.equal(read.navigation.previous?.id, receipt(n - 1));
    assert.equal(read.navigation.next?.id, n === 205 ? undefined : receipt(n + 1));
    assert.equal(read.detail?.update.id, receipt(n));
    assert.equal(read.detail?.v2?.after, `The receiving bay stores labelled seed sacks in bin ${n}.`);
    assert.equal(read.detail?.v2?.quotes[0]?.quote, "Seed sacks are weighed at intake.");
    assert.notEqual(read.detail?.update.topicId, subject.id);
  }
  t.diagnostic(`205 pending proposals, PostgreSQL queue read (5 samples, including first): ${queueTimes.map(ms => ms.toFixed(1)).join(", ")} ms`);
  t.diagnostic(`205 pending proposals, server selection with detail (4 boundary links): ${selectionTimes.map(ms => ms.toFixed(1)).join(", ")} ms`);

  for (const n of [206, 207, 208, 500]) {
    const missing = await readSubjectReview(member, subject, pending(n));
    assert.equal(missing.detail, null);
    assert.equal(missing.navigation.local.length, 205);
    assert.equal(missing.navigation.position, 0);
    assert.equal(missing.navigation.next, undefined);
  }
  const recent = await readSubjectReview(member, subject, parseSubjectUpdates("recent", receipt(302)));
  assert.equal(recent.navigation.local.length, 20);
  assert.ok(recent.navigation.local.every(item => ![receipt(201), receipt(323)].includes(item.id)));
  assert.equal(recent.detail?.v2?.state, "dismissed");
  assert.equal(await nextSubjectReviewHref(member, subject.id, parseSubjectUpdates("recent", undefined), receipt(302)), undefined);
  assert.equal((await readSubjectReview(member, subject, parseSubjectUpdates("recent", receipt(201)))).detail, null);

  const scoped = parseSubjectUpdates(`source:${record.id}`, receipt(200), undefined, importResult.jobIds.join(":"));
  const sourceReview = await readSubjectReview(member, subject, scoped);
  assert.deepEqual(sourceReview.navigation.local.map(item => item.id), [204, 201, 200, 199].map(receipt));
  assert.equal(sourceReview.detail?.update.id, receipt(200));
  assert.equal((await readSubjectReview(member, subject, { ...scoped, updateId: receipt(202) })).detail, null);
  assert.equal((await readSubjectReview(member, subject, { ...scoped, jobIds: [crypto.randomUUID()] })).navigation.local.length, 0);

  access = owner;
  assert.equal((await listV2ReviewEntries(owner.locationId, subject.id, "pending")).length, 206);
  const other = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    p_location: owner.locationId, p_app: owner.app, p_user: owner.userId,
    p_request: crypto.randomUUID(), p_name: "Another queue subject", p_template: "product", p_lenses: ["feature"],
  });
  const otherSubject = await getSubject(owner.locationId, other.topicId);
  assert.ok(otherSubject);
  const wrongSubject = await readSubjectReview(owner, otherSubject, pending(201));
  assert.equal(wrongSubject.detail, null);
  assert.equal(wrongSubject.navigation.local.length, 0);

  // A second tab skips the advertised successor before the first tab keeps proposal 200.
  assert.equal((await executeV2Change(owner.locationId, subject.id, "skip", receipt(201), crypto.randomUUID())).outcome, "dismissed");
  assert.equal((await executeV2Change(owner.locationId, subject.id, "keep", receipt(200), crypto.randomUUID())).outcome, "applied");
  assert.equal(await nextSubjectReviewHref(owner, subject.id, pending(), receipt(200)), subjectUpdatesHref(subject.id, { updateId: receipt(202) }));
  assert.equal(await nextSubjectReviewHref(owner, subject.id, scoped, receipt(200)), subjectUpdatesHref(subject.id, { ...scoped, updateId: receipt(199) }));
  const resolved = await readSubjectReview(owner, subject, pending(201));
  assert.equal(resolved.detail?.v2?.state, "dismissed");
  assert.equal(resolved.navigation.position, 0);
  assert.equal(resolved.navigation.next, undefined);
  const after = await readSubjectReview(owner, subject, pending(202));
  assert.equal(after.navigation.position, 200);
  assert.equal(after.navigation.local.length, 204);
  failQueueRead = true;
  const saved = await submitChangeCommand(owner.locationId, {
    action: "skip", subjectId: subject.id, changeId: receipt(199), requestId: crypto.randomUUID(), scope: { updates: "1" },
  });
  assert.ok(saved.ok, saved.ok ? undefined : `Decision returned status ${saved.status}`);
  assert.equal(saved.data.outcome, "dismissed");
  assert.equal(failQueueRead, false);
  assert.equal(saved.data.nextHref, undefined);
  const refreshed = await readSubjectReview(owner, subject, pending(199));
  assert.equal(refreshed.detail?.v2?.state, "dismissed");
  assert.equal(refreshed.navigation.position, 0);
  assert.equal(refreshed.navigation.local.length, 203);
  assert.equal(await nextSubjectReviewHref(owner, subject.id, pending(), receipt(199)), subjectUpdatesHref(subject.id, { updateId: receipt(202) }));

  const legacyId = crypto.randomUUID();
  const foreignLegacyId = crypto.randomUUID();
  await client.$executeRaw`
    INSERT INTO studio.studio_knowledge_updates(id,location_id,subject_id,topic_id,action,proposed_statement,proposed_kind,evidence_refs,reasoning,authority,status,idempotency_key)
    VALUES
      (${legacyId}::uuid,${owner.locationId},${subject.id}::uuid,${subject.id}::uuid,'add','A legacy proposal.','claim','[]','fixture','internal','proposed','review-queue-legacy'),
      (${foreignLegacyId}::uuid,${owner.locationId},${otherSubject.id}::uuid,${otherSubject.id}::uuid,'add','A different subject proposal.','claim','[]','fixture','internal','proposed','review-queue-foreign-legacy'),
      (${receipt(1)}::uuid,${owner.locationId},${subject.id}::uuid,${subject.id}::uuid,'add','An earlier copy.','claim','[]','fixture','internal','proposed','review-queue-copy'),
      (${receipt(206)}::uuid,${owner.locationId},${subject.id}::uuid,${subject.id}::uuid,'add','An inaccessible copy.','claim','[]','fixture','internal','proposed','review-queue-hidden-copy')`;
  const mixed = await readSubjectReview(owner, subject, pending());
  assert.equal(mixed.detail?.update.id, legacyId);
  assert.equal(mixed.navigation.previous, undefined);
  assert.equal(mixed.navigation.next?.id, receipt(1));
  assert.equal(mixed.navigation.local.length, 204);
  const last = await readSubjectReview(owner, subject, pending(206));
  assert.equal(last.navigation.next, undefined);
  assert.equal(last.navigation.previous?.id, receipt(205));

  afterQueueRead = async () => {
    assert.equal((await executeV2Change(owner.locationId, subject.id, "skip", receipt(204), crypto.randomUUID())).outcome, "dismissed");
  };
  const racing = await readSubjectReview(owner, subject, pending(204));
  assert.equal(racing.selected, false);
  assert.equal(racing.detail?.v2?.state, "dismissed");
  assert.equal(racing.navigation.local.length, 203);
  assert.equal(racing.navigation.next, undefined);

  access = member;
  const hidden = await readSubjectReview(member, subject, pending(206));
  assert.equal(hidden.detail, null);
  assert.equal(hidden.navigation.local.length, 202);
});
