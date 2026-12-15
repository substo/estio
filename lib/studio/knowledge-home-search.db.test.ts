import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";
import type { StudioAccess } from "./access";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run through the disposable Studio AI routing suite.");
const client = new PrismaClient({ datasourceUrl: url });
const outside = createStudioDb(client);
const locationId = "fixture-knowledge-search";
const owner: StudioAccess = { app: "substo", role: "ADMIN", userId: "fixture-search-owner", locationId, locationName: "Search fixture" };
// A stale elevated request role must not overrule actual membership.
const member: StudioAccess = { ...owner, userId: "fixture-search-member" };
let access = member;
let db = outside;

after(() => client.$disconnect());
mock.module("server-only", {});
mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: { getStudioAccess: async () => access } });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: {
  rows: (query: Parameters<typeof db.rows>[0]) => db.rows(query),
} } });

test("Knowledge search and listing page only accessible results and hide private source labels", async () => {
  const { searchKnowledgeHome } = await import("./knowledge-home-search");
  const { listStudioKnowledge } = await import("./knowledge");
  const { listSubjects } = await import("./knowledge-base");
  const discard = new Error("Discard temporary search fixtures");
  await assert.rejects(client.$transaction(async tx => {
    db = createStudioDb(tx);
    await tx.$executeRaw`CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
      LANGUAGE sql STABLE SET search_path='' AS 'SELECT true'`;
    await tx.$queryRaw`SELECT studio.studio_create_substo_location(${locationId},'Synthetic Knowledge search',${owner.userId})`;
    await tx.$executeRaw`INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
      VALUES(${locationId},'substo',${member.userId},'member')`;
    const identity = { p_location: locationId, p_app: "substo", p_user: owner.userId };
    const { topicId: subject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      ...identity, p_request: randomUUID(), p_name: "Synthetic Castle Archive", p_template: "product", p_lenses: ["feature"],
    });
    const children: string[] = [];
    for (const name of ["Synthetic Reading Room", "Secret Orchid Topic"]) {
      const { topicId } = await db.call<{ topicId: string }>("studio_create_knowledge_topic", {
        ...identity, p_request: randomUUID(), p_subject: subject, p_parent: subject, p_name: name,
      });
      children.push(topicId);
    }
    const [publicTopic, privateTopic] = children;
    const source = randomUUID();
    await tx.$executeRaw`UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}'
      WHERE (location_id,id)=(${locationId},${privateTopic}::uuid)`;
    await tx.$executeRaw`INSERT INTO studio.studio_records(location_id,id,title,kind,payload)
      VALUES(${locationId},${source}::uuid,'Hidden source label needlework','reference','{"visibility":"private"}')`;

    const visible = Array.from({ length: 51 }, () => randomUUID());
    const hidden = randomUUID();
    const pending = randomUUID();
    const rejected = randomUUID();
    await tx.$executeRaw`
      INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,source_id,head_revision)
      SELECT ${locationId},id,${subject}::uuid,CASE WHEN id=${hidden}::uuid THEN ${privateTopic}::uuid ELSE ${publicTopic}::uuid END,
        CASE WHEN id=${pending}::uuid THEN 'pending' WHEN id=${rejected}::uuid THEN 'rejected' ELSE 'approved' END,
        'internal',CASE WHEN id=${visible[0]}::uuid THEN ${source}::uuid END,1
      FROM unnest(${[...visible, hidden, pending, rejected]}::uuid[]) AS id`;
    await tx.$executeRaw`
      WITH facts AS (
        SELECT id,status,CASE WHEN id=${hidden}::uuid THEN 'Secret Orchid confidential text.'
          WHEN id=${visible[0]}::uuid THEN 'Quarterly access rules cover the reading room.'
          ELSE 'Quarterly access records.' END AS fact,evidence
        FROM studio.studio_knowledge_statements CROSS JOIN LATERAL (SELECT gen_random_uuid() AS evidence) e
        WHERE location_id=${locationId}
      ), revisions AS (
        INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,reason,
          original_status,level_state,levels)
        SELECT ${locationId},id,1,fact,'Synthetic fixture',status,'current',
          studio.studio_validate_revision_reading_levels(fact,studio.studio_knowledge_edit_levels(fact),ARRAY[evidence],true,ARRAY[evidence])
        FROM facts RETURNING statement_id
      )
      INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,source_id,payload,snapshot,authority,relation)
      SELECT ${locationId},f.id,1,f.evidence,CASE WHEN f.id=${visible[0]}::uuid THEN ${source}::uuid END,
        jsonb_build_object('quote',f.fact),'{}','internal','supports'
      FROM facts f JOIN revisions r ON r.statement_id=f.id`;
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;

    const first = await listStudioKnowledge(locationId, "all", null, 0);
    const second = await listStudioKnowledge(locationId, "all", null, 1);
    assert.equal(first?.insights.length, 50);
    assert.equal(first?.hasNext, true);
    assert.equal(second?.insights.length, 1);
    const all = [...first!.insights, ...second!.insights];
    assert.deepEqual(new Set(all.map(row => row.id)), new Set(visible));
    assert.equal(all.find(row => row.id === visible[0])?.source_id, null);
    assert.doesNotMatch(JSON.stringify(all), /Secret Orchid|needlework/);
    assert.equal((await listStudioKnowledge(locationId, "pending", null, 0))?.insights.length, 0);

    const named = await searchKnowledgeHome(locationId, "Castle Archive", 0);
    assert.equal(named?.matches[0]?.id, subject);
    assert.equal((await searchKnowledgeHome(locationId, "Reading Room", 0))?.matches[0]?.id, publicTopic);
    const found = await searchKnowledgeHome(locationId, "quarterly access", 0);
    const next = await searchKnowledgeHome(locationId, "quarterly access", 1);
    assert.equal(found?.matches.length, 25);
    assert.equal(found?.hasNext, true);
    assert.equal(next?.matches.length, 25);
    assert.equal(new Set([...found!.matches, ...next!.matches].map(row => row.id)).size, 50);
    assert.deepEqual((await searchKnowledgeHome(locationId, "Secret Orchid", 0))?.matches, []);
    assert.deepEqual((await searchKnowledgeHome(locationId, "needlework", 0))?.matches, []);
    assert.equal((await listSubjects(locationId))?.find(row => row.id === subject)?.topicCount, 1);

    access = owner;
    assert.equal((await listStudioKnowledge(locationId, "pending", null, 0))?.insights[0]?.id, pending);
    assert.equal((await listStudioKnowledge(locationId, "rejected", null, 0))?.insights[0]?.id, rejected);
    assert.equal((await listStudioKnowledge(locationId, "all", publicTopic, 0))?.insights
      .find(row => row.id === visible[0])?.source_name ?? (await listStudioKnowledge(locationId, "all", publicTopic, 1))?.insights
      .find(row => row.id === visible[0])?.source_name, "Hidden source label needlework");
    assert.ok((await searchKnowledgeHome(locationId, "Secret Orchid", 0))?.matches.some(row => row.id === hidden));
    const request = { ...identity, p_subject: subject, p_action: "bin" };
    const preview = await db.call<{ stamp: string }>("studio_preview_knowledge_subject_bin", request);
    assert.deepEqual(await db.call("studio_change_knowledge_subject_bin", { ...request, p_stamp: preview.stamp }), { outcome: "ok" });
    assert.deepEqual((await searchKnowledgeHome(locationId, "quarterly access", 0))?.matches, []);
    assert.deepEqual((await searchKnowledgeHome(locationId, "Castle Archive", 0))?.matches, []);
    assert.deepEqual((await listStudioKnowledge(locationId, "all", null, 0))?.insights, []);
    throw discard;
  }, { timeout: 15_000 }), error => error === discard);
});

test("subject removal stops at the database write fence while a worker has the Location", async () => {
  const raceLocation = `fixture-subject-writer-race-${randomUUID()}`;
  const identity = { p_location: raceLocation, p_app: "substo", p_user: "fixture-race-owner" };
  await client.$queryRaw`SELECT studio.studio_create_substo_location(${raceLocation},'Synthetic writer race',${identity.p_user})`;
  const { topicId } = await outside.call<{ topicId: string }>("studio_create_knowledge_subject", {
    ...identity, p_request: randomUUID(), p_name: "Concurrent fictional subject", p_template: "product", p_lenses: ["feature"],
  });
  const request = { ...identity, p_subject: topicId, p_action: "forever" };
  const preview = await outside.call<{ stamp: string }>("studio_preview_knowledge_subject_bin", request);
  const holding = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const worker = client.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('knowledge-erasure:'||${raceLocation},0))`;
    holding.resolve();
    await release.promise;
  }, { timeout: 10_000 });
  await Promise.race([holding.promise, worker]);
  try {
    await assert.rejects(outside.call("studio_change_knowledge_subject_bin", { ...request, p_stamp: preview.stamp }), { code: "55P03" });
  } finally {
    release.resolve();
    await worker;
  }
  assert.deepEqual(await outside.call("studio_change_knowledge_subject_bin", { ...request, p_stamp: preview.stamp }), { outcome: "ok" });
  assert.equal(await outside.call("studio_preview_knowledge_subject_bin", request), null);
});
