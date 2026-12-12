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
mock.module(new URL("../db.ts", import.meta.url).href, { defaultExport: client });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });

mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async (locationId: string) => ({ locationId, app: "substo", role: "ADMIN", userId: "discovery-owner" }),
} });
mock.module(new URL("./paid-workspace.ts", import.meta.url).href, { namedExports: {
  requireOwnStudioCommandLocation: async (locationId: string) => ({ locationId, app: "substo", userId: "discovery-owner" }),
} });

test("subject settings identify accepted sources and distinguish a finished discovery run from a queued job", async () => {
  const { getKnowledgeDiscovery } = await import("./knowledge-discovery");
  const { listKnowledgeWatches, listSubjectProjectPaths } = await import("./knowledge-watches");
  const locationId = "discovery-fixture";
  const subject = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_topics WHERE location_id=${locationId} AND id=subject_id
    AND payload->>'name'='Discovery subject'`);
  assert.ok(subject);
  const subjectId = subject.id;
  const watches = await listKnowledgeWatches(locationId, subjectId);
  assert.ok(watches?.some(watch => watch.source_type === "youtube_channel" && watch.source_name === "Updates"));
  assert.deepEqual(await listSubjectProjectPaths("discovery-foreign", subjectId), []);

  await client.$executeRaw`SELECT studio.studio_enqueue_job(${locationId},'studio.knowledge_discover',
    jsonb_build_object('subjectId',${subjectId}::uuid),'settings-fixture:discovery','discovery-owner',1)`;
  const discovery = await getKnowledgeDiscovery(locationId, subjectId);
  assert.equal(discovery?.job?.status, "queued");
  assert.equal(discovery?.lastRun?.status, "succeeded");
  assert.ok(Number.isFinite(Date.parse(discovery?.lastRun?.finishedAt ?? "")));
  assert.ok(discovery?.references.some(source => source.platform === "forum"));
});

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
  // The Library-import path still queues the extraction stages for an imported source.
  const queuedId = (await db.one<{ id: string }>(Prisma.sql`
    SELECT (studio.studio_enqueue_job(${locationId},'studio.import_knowledge',
      jsonb_build_object('app',${access.app}::text,'recordId',${recordId}::uuid,'subjectId',${another.topicId}::uuid,'authority','community'),
      ${"fixture-intake:" + recordId + ":" + another.topicId},'content-knowledge-owner',20)).id::text AS id`))!.id;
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
  await client.$executeRaw`SELECT public.test_copy_statement_baseline(${locationId})`;
  assert.partialDeepStrictEqual((await listKnowledgeIntakeSources(access, { subjectId }))[0],
    { recordId, status: "complete", proposed: 0, applied: true });
});

test("page knowledge is current, bound to its Location and usable as agent context", async () => {
  const { getPageKnowledge, listCodePages, codeContextPack } = await import("./knowledge-code-context");
  const locationId = "living-code";
  await client.$executeRaw`SELECT public.test_copy_statement_baseline(${locationId})`;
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
  await client.$executeRaw`SELECT public.test_copy_statement_baseline(${locationId})`;
  const subject = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_topics WHERE location_id=${locationId} AND id=subject_id`);
  assert.ok(subject);
  const scope = await getApprovedKnowledgeContext(db, locationId, subject.id);
  assert.match(scope ?? "", /Keep the review queue on the subject/);
  const topic = await getApprovedKnowledgeContext(db, locationId, `/studio/knowledge/subjects/${subject.id}`, subject.id);
  assert.match(topic ?? "", /Keep the review queue on the subject/);
  assert.equal(await getApprovedKnowledgeContext(db, "another-location", subject.id), null);
  const row = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_statement_heads WHERE location_id=${locationId} AND subject_id=${subject.id}::uuid AND status='approved'`);
  assert.ok(row);
  await client.$executeRaw`UPDATE studio.studio_knowledge_updates
    SET status='proposed', decided_by=NULL,decided_at=NULL,decision=NULL WHERE location_id=${locationId}`;
  await client.$executeRaw`UPDATE studio.studio_knowledge_statements SET status='superseded' WHERE location_id=${locationId} AND id=${row.id}::uuid`;
  assert.doesNotMatch(await getApprovedKnowledgeContext(db, locationId, subject.id) ?? "", /Keep the review queue on the subject/);
});

test("subject paste intake stores exactly 5,000,000 UTF-8 bytes and replays every byte", async () => {
  const locationId = "discovery-fixture";
  const origin = "https://substo.example";
  mock.module(new URL("../platform/profile.ts", import.meta.url).href, { namedExports: {
    getPlatformProfile: async () => ({ origin, userId: "discovery-owner", brand: "substo" }),
  } });
  mock.module(new URL("../auth/tenant-context.ts", import.meta.url).href, { namedExports: {
    resolveTenantContext: async () => ({ locationId }),
  } });
  const { POST } = await import("../../app/(main)/studio/(tenant)/knowledge/intake/api/route");
  const subject = await db.one<{ id: string }>(Prisma.sql`
    SELECT id FROM studio.studio_knowledge_topics WHERE location_id=${locationId} AND id=subject_id
    AND payload->>'name'='Discovery subject'`);
  assert.ok(subject);

  const firstParagraph = "😀".repeat(5000) + "\r\n\r\n";
  const lastCharacter = "é";
  const secondParagraph = "\0".repeat(32767) + "😀" + "\0".repeat(2_000_000);
  const text = firstParagraph + secondParagraph
    + "x".repeat(5_000_000 - Buffer.byteLength(firstParagraph + secondParagraph + lastCharacter)) + lastCharacter;
  const bytes = Buffer.from(text);
  assert.equal(bytes.length, 5_000_000);
  const command = { action: "paste", requestId: crypto.randomUUID(), subjectId: subject.id, topicId: null, text };
  const submit = (body: typeof command, tenant = locationId) => POST(new Request(origin + "/studio/knowledge/intake/api", {
    method: "POST", headers: { origin, "content-type": "application/json", "X-Studio-Tenant": tenant },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({}) });

  assert.equal((await submit({ ...command, text: "unauthorized" }, "discovery-foreign")).status, 409);
  const oversized = await submit({ ...command, text: text + "x" });
  assert.equal(oversized.status, 413);

  const first = await submit(command);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { submissionId: command.requestId });
  const again = await submit(command);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { submissionId: command.requestId });
  assert.equal((await submit({ ...command, text: "Different content" })).status, 409);

  const versions = await db.rows<{ id: string; byte_length: number; actor: string }>(Prisma.sql`
    SELECT v.id, v.byte_length, s.actor_clerk_user_id AS actor
    FROM studio.studio_knowledge_paste_versions v
    JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
    WHERE s.location_id=${locationId} AND s.id=${command.requestId}::uuid AND s.subject_id=${subject.id}::uuid`);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].actor, "discovery-owner");
  assert.equal(versions[0].byte_length, bytes.length);
  const units = await db.rows<{ ordinal: number; byte_start: number; body: string }>(Prisma.sql`
    SELECT ordinal, byte_start, encode(body, 'base64') AS body FROM studio.studio_knowledge_paste_units
    WHERE location_id=${locationId} AND version_id=${versions[0].id}::uuid ORDER BY ordinal`);
  assert.ok(units.length > 1);
  let byteStart = 0;
  const chunks = units.map((unit, index) => {
    assert.equal(unit.ordinal, index);
    assert.equal(unit.byte_start, byteStart);
    const chunk = Buffer.from(unit.body, "base64");
    byteStart += chunk.length;
    new TextDecoder("utf-8", { fatal: true }).decode(chunk);
    return chunk;
  });
  assert.equal(chunks[0].toString(), firstParagraph);
  assert.equal(chunks[1].length, 32767);
  assert.ok(Buffer.concat(chunks).equals(bytes));
});
