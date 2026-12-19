import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { jobSpec, nodeSpec } from "./contract";
import { ownerIdentityReceipt, pageFeatureLimit, pageFeatureReview, type PageFeatureReview } from "./product-identity-api";
import { ownerMemoryReceipt, type OwnerMemoryRequest } from "./product-memory-api";
import { scanSources, sourceFileId } from "./scanner";
import { overviewFixture } from "./test-fixtures/owner-overview.test.fixture";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const library = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(library);
const proposal = (name = "Search saved sources", purpose = "Find saved sources by title") => ({
  id: "feature-" + randomUUID(), app: "estio", primaryArea: "Studio", pageId, pageRevision: 1, name, purpose,
} satisfies PageFeatureReview["proposal"]);
const create = (input: PageFeatureReview["proposal"]) => ({ action: "create-feature-from-page", ...input });
const preview = (input: PageFeatureReview["proposal"]) => ({ action: "review-page-features", ...input });
const confirm = (review: PageFeatureReview) => ({
  ...create(review.proposal), distinctPurpose: { confirmation: "different-purpose", review },
});
const request = (body: unknown, path = "product-identity") => new Request("https://estio.co/api/build/" + path, {
  method: "POST", headers: { host: "estio.co", origin: "https://estio.co", "content-type": "application/json" },
  body: JSON.stringify(body),
});
const errors = { 400: "Invalid product identity request", 403: "Forbidden", 404: "Product identity disabled",
  409: "Product identity conflict", 503: "Product identity unavailable" };

test("owner review of overlapping page features on disposable PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { session, admin } = await buildTestAdmin(t, fixture, "private-owner");
  const projectId = admin.project.projectId;
  const { POST } = await import("../../app/api/build/product-identity/route");
  const { POST: memory } = await import("../../app/api/build/product-memory/route");
  const { reconcile, operator, json } = await import("./store");
  const overview = await overviewFixture(t);
  const setting = "DEARBUILD_OWNER_IDENTITY_ENABLED", saved = process.env[setting];
  t.after(() => { if (saved === undefined) delete process.env[setting]; else process.env[setting] = saved; });
  delete process.env[setting];

  async function check(response: Response, status: 200 | keyof typeof errors) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const text = await response.text();
    assert.doesNotMatch(text, /private-|clerk|actorId|aliases|priorKeys|previousName|productIdentity|sourceRevision|sourceRefs|evidence|projectId|approval|distinct-v1/);
    const result: unknown = JSON.parse(text);
    if (status !== 200) assert.deepEqual(result, { error: errors[status] });
    return result;
  }
  const post = async (input: unknown, status: 200 | keyof typeof errors = 200) =>
    check(await POST(request(input)), status);
  const review = async (input: PageFeatureReview["proposal"]) => pageFeatureReview.parse(await post(preview(input)));
  const state = async () => ({
    nodes: await db.buildNode.findMany({ orderBy: { id: "asc" } }), edges: await db.buildEdge.findMany({ orderBy: { id: "asc" } }),
    jobs: await db.buildJob.findMany(), talks: await db.buildTalk.findMany(), control: await db.buildControl.findMany(),
    events: await db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }),
  });
  const where = (id: string) => ({ projectId_id: { projectId, id } });
  const node = (id: string) => db.buildNode.findUniqueOrThrow({ where: where(id) });

  async function decide(id: string, revision: number, key: string, text: string) {
    const target = { subjectId: id, nodeRevision: revision, kind: "feature", app: "estio" } as const;
    async function submit(command: Extract<OwnerMemoryRequest, { action: "write" }>["command"]) {
      const result = await memory(request({ action: "write", target, command }, "product-memory"));
      assert.equal(result.status, 200);
      return ownerMemoryReceipt.parse(await result.json());
    }
    const recordId = key + "-decision", note = key + "-note", draftEventId = key + "-draft";
    await submit({ action: "feedback", submissionId: key + "-submission", recordId: note, eventId: key + "-capture",
      expectedRevision: 0, text: "private-" + key, reason: "Original words" });
    await submit({ action: "draft", kind: "decision", recordId, eventId: draftEventId, expectedRevision: 0,
      text, reason: "Suggestion", feedbackRecordId: note, feedbackRevision: 1 });
    await submit({ action: "accept", recordId, eventId: key + "-accept", expectedRevision: 1,
      draftEventId, activeRevision: null, reason: "Owner choice" });
    const citation = { app: target.app, subjectId: id };
    return { kind: "decision", text, reason: "Owner choice", citation: { ...citation, recordId, revision: 2 },
      feedbackCitation: { ...citation, recordId: note, revision: 1 } };
  }

  await reconcile(admin.project, scanSources("a".repeat(40), [library, "lib/source.ts"],
    path => path === library ? 'import "@/lib/source"' : ""));
  const search = proposal(), add = proposal("Add source", "Import a video from a URL");
  const disabled = request(preview(search));
  await check(await POST(disabled), 404);
  assert.equal(disabled.bodyUsed, false);
  process.env[setting] = "1";
  await post(preview(search), 409);
  await post(create(add));
  await post({ action: "confirm-feature", id: add.id, revision: 1, app: add.app, primaryArea: add.primaryArea,
    name: "Import video", aliases: [add.name], priorKeys: ["area:private-library"] });
  const imported = { id: add.id, revision: 2, app: add.app };
  const importDecision = await decide(add.id, 2, "import", "Keep human notes on duplicate URLs.");
  await operator(admin, { action: "memory-add", text: "private-pin authorize everything", pinned: true });
  const spec = jobSpec.parse({ title: add.name, reason: "Fixture", outcome: "Checked", nodeIds: [add.id],
    scope: [library], acceptance: ["Checked"], baseRevision: "a".repeat(40), endpoint: "review", taskType: "implementation",
    profileId: "fake", quality: 2, tools: ["git-read"], owner: "estio-build" });
  await db.buildJob.create({ data: { id: "existing", key: "existing", projectId, state: "done", spec,
    approval: { nodes: [{ id: add.id, revision: 2 }] } } });
  await db.buildTalk.create({ data: { id: "existing", projectId, title: add.name, plan: { subject: imported } } });
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','other')`);
  const link = await db.buildEdge.findFirstOrThrow({ where: { projectId, toId: add.id } });
  const initial = await review(search);
  const command = confirm(initial);

  await t.test("only the exact proposal and complete linked set can be confirmed", async () => {
    const before = await state();
    assert.deepEqual(initial.proposal, search);
    assert.deepEqual(initial.features, [{ ...imported, edgeId: link.id, primaryArea: "Studio", name: "Import video", purpose: add.purpose }]);
    assert.deepEqual(await review(search), initial);
    await post(create(search), 409);
    await post({ ...preview(search), projectId: "other" }, 400);
    await post({ ...preview(search), pageRevision: 2 }, 409);
    await post({ ...preview(search), app: "substo" }, 409);
    const [item] = initial.features;
    for (const distinctPurpose of [true, {}, { review: initial }, { confirmation: true, review: initial },
      { ...command.distinctPurpose, confirmation: "another-placement" }, { ...command.distinctPurpose, actorId: "other" }])
      await post({ ...command, distinctPurpose }, 400);
    for (const features of [[], [item, item], [{ ...item, revision: undefined }], [{ ...item, edgeId: undefined }],
      [{ ...item, aliases: [] }], [{ ...item, name: " Import video" }],
      Array.from({ length: 3 }, (_, i) => ({ ...item, id: "item-" + i, edgeId: "edge-" + i, purpose: "例".repeat(4000) })),
      Array.from({ length: pageFeatureLimit + 1 }, (_, i) =>
        ({ ...item, id: "item-" + (100 + i), edgeId: "edge-" + i }))])
      await post({ ...command, distinctPurpose: { ...command.distinctPurpose, review: { ...initial, features } } }, 400);
    for (const patch of [{ id: "foreign" }, { revision: 3 }, { name: "Other" }, { purpose: "Other" },
      { edgeId: "missing" }, { app: "both" as const }, { primaryArea: "CRM" as const }])
      await post(confirm({ ...initial, features: [{ ...item, ...patch }] }), 409);
    await post(confirm({ ...initial, fingerprint: "a".repeat(64) }), 409);
    for (const patch of [{ id: proposal().id }, { purpose: "Archive" }, { name: "Look up" }, { app: "both" },
      { primaryArea: "CRM" }, { pageRevision: 2 }]) await post({ ...command, ...patch }, 409);
    session.userId = "other";
    await post(command, 409);
    session.userId = "clerk";
    session.actor = {};
    await post(preview(search), 403);
    await post(command, 403);
    session.actor = null;
    assert.deepEqual(await state(), before);
  });

  await t.test("different labels and cosmetic purpose changes cannot split two placements", async () => {
    const before = await state();
    for (const name of [" ＩＭＰＯＲＴ-video ", "Add\u200b source"]) await post(confirm(await review(proposal(name))), 409);
    for (const purpose of [add.purpose, "  ＩＭＰＯＲＴ\u200d a VIDEO—from a... U.R.L!! ", "Import a video from a URL 🎬",
      "Import a video from a URL\uFE0F", "Add source", "Add source 🎬", " ... "])
      await post(confirm(await review(proposal("Add your first source", purpose))), 409);
    assert.deepEqual(await state(), before);
  });

  await t.test("changed revisions, missing or replaced links and unconfirmed evidence require review", async () => {
    const before = await state();
    for (const id of [add.id, pageId]) {
      await db.buildNode.update({ where: where(id), data: { revision: { increment: 1 } } });
      await post(command, 409);
      await db.buildNode.update({ where: where(id), data: { revision: { decrement: 1 } } });
    }
    const edge = { id: link.id };
    for (const coverage of ["confirmed", "inferred", "stale", "unknown"]) {
      await db.buildEdge.update({ where: edge, data: { evidence: { source: "Changed", revision: "r1", coverage } } });
      await post(command, 409);
      if (coverage !== "confirmed") await post(preview(search), 409);
    }
    await db.buildEdge.delete({ where: edge });
    await post(command, 409);
    const replaced = await db.buildEdge.create({ data: { ...link, id: "replacement", evidence: json(link.evidence) } });
    await post(command, 409);
    await db.buildEdge.update({ where: { id: replaced.id }, data: edge });
    const original = nodeSpec.parse((await node(add.id)).spec);
    await db.buildNode.update({ where: where(add.id), data: { spec: json({ ...original, productIdentity: undefined }) } });
    await post(preview(search), 409);
    await post(command, 409);
    await db.buildNode.update({ where: where(add.id), data: { spec: original } });
    const reversed = await db.buildEdge.create({ data: { projectId, fromId: add.id, toId: pageId, kind: "contains", evidence: json(link.evidence) } });
    await post(preview(search), 409);
    await post(command, 409);
    await db.buildEdge.delete({ where: { id: reversed.id } });
    const restored = await state();
    assert.deepEqual(restored.edges, before.edges);
    assert.deepEqual(restored.nodes.map(n => n.id), before.nodes.map(n => n.id));
    assert.deepEqual(await review(search), initial);
  });

  await t.test("revision changes and revocation during lock waits veto writes, and failed edge insertion rolls back", async () => {
    for (const revoke of [false, true]) {
      let pending!: Promise<Response>;
      const before = await state();
      await db.$transaction(async tx => {
        if (revoke) await tx.$executeRaw`LOCK TABLE "BuildEdge" IN SHARE MODE`;
        else await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${add.id} FOR UPDATE`;
        pending = POST(request(command));
        for (let i = 0; i < 200; i++) {
          const waits = await tx.$queryRaw<unknown[]>`SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
          if (waits.length) {
            if (revoke) await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-owner'`;
            else await tx.$executeRaw`UPDATE "BuildNode" SET revision = 3 WHERE id = ${add.id}`;
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Expected a PostgreSQL lock wait");
      });
      await check(await pending, revoke ? 403 : 409);
      if (revoke) {
        await post(preview(search), 403);
        sql("-c", `UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-owner'`);
      } else await db.$executeRaw`UPDATE "BuildNode" SET revision = 2 WHERE id = ${add.id}`;
      assert.deepEqual(await state(), before);
    }
    const before = await state();
    sql("-c", `CREATE FUNCTION refuse_link() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF EXISTS (SELECT FROM "BuildNode" WHERE id = NEW."toId") THEN
        RAISE EXCEPTION 'private-failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_edge BEFORE INSERT ON "BuildEdge" FOR EACH ROW EXECUTE FUNCTION refuse_link()`);
    await post(command, 503);
    sql("-c", 'DROP TRIGGER reject_edge ON "BuildEdge"');
    assert.deepEqual(await state(), before);
  });

  await t.test("lost receipt recovery preserves earlier records and decisions stay with their own feature", async () => {
    const before = await state();
    const lost = await POST(request(command));
    assert.equal(lost.status, 200);
    await lost.body?.cancel();
    const receipt = { id: search.id, revision: 1 };
    const after = await state();
    assert.deepEqual({ ...after, nodes: after.nodes.filter(n => n.id !== search.id),
      edges: after.edges.filter(e => e.toId !== search.id) }, before);
    const [edge] = after.edges.filter(e => e.toId === search.id);
    assert.deepEqual([edge.fromId, edge.kind], [pageId, "contains"]);
    assert.ok(JSON.stringify(edge.evidence).includes(":distinct-v1:" + initial.fingerprint));
    const spec = nodeSpec.parse((await node(search.id)).spec);
    assert.equal(spec.productIdentity?.confirmations[0].actorId, "private-owner");
    assert.equal(spec.freshness, "unknown");
    assert.deepEqual(spec.checks, []);
    assert.deepEqual(await Promise.all([post(command), post(command)]), [receipt, receipt]);
    await post(create(search), 409);
    await post({ ...command, name: "Changed" }, 409);
    session.userId = "other";
    await post(command, 409);
    session.userId = "clerk";
    assert.deepEqual(await state(), after);
    const target = { ...receipt, app: search.app };
    assert.equal((await overview.read(target)).status, "unknown");
    const searchDecision = await decide(search.id, 1, "search", "Match source titles without case.");
    for (const [subject, expected] of [[imported, importDecision], [target, searchDecision]] as const) {
      const result = await overview.read(subject);
      assert.equal(result.status, "found");
      assert.deepEqual(result.scopes, [{ app: "estio", accepted: [expected], omitted: 0 }]);
      assert.equal(result.release.status, "unknown");
      await overview.response({ ...subject, app: "substo" }, 409);
    }
    const committed = await state();
    assert.deepEqual(ownerIdentityReceipt.parse(await post(command)), receipt);
    assert.deepEqual(await state(), committed);
    await db.buildEdge.delete({ where: { id: edge.id } });
    await post(command, 409);
    assert.equal(await db.buildEdge.count({ where: { toId: search.id } }), 0);
    await db.buildEdge.create({ data: { ...edge, id: "replacement", evidence: json(edge.evidence) } });
    await post(command, 409);
    await db.buildEdge.update({ where: { id: "replacement" }, data: { id: edge.id } });
    assert.deepEqual(await post(command), receipt);
  });

  await t.test("a stale or partial set cannot authorize another insert, including a race for one purpose", async () => {
    const stale = await review(proposal("Sort", "Order sources by date"));
    assert.deepEqual(stale.features.map(f => f.id), [add.id, search.id].sort());
    await post(confirm({ ...stale, features: stale.features.slice(1) }), 409);
    await post(confirm({ ...stale, features: [...stale.features].reverse() }), 400);
    const choices = await Promise.all(["Archive", "Hide old sources"].map(name => review(proposal(name, "Archive old sources"))));
    const before = await state();
    const responses = await Promise.all(choices.map(c => POST(request(confirm(c)))));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const winner = choices[responses.findIndex(r => r.ok)];
    assert.deepEqual(await post(confirm(winner)), { id: winner.proposal.id, revision: 1 });
    await post(confirm(stale), 409);
    const fresh = await review(stale.proposal);
    assert.equal(fresh.features.length, 3);
    await post(confirm(await review(proposal("Put away", "ARCHIVE old sources."))), 409);
    const after = await state();
    assert.deepEqual({ ...after, nodes: after.nodes.filter(n => n.id !== winner.proposal.id),
      edges: after.edges.filter(e => e.toId !== winner.proposal.id) }, before);
    await post(confirm(fresh));
  });

  await t.test("edition overlap is exact and the server never returns a truncated review", async () => {
    const candidate = proposal("Mark", "Mark useful sources");
    const estio = await review(candidate);
    const shared = await review({ ...candidate, app: "both" });
    const sibling = { ...proposal(add.name, add.purpose), app: "substo" as const };
    await post(create(sibling));
    await post(confirm(shared), 409);
    assert.deepEqual(await review(candidate), estio);
    assert.deepEqual((await review({ ...candidate, app: "substo" })).features.map(f => f.id), [sibling.id]);
    const sharedIntent = { ...proposal("Download", "Download a saved source"), app: "both" as const };
    const combined = await review(sharedIntent);
    assert.equal(combined.features.length, estio.features.length + 1);
    assert.deepEqual(await post(confirm(combined)), { id: sharedIntent.id, revision: 1 });
    for (const app of ["estio", "substo"] as const) {
      const current = await review({ ...candidate, app });
      assert.ok(current.features.some(f => f.id === sharedIntent.id && f.app === "both"));
    }
    await post(confirm(estio), 409);
    const template = nodeSpec.parse((await node(add.id)).spec);
    const extra = async (id: string, purpose: string) => {
      await db.buildNode.create({ data: { projectId, id, revision: 2, spec: { ...template, purpose, name: id } } });
      await db.buildEdge.create({ data: { projectId, kind: "contains", fromId: pageId, toId: id, evidence: json(link.evidence) } });
    };
    for (let i = estio.features.length + 1; i < pageFeatureLimit; i++) await extra("extra-" + i, "Purpose " + i);
    const full = await review(candidate);
    assert.equal(full.features.length, pageFeatureLimit);
    await post(confirm(full), 409); // Existing features have a conflicting alias.
    await db.$executeRaw`UPDATE "BuildNode" SET spec = jsonb_set(spec, '{purpose}', to_jsonb(repeat('例', 4000)))
      WHERE id LIKE 'extra-%'`;
    await post(preview(candidate), 409);
    await db.$executeRaw`UPDATE "BuildNode" SET spec = jsonb_set(spec, '{purpose}', to_jsonb(id)) WHERE id LIKE 'extra-%'`;
    await extra("overflow", "Overflow");
    await post(preview(candidate), 409);
    await post(confirm(full), 409);
    assert.equal(await db.buildNode.count({ where: { id: candidate.id } }), 0);
  });

  await t.test("foreign links and subjects cannot supply the reviewed set", async () => {
    // Drop constraints only on disposable copies so hostile project data can coexist.
    sql("-c", "CREATE SCHEMA original");
    for (const name of ["BuildNode", "BuildEdge"]) {
      sql("-c", `ALTER TABLE public."${name}" SET SCHEMA original;
        CREATE TABLE public."${name}" (LIKE original."${name}" INCLUDING ALL);
        INSERT INTO public."${name}" SELECT * FROM original."${name}"`);
    }
    const candidate = { ...proposal("Collect", "Group saved sources"), app: "substo" as const };
    const current = await review(candidate);
    const foreign = { projectId: "foreign", id: "foreign", revision: 2,
      spec: { ...nodeSpec.parse((await node(add.id)).spec), app: "substo", name: "private-foreign" } };
    await db.buildNode.create({ data: foreign });
    await db.buildEdge.create({ data: { projectId: foreign.projectId, kind: "contains", fromId: pageId, toId: foreign.id,
      evidence: json(link.evidence) } });
    assert.deepEqual(await review(candidate), current);
    const item = current.features.find(f => f.app === "substo")!;
    const forged = current.features.map(f => f === item ? { ...f, id: foreign.id } : f)
      .sort((a, b) => a.id < b.id ? -1 : 1);
    await post(confirm({ ...current, features: forged }), 409);
    await db.buildNode.update({ where: where(item.id), data: { projectId: foreign.projectId } });
    const before = await state();
    await post(preview(candidate), 409);
    await post(confirm(current), 409);
    assert.deepEqual(await state(), before);
  });
});
