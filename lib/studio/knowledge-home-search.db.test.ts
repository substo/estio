import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
let access: StudioAccess | null = member;
let db = outside;

after(() => client.$disconnect());
mock.module("server-only", {});
mock.module(new URL("./access.ts", import.meta.url).href, { namedExports: {
  getStudioAccess: async (location: string) => access?.locationId === location ? access : null,
} });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: {
  rows: (query: Parameters<typeof db.rows>[0]) => db.rows(query),
  one: (query: Parameters<typeof db.one>[0]) => db.one(query),
  call: (...args: Parameters<typeof db.call>) => db.call(...args),
} } });

Object.assign(globalThis, { React });
mock.module("@/lib/studio/route-context", { namedExports: {
  studioRouteParams: async (params: Promise<object>) => ({ ...(await params), locationId }),
} });
mock.module("next/navigation", { namedExports: {
  useRouter: () => ({}),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
} });
mock.module("@/lib/studio/knowledge-erasure", { namedExports: { getKnowledgeErasureOwner: async () => null } });
mock.module("@/lib/studio/subject-creation", { namedExports: { subjectCreationCitation: async () => assert.fail("Unexpected creation citation") } });
mock.module(new URL("../../app/(main)/studio/(tenant)/knowledge/subjects/new-subject.tsx", import.meta.url).href, {
  namedExports: { NewSubject: () => null },
});

function linkedQuery(html: string, path: string, query: string) {
  const href = html.matchAll(/href="([^"]+)"/g);
  const address = Array.from(href, ([, value]) => new URL(value.replaceAll("&amp;", "&"), "https://fixture.test"))
    .find(url => url.pathname === path && url.searchParams.has(query));
  assert.ok(address, `Expected a link to ${path} with ${query}`);
  return Object.fromEntries(address.searchParams);
}

test("Knowledge search and listing page only accessible results and hide private source labels", async () => {
  const { searchKnowledgeHome } = await import("./knowledge-home-search");
  const { getCurrentStudioKnowledgeInsight, getStudioKnowledgeInsight, listStudioKnowledge } = await import("./knowledge");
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
    assert.deepEqual(named?.matches.map(({ kind, id, revision }) => ({ kind, id, revision })), [{ kind: "Subject", id: subject, revision: null }]);
    assert.deepEqual((await searchKnowledgeHome(locationId, "Synthetic Reading Room", 0))?.matches
      .map(({ kind, id, revision }) => ({ kind, id, revision })), [{ kind: "Topic", id: publicTopic, revision: null }]);
    const found = await searchKnowledgeHome(locationId, "quarterly access", 0);
    const next = await searchKnowledgeHome(locationId, "quarterly access", 1);
    assert.equal(found?.matches.length, 25);
    assert.equal(found?.hasNext, true);
    assert.equal(next?.matches.length, 25);
    assert.equal(new Set([...found!.matches, ...next!.matches].map(row => row.id)).size, 50);
    assert.deepEqual((await searchKnowledgeHome(locationId, "Secret Orchid", 0))?.matches, []);
    assert.deepEqual((await searchKnowledgeHome(locationId, "needlework", 0))?.matches, []);
    assert.ok([...found!.matches, ...next!.matches].every(row => row.revision === 1));
    const { default: Home } = await import("../../app/(main)/studio/(tenant)/knowledge/page");
    const home = async (q: string, page = "0") => renderToStaticMarkup(await Home({ params: Promise.resolve({}), searchParams: Promise.resolve({ q, page }) }));
    assert.ok((await home("Castle Archive")).includes(`href="/studio/knowledge/subjects/${subject}"`));
    assert.ok((await home("Synthetic Reading Room")).includes(`href="/studio/knowledge/subjects/${subject}?topic=${publicTopic}"`));
    const nextSearch = linkedQuery(await home("quarterly access"), "/studio/knowledge", "page");
    assert.deepEqual(nextSearch, { q: "quarterly access", page: "1" });
    const pagedHit = next!.matches[0];
    assert.deepEqual(linkedQuery(await home(nextSearch.q, nextSearch.page), `/studio/knowledge/${pagedHit.id}`, "currentRevision"),
      { currentRevision: "1", q: "quarterly access", page: "1" });
    const shared = await getCurrentStudioKnowledgeInsight(locationId, visible[0], 1, 0);
    assert.equal(shared?.statement, "Quarterly access rules cover the reading room.");
    assert.deepEqual(shared?.evidence, []);
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, hidden, 1, 0), null);
    assert.equal((await listSubjects(locationId))?.find(row => row.id === subject)?.topicCount, 1);

    access = owner;
    for (const [id, status] of [[pending, "pending"], [rejected, "rejected"]]) {
      assert.equal((await getStudioKnowledgeInsight(locationId, id, { evidence: 0, reviews: 0, units: 0 }))?.insight.status, status);
      assert.equal(await getCurrentStudioKnowledgeInsight(locationId, id, 1, 0), null);
    }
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
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, visible[0], 1, 0), null);
    throw discard;
  }, { timeout: 15_000 }), error => error === discard);
});

test("dated search opens the current revision and rechecks access for each citation page", async () => {
  const { searchKnowledgeHome } = await import("./knowledge-home-search");
  const { getCurrentStudioKnowledgeInsight } = await import("./knowledge");
  const { getSavedEvidence } = await import("./knowledge-subject-sources");
  const { default: Home } = await import("../../app/(main)/studio/(tenant)/knowledge/page");
  const { default: Detail } = await import("../../app/(main)/studio/(tenant)/knowledge/[insightId]/page");
  const discard = new Error("Discard temporary dated search fixtures");
  await assert.rejects(client.$transaction(async tx => {
    db = createStudioDb(tx);
    access = member;
    await tx.$executeRaw`CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
      LANGUAGE sql STABLE SET search_path='' AS 'SELECT true'`;
    await tx.$queryRaw`SELECT studio.studio_create_substo_location(${locationId},'Synthetic Knowledge search',${owner.userId})`;
    await tx.$executeRaw`INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
      VALUES(${locationId},'substo',${member.userId},'member')`;
    const identity = { p_location: locationId, p_app: "substo", p_user: owner.userId };
    const { topicId: subject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      ...identity, p_request: randomUUID(), p_name: "Synthetic dated facts", p_template: "product", p_lenses: ["feature"],
    });
    const price = randomUUID();
    const expired = randomUUID();
    const future = randomUUID();
    const watch = randomUUID();
    const source = randomUUID();
    const restrictedSource = randomUUID();
    const historyCitation = randomUUID();
    const futureCitation = randomUUID();
    const restrictedCitation = "00000000-0000-4000-8000-000000000001";
    const citations = Array.from({ length: 51 }, (_, index) => `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
    const fullText = "From 2025-01-01, a Standard orchard permit costs six credits.";
    const historicalText = "A Standard orchard permit cost twelve credits.";
    const futureText = "A Standard orchard permit costs fifteen credits.";
    const headline = "Orchard license price";
    const bullets = ["**Entry fee:** The Standard permit costs six credits.", "**Permit category:** The price is for Standard permits.", "**Start date:** The rate applies from 2025-01-01."];
    const expiredText = "A seasonal permit costs five credits.";
    const futureOnlyText = "An invitation costs eleven credits.";
    const anchors = JSON.stringify([{ path: "fixture.txt", start: 1, end: 1 }]);
    await tx.$executeRaw`INSERT INTO studio.studio_records(location_id,id,title,kind,payload) VALUES
      (${locationId},${source}::uuid,'Public orchard record','reference','{}'),
      (${locationId},${restrictedSource}::uuid,'Restricted cypress record','reference','{"visibility":"private"}')`;
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision,source_id,payload)
      SELECT ${locationId},id,${subject}::uuid,${subject}::uuid,'approved','internal',
        CASE WHEN id=${price}::uuid THEN 5 ELSE 1 END,${restrictedSource}::uuid,'{"futureHeadMarker":"Schedule metadata"}'
      FROM unnest(${[price, expired, future]}::uuid[]) AS id`;
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours)
      VALUES(${locationId},${watch}::uuid,${subject}::uuid,'repository_docs','{}','internal',24)`;
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_code_features(location_id,watch_id,feature_key,feature,commit_sha,committed_at)
      VALUES(${locationId},${watch}::uuid,'permit',jsonb_build_object('files',${anchors}::jsonb),repeat('a',40),now())`;

    // The same shape as Phase 6: revision 4 is effective and 5 is the scheduled head.
    // Distinct reading levels test the three searchable fields without changing the saved full text.
    const levels = { headline, bullets: bullets.map(text => ({ text, citations: [0] })),
      sentenceSpans: [{ start: 0, end: fullText.length, citations: [0] }] };
    const dated = [
      { id: price, revision: 3, fact: historicalText, evidence: historyCitation, from: "2025-03-01", until: null },
      { id: price, revision: 4, fact: fullText, evidence: citations[0], from: "2025-01-01", until: null },
      { id: price, revision: 5, fact: futureText, evidence: futureCitation, from: "2099-01-01", until: null },
      { id: expired, revision: 1, fact: expiredText, evidence: randomUUID(), from: "2024-01-01", until: "2025-01-01" },
      { id: future, revision: 1, fact: futureOnlyText, evidence: randomUUID(), from: "2099-01-01", until: null },
    ];
    for (const { id, revision, fact, evidence, from, until } of dated) {
      const current = revision === 4;
      const change = randomUUID();
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_revisions
        (location_id,statement_id,revision_no,full_text,reason,original_status,level_state,levels)
        VALUES(${locationId},${id}::uuid,${revision},${fact},'Synthetic fixture','approved','current',
          studio.studio_validate_revision_reading_levels(${fact},
            CASE WHEN ${current} THEN ${JSON.stringify(levels)}::jsonb ELSE studio.studio_knowledge_edit_levels(${fact}) END,
            ARRAY[${evidence}::uuid],true,ARRAY[${evidence}::uuid]))`;
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_evidence
        (location_id,statement_id,revision_no,evidence_id,source_id,payload,authority)
        SELECT ${locationId},${id}::uuid,${revision},anchor,${source}::uuid,
          jsonb_build_object('quote',${fact}::text) || CASE WHEN ${current} AND anchor=${evidence}::uuid THEN
            jsonb_build_object('code',jsonb_build_object('watchId',${watch}::text,'key','permit','anchors',${anchors}::jsonb))
            ELSE '{}'::jsonb END,'internal'
        FROM unnest(${current ? citations : [evidence]}::uuid[]) AS anchor`;
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_changes
        (location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,actor_clerk_user_id,receipt,decided_at)
        VALUES(${locationId},${change}::uuid,${change},${change}::uuid,'revise','applied',${subject}::uuid,'owner','substo',${owner.userId},
          jsonb_build_object('input',jsonb_strip_nulls(jsonb_build_object('effectiveDate',${from}::text,'effectiveUntil',${until}::text)),
            'evidence','[{"authority":"internal"}]'::jsonb),now())`;
      await tx.$executeRaw`INSERT INTO studio.studio_knowledge_change_effects(location_id,change_id,statement_id,role,new_revision)
        VALUES(${locationId},${change}::uuid,${id}::uuid,'revised',${revision})`;
    }
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_evidence
      (location_id,statement_id,revision_no,evidence_id,source_id,payload,authority) VALUES
      (${locationId},${price}::uuid,4,${restrictedCitation}::uuid,${restrictedSource}::uuid,'{"quote":"Restricted cypress quote."}','internal'),
      (${locationId},${price}::uuid,5,gen_random_uuid(),${source}::uuid,'{"quote":"A future code anchor.","code":{}}','internal')`;
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;

    for (const [q, snippet] of [["license price", fullText], ["entry fee", bullets.join(" ")], ["orchard permit", fullText]]) {
      const matches = (await searchKnowledgeHome(locationId, q, 0))?.matches;
      assert.deepEqual(matches, [{ kind: "Statement", id: price, subject_id: subject, subject_name: "Synthetic dated facts",
        title: headline, snippet, revision: 4 }]);
    }
    for (const q of ["twelve credits", "fifteen credits", "five credits", "eleven credits", "cypress"]) {
      assert.deepEqual((await searchKnowledgeHome(locationId, q, 0))?.matches, []);
    }
    const detailPath = `/studio/knowledge/${price}`;
    const results = renderToStaticMarkup(await Home({ params: Promise.resolve({}), searchParams: Promise.resolve({ q: "entry fee" }) }));
    const query = linkedQuery(results, detailPath, "currentRevision");
    assert.deepEqual(query, { currentRevision: "4", q: "entry fee" });
    const detail = async (searchParams: Record<string, string>) =>
      renderToStaticMarkup(await Detail({ params: Promise.resolve({ insightId: price }), searchParams: Promise.resolve(searchParams) }));
    const html = await detail(query);
    assert.ok(html.includes(headline) && html.includes(fullText) && html.includes("Entry fee"));
    assert.doesNotMatch(html, /fifteen credits|twelve credits|Schedule metadata|cypress|Review history/);
    const next = linkedQuery(html, detailPath, "evidencePage");
    assert.deepEqual(next, { ...query, evidencePage: "1" });
    const second = await detail(next);
    const exactPath = `/studio/knowledge/evidence/${price}/4/${citations[50]}`;
    assert.deepEqual(linkedQuery(second, exactPath, "current"), { current: "1" });
    assert.deepEqual(linkedQuery(second, detailPath, "currentRevision"), query);
    assert.deepEqual((await getCurrentStudioKnowledgeInsight(locationId, price, 4, 0))?.evidence.map(row => row.id), citations.slice(0, 50));
    assert.deepEqual((await getCurrentStudioKnowledgeInsight(locationId, price, 4, 1))?.evidence, [{ id: citations[50], quote: fullText }]);
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, price, 4, 2).then(result => result?.hasMoreEvidence), false);
    const exact = await getSavedEvidence(locationId, price, 4, citations[50], true);
    assert.ok(exact && exact !== "erased" && !exact.historical && exact.headRevision === 4 && exact.quote === fullText);
    const old = await getSavedEvidence(locationId, price, 3, historyCitation);
    assert.ok(old && old !== "erased" && old.historical && old.quote === historicalText);
    assert.equal(await getSavedEvidence(locationId, price, 5, futureCitation, true), null);
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, expired, 1, 0), null);
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, future, 1, 0), null);
    assert.equal(await getCurrentStudioKnowledgeInsight("outside-fixture", price, 4, 0), null);

    await tx.$executeRaw`UPDATE studio.studio_knowledge_code_features SET removed=true WHERE (location_id,watch_id)=(${locationId},${watch}::uuid)`;
    assert.deepEqual((await searchKnowledgeHome(locationId, "license price", 0))?.matches, []);
    assert.match(await detail(next), /Search result unavailable/);
    assert.equal(await getSavedEvidence(locationId, price, 4, citations[50], true), null);
    await tx.$executeRaw`UPDATE studio.studio_knowledge_code_features SET removed=false WHERE (location_id,watch_id)=(${locationId},${watch}::uuid)`;

    // Source access can change after a hit opens. Filter again before computing the next page.
    await tx.$executeRaw`UPDATE studio.studio_records SET payload='{"visibility":"private"}' WHERE (location_id,id)=(${locationId},${source}::uuid)`;
    assert.deepEqual((await getCurrentStudioKnowledgeInsight(locationId, price, 4, 1))?.evidence, []);
    assert.equal(await getSavedEvidence(locationId, price, 4, citations[50], true), null);
    access = owner;
    assert.equal((await getCurrentStudioKnowledgeInsight(locationId, price, 4, 0))?.evidence[0]?.id, restrictedCitation);
    access = member;
    await tx.$executeRaw`UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"restricted"}'
      WHERE (location_id,id)=(${locationId},${subject}::uuid)`;
    assert.deepEqual((await searchKnowledgeHome(locationId, "license price", 0))?.matches, []);
    assert.match(await detail(next), /Search result unavailable/);
    assert.doesNotMatch(await detail(next), /six credits|fifteen credits|cypress/);
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, price, 4, 1), null);
    access = null;
    assert.equal(await getCurrentStudioKnowledgeInsight(locationId, price, 4, 0), null);
    access = owner;
    assert.match(await detail({ ...query, currentRevision: "5" }), /Search result unavailable/);
    assert.match(await detail({ ...query, currentRevision: "4x" }), /Search result unavailable/);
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
