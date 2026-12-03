import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";

const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).searchParams.get("host")?.includes("estio-studio-test.")) {
  throw new Error("Run the Knowledge intake test against the disposable cluster in scripts/test-studio-ai-routing.sh");
}

const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const db = createStudioDb(client);
after(() => client.$disconnect());
mock.module("server-only", { namedExports: {} });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });

test("the Library and subject agree on intake stages and applied evidence", async () => {
  const { listKnowledgeIntakeSources } = await import("./knowledge-intake-data");
  const locationId = "content-knowledge-location";
  const access = { locationId, app: "substo" as const };
  const proposal = await db.one<{ id: string; subjectId: string; recordId: string }>(Prisma.sql`
    SELECT id, subject_id AS "subjectId", evidence_refs#>>'{0,sourceId}' AS "recordId"
    FROM studio.studio_knowledge_updates WHERE location_id=${locationId} AND status='proposed'`);
  assert.ok(proposal);
  const { id, recordId, subjectId } = proposal;
  const byRecord = await listKnowledgeIntakeSources(access, { recordId });
  assert.equal(byRecord.length, 1);
  assert.partialDeepStrictEqual(byRecord[0], { subjectId, status: "complete", proposed: 1, applied: false });
  assert.deepEqual(await listKnowledgeIntakeSources(access, { subjectId }), byRecord);
  assert.deepEqual(await listKnowledgeIntakeSources({ ...access, locationId: "another-location" }, { recordId }), []);

  const another = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
    p_location: locationId, p_app: access.app, p_user: "content-knowledge-owner", p_request: crypto.randomUUID(),
    p_name: "Another subject", p_template: "market", p_lenses: ["how_to"],
  });
  const queuedId = await db.call<string>("studio_queue_knowledge_intake", {
    p_location: locationId, p_app: access.app, p_actor: "content-knowledge-owner",
    p_source: recordId, p_subject: another.topicId, p_watch: null, p_authority: "community",
  });
  assert.partialDeepStrictEqual((await listKnowledgeIntakeSources(access, { subjectId: another.topicId }))[0],
    { recordId, status: "queued", proposed: 0, applied: false });

  await client.$executeRaw`UPDATE studio.studio_jobs SET status='running', lease_owner='fixture-intake',
    lease_token=gen_random_uuid(), lease_expires_at=clock_timestamp()+interval '60 seconds'
    WHERE location_id=${locationId} AND id=${queuedId}::uuid`;
  assert.equal((await listKnowledgeIntakeSources(access, { subjectId: another.topicId }))[0].status, "running");

  await db.call("studio_apply_knowledge_update", {
    p_location: locationId, p_app: access.app, p_user: "content-knowledge-owner", p_request: crypto.randomUUID(),
    p_update: id, p_mode: "owner", p_edits: {},
  });
  assert.partialDeepStrictEqual((await listKnowledgeIntakeSources(access, { subjectId }))[0],
    { recordId, status: "complete", proposed: 0, applied: true });
});

test("page knowledge is current, bound to its Location and usable as agent context", async () => {
  const { getPageKnowledge, listCodePages, codeContextPack } = await import("./knowledge-code-context");
  const locationId = "living-code";
  const subject = await db.one<{ id: string }>(Prisma.sql`
    SELECT subject_id AS id FROM studio.studio_knowledge_watches WHERE location_id=${locationId} AND source_type='code_changes'`);
  assert.ok(subject);
  assert.deepEqual(await listCodePages(db, locationId, subject.id), [{ key: "page:/studio/knowledge", kind: "page", route: "/studio/knowledge" }]);
  assert.equal(await getPageKnowledge(db, "another-location", "/studio/knowledge"), null);
  assert.equal(await getPageKnowledge(db, locationId, "/studio/knowledge", crypto.randomUUID()), null);
  const page = await getPageKnowledge(db, locationId, "page:/studio/knowledge", subject.id);
  assert.ok(page);
  assert.equal(page.takeaways[0].state, "verified");
  assert.match(codeContextPack(page), /The Knowledge page uses Studio actions/);
  assert.match(codeContextPack(page), /Verified at dddddddd, 2026-12-01/);
});

test("the context pack reads approved subject Knowledge and excludes superseded and proposed statements", async () => {
  const { getApprovedKnowledgeContext } = await import("./knowledge-approved-context");
  const locationId = "local-project";
  const subject = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_topics WHERE location_id=${locationId} AND id=subject_id`);
  assert.ok(subject);
  const scope = await getApprovedKnowledgeContext(db, locationId, subject.id);
  assert.match(scope ?? "", /Keep the review queue on the subject/);
  const topic = await getApprovedKnowledgeContext(db, locationId, "/studio/knowledge/updates", subject.id);
  assert.match(topic ?? "", /Keep the review queue on the subject/);
  assert.equal(await getApprovedKnowledgeContext(db, "another-location", subject.id), null);
  const row = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_insights WHERE location_id=${locationId} AND subject_id=${subject.id}::uuid AND status='approved'`);
  assert.ok(row);
  await client.$executeRaw`UPDATE studio.studio_knowledge_updates
    SET status='proposed', decided_by=NULL,decided_at=NULL,decision=NULL WHERE location_id=${locationId}`;
  await client.$executeRaw`UPDATE studio.studio_knowledge_insights SET status='superseded' WHERE location_id=${locationId} AND id=${row.id}::uuid`;
  assert.doesNotMatch(await getApprovedKnowledgeContext(db, locationId, subject.id) ?? "", /Keep the review queue on the subject/);
});
