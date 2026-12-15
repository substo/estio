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
let outlineActor = { role: "ADMIN", userId: "kb-active-owner" };
after(() => client.$disconnect());
mock.module("server-only", { namedExports: {} });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });
mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async (locationId: string) => ({ locationId, app: "substo", ...outlineActor }),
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

test("bullet links resolve beyond the Full text cap and stay pinned after a new revision", async () => {
  const { listSubjectTakeaways } = await import("./knowledge-screens-data");
  const locationId = "kb-active-readers";
  const owner = { p_location: locationId, p_app: "substo", p_user: "kb-active-owner" };
  const { topicId: subjectId } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    ...owner, p_request: crypto.randomUUID(), p_name: "Synthetic evidence cap", p_template: "product", p_lenses: ["feature"],
  });
  const statementId = crypto.randomUUID();
  const evidenceId = (index: number) => `31000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  async function saveRevision(revision: number, quote: string, visibility = "location") {
    const cited = evidenceId(revision === 1 ? 21 : 22);
    const levels = {
      headline: quote,
      bullets: ["Copy schedule", "Archive timing", "Backup cadence"].map(label => ({ text: `**${label}:** ${quote}`, citations: [cited] })),
      sentenceSpans: [{ start: 0, end: quote.length, citations: [cited] }],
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
      const ids = revision === 1 ? Array.from({ length: 21 }, (_, index) => evidenceId(index + 1)) : [cited];
      await tx.$executeRaw`
        INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,authority,relation)
        SELECT ${locationId},${statementId}::uuid,${revision},id,
          jsonb_build_object('quote',${quote}::text,'visibility',${visibility}::text),'internal','supports'
        FROM unnest(${ids}::uuid[]) AS id`;
      if (revision > 1) await tx.$executeRaw`
        UPDATE studio.studio_knowledge_statements SET head_revision=${revision}
        WHERE (location_id,id)=(${locationId},${statementId}::uuid)`;
    });
    return cited;
  }
  const oldQuote = "The archive keeps daily copies.";
  const old = await saveRevision(1, oldQuote);
  const readOutline = async () => (await listSubjectTakeaways(locationId, subjectId, subjectId, undefined, 0))?.takeaways[0];
  const before = await readOutline();
  assert.equal(before?.evidenceCount, 21);
  assert.equal(before.evidence.length, 20);
  assert.ok(!before.evidence.some(entry => entry.id === old));
  assert.deepEqual(before.bulletCitations?.[old], { kind: "evidence", href: `/studio/knowledge/evidence/${statementId}/1/${old}` });

  const currentQuote = "The archive keeps weekly copies.";
  const current = await saveRevision(2, currentQuote, "restricted");
  const after = await readOutline();
  assert.deepEqual(after?.bulletCitations, { [current]: { kind: "evidence", href: `/studio/knowledge/evidence/${statementId}/2/${current}` } });
  const open = (revision: number, id: string) => db.call<{ status: string; historical?: boolean; quote?: string }>(
    "studio_knowledge_resolve_evidence", { ...owner, p_statement: statementId, p_revision: revision, p_evidence: id });
  const historical = await open(1, old);
  assert.equal(historical.quote, oldQuote);
  assert.equal(historical.historical, true);
  assert.equal((await open(2, current)).quote, currentQuote);
  assert.equal((await open(2, old)).status, "unavailable");

  const userId = "kb-active-member";
  await client.$executeRaw`
    INSERT INTO public."User"(id,"authRealm","clerkId",email) VALUES (${userId},'substo',${userId},'outline-member@example.test')`;
  await client.$executeRaw`INSERT INTO public."_LocationToUser"("A","B") VALUES (${locationId},${userId})`;
  await client.$executeRaw`
    INSERT INTO public."UserLocationRole"(id,"userId","locationId",role) VALUES (${userId},${userId},${locationId},'MEMBER')`;
  const previousActor = outlineActor;
  outlineActor = { role: "MEMBER", userId };
  try {
    const member = await readOutline();
    assert.equal(member?.statement, currentQuote);
    assert.equal(member.bulletCitations, undefined);
  } finally {
    outlineActor = previousActor;
  }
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
