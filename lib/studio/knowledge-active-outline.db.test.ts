import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";

const url = process.env.STUDIO_TEST_DATABASE_URL;
if (!url || !new URL(url).searchParams.get("host")?.includes("estio-studio-test.")) {
  throw new Error("Run the outline test through the disposable Studio AI routing suite.");
}
const client = new PrismaClient({ datasources: { db: { url } } });
const db = createStudioDb(client);
let outlineActor = { role: "ADMIN", userId: "kb-active-owner", app: "substo" };
after(() => client.$disconnect());
mock.module("server-only", { namedExports: {} });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });
mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async (locationId: string) => ({ locationId, ...outlineActor }),
} });

mock.module(new URL("./media-r2.ts", import.meta.url).href, { namedExports: {
  readStudioR2Config: () => ({ bucket: "test-media" }),
  createStudioR2Store: () => ({ presignRead: async () => "https://synthetic-store.invalid/private-frame" }),
} });

test("the home reads the latest changes and counts, and the review reads the statement headline and topic", async () => {
  const { listLatestChanges, getV2Change } = await import("./knowledge-v2-review");
  const { listSubjects } = await import("./knowledge-base");
  const locationId = "kb-active-readers";
  const latest = await listLatestChanges(locationId, 10);
  assert.ok(latest.length >= 1);
  assert.ok(latest.every(change => change.subjectName && change.id && !Number.isNaN(Date.parse(change.at))));
  assert.deepEqual([...latest].sort((a, b) => b.at.localeCompare(a.at)).map(change => change.id), latest.map(change => change.id));
  assert.equal(latest.length, new Set(latest.map(change => change.id)).size);
  assert.deepEqual(await listLatestChanges("another-location", 10), []);
  const added = latest.find(change => change.kind === "add" && change.state === "applied");
  assert.ok(added);
  assert.equal(added.headline, "Supported change");
  assert.ok(added.text);
  const change = await getV2Change(locationId, added.subjectId, added.id);
  assert.equal(change?.headline, "Supported change");
  assert.equal(change?.topicName, added.topicName);
  const waiting = latest.find(item => item.state === "pending");
  if (waiting) {
    const open = await getV2Change(locationId, waiting.subjectId, waiting.id);
    assert.equal(open?.state, "pending");
    assert.equal(open?.topicName, waiting.topicName);
  }
  const subjects = await listSubjects(locationId);
  assert.ok(subjects && subjects.length >= 1 && subjects.every(subject => Number.isInteger(subject.topicCount) && Number.isInteger(subject.sourceCount)));
  assert.ok(subjects.some(subject => subject.topicCount >= 1));
});

test("the subject outline reads an automatic paste and removes it after Undo", async () => {
  const { listSubjectTakeaways } = await import("./knowledge-screens-data");
  const locationId = "kb-active-readers";
  const statement = "Obsidian archives keep quarterly snapshots.";
  const added = await db.one<{ id: string; receiptId: string; subjectId: string; topicId: string }>(Prisma.sql`
    SELECT h.id,h.subject_id AS "subjectId",h.topic_id AS "topicId",c.idempotency_key AS "receiptId"
    FROM studio.studio_knowledge_statement_heads h
    JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id::text)=(h.location_id,h.payload->>'changeId')
    WHERE h.location_id=${locationId} AND h.statement=${statement} AND c.mode='auto'`);
  assert.ok(added);
  const outline = await listSubjectTakeaways(locationId, added.subjectId, added.topicId, undefined, 0);
  const item = outline?.takeaways.find(row => row.id === added.id);
  assert.equal(item?.statement, statement);
  assert.equal(item?.outline?.headline, "Supported change");
  assert.equal(item?.evidence[0]?.title, "Pasted text");
  assert.equal(item?.evidence[0]?.citation.quote, statement);
  const citation = item?.evidence[0]?.id;
  assert.ok(citation);
  assert.deepEqual(item.bulletCitations?.[citation], {
    kind: "evidence", href: `/studio/knowledge/evidence/${item.id}/${item.version}/${citation}`,
  });
  assert.deepEqual((await listSubjectTakeaways("another-location", added.subjectId, added.topicId, undefined, 0))?.takeaways, []);
  const undone = await db.call<{ outcome: string }>("studio_undo_knowledge_update", {
    p_location: locationId, p_app: "substo", p_user: "kb-active-owner", p_request: crypto.randomUUID(), p_update: added.receiptId,
  });
  assert.equal(undone.outcome, "undone");
  const afterUndo = await listSubjectTakeaways(locationId, added.subjectId, added.topicId, undefined, 0);
  assert.ok(afterUndo && !afterUndo.takeaways.some(row => row.id === added.id));
});

test("shared readers page through only authorized evidence and reopen exact historical citations", async () => {
  const { listSubjectTakeaways } = await import("./knowledge-screens-data");
  const locationId = "kb-active-readers";
  const owner = { p_location: locationId, p_app: "substo", p_user: "kb-active-owner" };
  const { topicId: subjectId } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    ...owner, p_request: crypto.randomUUID(), p_name: "Synthetic evidence cap", p_template: "product", p_lenses: ["feature"],
  });
  const statementId = crypto.randomUUID();
  const evidenceId = (index: number) => `31000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const marker = "Synthetic evidence only KV2-27-059E";
  const privateMetadata = "Synthetic source metadata KV2-27-D7F1";
  const removedSource = crypto.randomUUID();
  const privateSource = crypto.randomUUID();
  const revocableSource = crypto.randomUUID();
  const old = evidenceId(21);
  const restricted = evidenceId(22);
  const later = evidenceId(73);
  await client.$executeRaw`
    INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
    VALUES (${locationId},${privateSource}::uuid,'reference',${privateMetadata},'{"visibility":"private"}'),
      (${locationId},${revocableSource}::uuid,'reference','Shared archive','{}')`;
  await client.$executeRaw`
    INSERT INTO studio.studio_knowledge_removed_library(location_id,record_id,restricted)
    VALUES (${locationId},${removedSource}::uuid,false)`;
  const frameObject = crypto.randomUUID();
  const frameKey = `${locationId}/legacy-knowledge/evidence/${restricted}/${"1".repeat(64)}`;
  await client.$executeRaw`
    INSERT INTO studio.studio_media_objects(id,location_id,bucket_id,object_key,original_filename)
    VALUES (${frameObject}::uuid,${locationId},'test-media',${frameKey},'frame.png')`;
  await client.$executeRaw`
    INSERT INTO studio.studio_knowledge_media_links(location_id,ref_kind,ref_id,frame_file,knowledge_source_digest,
      media_source_digest,bucket_id,sha256,byte_size,content_type,object_key,status,media_object_id,
      reserved_by_clerk_user_id,verified_by_clerk_user_id,verified_at)
    VALUES (${locationId},'evidence',${restricted}::uuid,'private-frame.png',repeat('1',64),repeat('1',64),
      'test-media',repeat('1',64),1,'image/png',${frameKey},
      'verified',${frameObject}::uuid,${owner.p_user},${owner.p_user},now())`;
  async function saveRevision(revision: number, quote: string) {
    const citations = revision === 1 ? [old] : [restricted, later];
    const ids = revision === 1 ? Array.from({ length: 21 }, (_, index) => evidenceId(index + 1))
      : Array.from({ length: 52 }, (_, index) => evidenceId(index + 22));
    const levels = {
      headline: quote,
      bullets: ["Copy schedule", "Archive timing", "Backup cadence"].map(label => ({ text: `**${label}:** ${quote}`, citations })),
      sentenceSpans: [{ start: 0, end: quote.length, citations }],
    };
    await client.$transaction(async tx => {
      if (revision === 1) await tx.$executeRaw`
        INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
        VALUES (${locationId},${statementId}::uuid,${subjectId}::uuid,${subjectId}::uuid,'approved','internal',1)`;
      await tx.$executeRaw`
        INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,
          level_state,reason,original_status,actor_app,actor_clerk_user_id)
        VALUES (${locationId},${statementId}::uuid,${revision},${quote},${JSON.stringify(levels)}::jsonb,
          'current','fixture','approved','substo','kb-active-owner')`;
      await tx.$executeRaw`
        INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,source_id,payload,authority,relation)
        SELECT ${locationId},${statementId}::uuid,${revision},id,CASE id
          WHEN ${old}::uuid THEN ${removedSource}::uuid
          WHEN ${restricted}::uuid THEN ${privateSource}::uuid
          WHEN ${later}::uuid THEN ${revocableSource}::uuid END,
          CASE WHEN id=${restricted}::uuid THEN jsonb_build_object(
            'quote',${quote}::text || ' ' || ${marker}::text,'visibility','restricted','frame_file','private-frame.png',
            'code',jsonb_build_object('commit',${privateMetadata}::text))
            ELSE jsonb_build_object('quote',${quote}::text,'visibility','location') END,
          CASE WHEN id=${restricted}::uuid THEN 'internal' ELSE 'community' END,'supports'
        FROM unnest(${ids}::uuid[]) AS id`;
      if (revision > 1) await tx.$executeRaw`
        UPDATE studio.studio_knowledge_statements SET head_revision=${revision},source_id=${privateSource}::uuid,
          payload=jsonb_build_object('fixturePrivateMetadata',${privateMetadata}::text)
        WHERE (location_id,id)=(${locationId},${statementId}::uuid)`;
    });
  }

  const oldQuote = "The archive keeps daily copies.";
  await saveRevision(1, oldQuote);
  const readOutline = async () => (await listSubjectTakeaways(locationId, subjectId, subjectId, undefined, 0))?.takeaways[0];
  const before = await readOutline();
  assert.equal(before?.evidenceCount, 21);
  assert.equal(before.evidence.length, 20);
  assert.ok(!before.evidence.some(entry => entry.id === old));
  assert.deepEqual(before.bulletCitations?.[old], { kind: "evidence", href: `/studio/knowledge/evidence/${statementId}/1/${old}` });

  const currentQuote = "The archive keeps weekly copies.";
  await saveRevision(2, currentQuote);
  const { getStudioKnowledgeInsight } = await import("./knowledge");
  const readDetail = (evidence = 0) => getStudioKnowledgeInsight(locationId, statementId, { evidence, reviews: 0, units: 0 });
  const forEvidence = (revision: number, id: string) => ({
    kind: "evidence", href: `/studio/knowledge/evidence/${statementId}/${revision}/${id}`,
  });
  const after = await readOutline();
  assert.equal(after?.evidenceCount, 52);
  assert.equal(after?.independentlySupported, true);
  assert.equal(after?.codeVerification?.sha, privateMetadata);
  assert.deepEqual(after?.bulletCitations, { [restricted]: forEvidence(2, restricted), [later]: forEvidence(2, later) });
  const ownerDetail = await readDetail();
  assert.equal(ownerDetail?.evidence[0]?.payload.quote, `${currentQuote} ${marker}`);
  assert.equal(ownerDetail?.record?.title, privateMetadata);
  assert.equal(ownerDetail?.verifiedFrames.evidence.has(restricted), true);
  const { studioKnowledgeMediaRedirectResponse } = await import("./media-download");
  const ownerFrame = await studioKnowledgeMediaRedirectResponse(locationId, "evidence", restricted);
  assert.equal(ownerFrame.status, 302);
  assert.equal(ownerFrame.headers.get("location"), "https://synthetic-store.invalid/private-frame");
  assert.equal((await studioKnowledgeMediaRedirectResponse("another-location", "evidence", restricted)).status, 404);
  const open = (revision: number, id: string, userId = owner.p_user) => db.call<{ status: string; historical?: boolean; quote?: string; source?: { removed: boolean } }>(
    "studio_knowledge_resolve_evidence", { ...owner, p_user: userId, p_statement: statementId, p_revision: revision, p_evidence: id });
  const historical = await open(1, old);
  assert.equal(historical.quote, oldQuote);
  assert.equal(historical.historical, true);
  assert.equal(historical.source?.removed, true);
  assert.equal((await open(2, restricted)).quote, `${currentQuote} ${marker}`);
  assert.equal((await open(2, old)).status, "unavailable");

  const userId = "kb-active-member";
  await client.$executeRaw`
    INSERT INTO public."User"(id,"authRealm","clerkId",email) VALUES (${userId},'substo',${userId},'outline-member@example.test')`;
  await client.$executeRaw`INSERT INTO public."_LocationToUser"("A","B") VALUES (${locationId},${userId})`;
  await client.$executeRaw`
    INSERT INTO public."UserLocationRole"(id,"userId","locationId",role) VALUES (${userId},${userId},${locationId},'MEMBER')`;
  const previousActor = outlineActor;
  // Deliberately keep the cached app role elevated. The database membership controls these reads.
  outlineActor = { role: "ADMIN", userId, app: "substo" };
  try {
    assert.equal((await open(2, restricted, userId)).status, "unavailable");
    assert.equal((await studioKnowledgeMediaRedirectResponse(locationId, "evidence", restricted)).status, 404);
    assert.equal((await open(1, old, userId)).quote, oldQuote);
    const member = await readOutline();
    assert.equal(member?.statement, currentQuote);
    assert.equal(member.evidenceCount, 51);
    assert.equal(member.independentlySupported, false);
    assert.equal(member.codeVerification, null);
    assert.deepEqual(member.evidence.map(item => item.id), Array.from({ length: 20 }, (_, index) => evidenceId(23 + index)));
    assert.deepEqual(member.bulletCitations, { [later]: forEvidence(2, later) });
    assert.ok(member.outline?.bullets.every(bullet => typeof bullet !== "string" && bullet.citations.join() === later));

    const detail = await readDetail();
    assert.equal(detail?.insight.statement, currentQuote);
    assert.equal(detail.insight.source_id, null);
    assert.equal(detail.record, null);
    assert.equal(detail.hasMoreEvidence, true);
    assert.deepEqual(detail.evidence.map(item => item.id), Array.from({ length: 50 }, (_, index) => evidenceId(23 + index)));
    const next = await readDetail(1);
    assert.deepEqual(next?.evidence.map(item => item.id), [later]);
    assert.equal(next?.hasMoreEvidence, false);
    for (const result of [member, detail, next]) {
      const serialized = JSON.stringify(result);
      for (const value of [marker, privateMetadata, restricted, privateSource, "private-frame.png"]) assert.equal(serialized.includes(value), false);
    }
    assert.equal(detail.verifiedFrames.evidence.has(restricted), false);

    await client.$executeRaw`UPDATE studio.studio_records SET payload='{"visibility":"restricted"}'
      WHERE (location_id,id)=(${locationId},${revocableSource}::uuid)`;
    assert.equal((await open(2, later, userId)).status, "unavailable");
    const revoked = await readOutline();
    assert.equal(revoked?.evidenceCount, 50);
    assert.equal(revoked.bulletCitations, undefined);
    assert.equal(JSON.stringify(revoked).includes(later), false);
    assert.equal((await readDetail())?.hasMoreEvidence, false);
    assert.deepEqual((await readDetail(1))?.evidence, []);

    outlineActor = { ...outlineActor, app: "estio" };
    assert.deepEqual((await listSubjectTakeaways(locationId, subjectId, subjectId, undefined, 0))?.takeaways, []);
    assert.equal(await readDetail(), null);

    outlineActor = { ...outlineActor, app: "substo" };
    await client.$executeRaw`
      UPDATE studio.studio_knowledge_statements SET status='pending'
      WHERE (location_id,id)=(${locationId},${statementId}::uuid)`;
    assert.equal(await readDetail(), null);
    assert.equal(await readOutline(), undefined);
    outlineActor = previousActor;
    assert.equal((await readDetail())?.insight.status, "pending");
  } finally {
    outlineActor = previousActor;
  }

  const args = { ...owner, p_subject: subjectId, p_action: "bin" };
  const impact = await db.call<{ stamp: string; blockers: string[]; counts: Record<string, number> }>(
    "studio_preview_knowledge_subject_bin", args);
  assert.deepEqual(impact.blockers, []);
  assert.equal(impact.counts.files, 1);
  assert.deepEqual(await db.call("studio_change_knowledge_subject_bin", { ...args, p_stamp: impact.stamp }), { outcome: "ok" });
  assert.equal((await studioKnowledgeMediaRedirectResponse(locationId, "evidence", restricted)).status, 404);
  assert.equal((await open(2, restricted)).status, "unavailable");
  assert.equal(await db.call("studio_restore_knowledge_subject_bin", { ...owner, p_subject: subjectId }), true);
  assert.equal((await studioKnowledgeMediaRedirectResponse(locationId, "evidence", restricted)).status, 302);

  const again = await db.call<{ stamp: string }>("studio_preview_knowledge_subject_bin", args);
  assert.deepEqual(await db.call("studio_change_knowledge_subject_bin", { ...args, p_stamp: again.stamp }), { outcome: "ok" });
  await client.$executeRaw`UPDATE studio.studio_knowledge_subject_bin SET deleted_at=clock_timestamp()-interval '31 days'
    WHERE (location_id,subject_id)=(${locationId},${subjectId}::uuid)`;
  const { runStudioBinPurge } = await import("./bin-purge");
  const storage = new Set([frameKey]);
  let interrupted = true;
  const store = { bucket: "test-media", async deleteObject(key: string) {
    assert.equal(key, frameKey);
    if (interrupted) throw new Error("Synthetic storage interruption");
    storage.delete(key);
  } };
  const subjectPurgeDb = { call<T>(fn: string, params?: Record<string, unknown>) {
    if (fn === "studio_bin_purge_candidates") return Promise.resolve([] as T);
    return db.call<T>(fn, params);
  } };
  assert.deepEqual(await runStudioBinPurge({ db: subjectPurgeDb, store }), { purged: 0, failed: 1, objectsDeleted: 0 });
  assert.equal(await db.call("studio_restore_knowledge_subject_bin", { ...owner, p_subject: subjectId }), false);
  assert.equal(storage.has(frameKey), true);
  interrupted = false;
  assert.deepEqual(await runStudioBinPurge({ db: subjectPurgeDb, store }), { purged: 1, failed: 0, objectsDeleted: 1 });
  assert.equal(storage.size, 0);
  assert.equal(await db.call("studio_preview_knowledge_subject_bin", { ...args, p_action: "bin_forever" }), null);

});

test("a saved topic selection survives a merge chain in its subject and appears in topic history", async () => {
  const { getSubject } = await import("./knowledge-base");
  const { topicOptions, subjectHref } = await import("./knowledge-screens-presenter");
  const { listTopicStructureHistory, resolveSubjectTopic } = await import("./knowledge-topic-structure");
  const locationId = "kb-active-readers";
  const member = { p_location: locationId, p_app: "substo", p_user: "kb-active-owner" };
  const makeSubject = (name: string) => db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    ...member, p_request: crypto.randomUUID(), p_name: name, p_template: "product", p_lenses: ["feature"],
  });
  const { topicId: subject } = await makeSubject(`Topic identity ${crypto.randomUUID()}`);
  const { topicId: otherSubject } = await makeSubject(`Other identity ${crypto.randomUUID()}`);
  const makeTopic = (name: string) => db.call<{ topicId: string }>("studio_create_knowledge_topic", {
    ...member, p_request: crypto.randomUUID(), p_subject: subject, p_parent: null, p_name: name,
  });
  const { topicId: old } = await makeTopic("Water supply");
  const { topicId: middle } = await makeTopic("Irrigation");
  const { topicId: current } = await makeTopic("Garden systems");
  const savedLink = new URL(subjectHref(subject, old), "https://studio.example.invalid");
  const merge = (from: string, into: string) => db.call("studio_merge_knowledge_topics", {
    ...member, p_request: crypto.randomUUID(), p_from: from, p_into: into,
  });

  await merge(old, middle);
  await merge(middle, current);
  const loaded = await getSubject(locationId, subject);
  assert.ok(loaded);
  assert.deepEqual(topicOptions(loaded.tree).map(option => option.node.id), [subject, current]);
  const topic = savedLink.searchParams.get("topic")!;
  assert.equal(await resolveSubjectTopic(locationId, subject, topic), current);
  assert.equal(await resolveSubjectTopic(locationId, otherSubject, topic), null);
  assert.equal(await resolveSubjectTopic("different-location", subject, topic), null);

  const history = await listTopicStructureHistory(locationId, subject, 0);
  assert.deepEqual(history.items.map(entry => [entry.topicName, entry.destinationName, entry.attribution]), [
    ["Irrigation", "Garden systems", "You"],
    ["Water supply", "Irrigation", "You"],
  ]);
});

test("subject removal archives a setup receipt and restores it without restarting the job", async () => {
  const owner = { p_location: "kb-active-readers", p_app: "substo", p_user: "kb-active-owner" };
  const { topicId: subjectId } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    ...owner, p_request: crypto.randomUUID(), p_name: "Synthetic work receipt", p_template: "blank", p_lenses: [],
  });
  const setup = { ...owner, p_request: crypto.randomUUID(), p_subject: subjectId, p_note: "Collect the opening hours." };
  const started = await db.call<{ outcome: string; jobId: string }>("studio_start_knowledge_setup", setup);
  assert.equal(started.outcome, "queued");

  const bin = { ...owner, p_subject: subjectId, p_action: "bin" };
  const preview = await db.call<{ stamp: string; blockers: string[]; counts: Record<string, number> }>(
    "studio_preview_knowledge_subject_bin", bin);
  assert.deepEqual(preview.blockers, []);
  assert.equal(preview.counts.receipts, 2);
  assert.equal(preview.counts.jobs, 1);
  assert.deepEqual(await db.call("studio_change_knowledge_subject_bin", { ...bin, p_stamp: preview.stamp }), { outcome: "ok" });
  assert.equal(await db.one(Prisma.sql`SELECT id FROM studio.studio_jobs WHERE id=${started.jobId}::uuid`), null);
  assert.equal(await db.call("studio_restore_knowledge_subject_bin", { ...owner, p_subject: subjectId }), true);
  assert.deepEqual(await db.call("studio_start_knowledge_setup", setup), { ...started, reused: true });
  assert.deepEqual(await db.one(Prisma.sql`SELECT status FROM studio.studio_jobs WHERE id=${started.jobId}::uuid`),
    { status: "cancelled" });

  const remove = { ...bin, p_action: "forever" };
  const permanent = await db.call<{ stamp: string; blockers: string[] }>("studio_preview_knowledge_subject_bin", remove);
  assert.deepEqual(permanent.blockers, []);
  assert.deepEqual(await db.call("studio_change_knowledge_subject_bin", { ...remove, p_stamp: permanent.stamp }), { outcome: "ok" });
  assert.equal(await db.call("studio_restore_knowledge_subject_bin", { ...owner, p_subject: subjectId }), false);
});
