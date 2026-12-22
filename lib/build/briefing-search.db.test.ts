import assert from "node:assert/strict";
import { fillFeedback } from "./test-fixtures/long-owner-history.test.fixture";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { checkPreview } from "./test-fixtures/briefing-preview.test.fixture";
import type { BriefingSearchQuery } from "./briefing-search";
import { libraryBriefingCases, libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const post = () => new Request("https://estio.co/api/build", {
  method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
});
const id = "synthetic-import-video";
const selected = { id, revision: 3, app: "estio" } as const;
const request = { app: "estio", question: libraryBriefingCases.estio.text } as const;
const question = "What should happen if I add the same video URL twice?";
const denied = { status: "denied" };
const review = { status: "review", reason: "identity" };
const weak = { status: "review", reason: "weak" };
const ambiguous = { status: "review", reason: "ambiguous" };
const unknown = { status: "unknown", reason: "no-match" };
const failed = { status: "unavailable", reason: "read-failed" };
const feature = { kind: "feature", app: "both", product: "studio", purpose: "Unapproved telescope",
  intent: "Unapproved telescope", journey: "Paste URL", observed: "Ready", sourceRefs: [], sourceRevision: "r1",
  freshness: "unknown", checks: [], coverage: "inferred" };

test("advisory question search on private PostgreSQL", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-admin");
  const projectId = admin.project.projectId;
  const previous = process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.DEARBUILD_OWNER_MEMORY_ENABLED;
    else process.env.DEARBUILD_OWNER_MEMORY_ENABLED = previous;
  });
  const { searchBriefing: search } = await import("./briefing-search");
  const { readSubjectBriefing: direct } = await import("./subject-briefing");
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const { writeOwnerMemory: write } = await import("./product-memory-store");
  type Input = Parameters<typeof write>[1];
  type Target = Input["target"];
  const ask = (question: string, app: BriefingSearchQuery["app"] = "estio") => search({ app, question });
  const state = () => Promise.all([
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildControl.findMany(), db.buildJob.findMany(), db.buildTalk.findMany(), db.buildEdge.findMany({ orderBy: { id: "asc" } }),
  ]);
  async function add(subjectId: string, name: string, aliases: string[] = [], app: Target["app"] = "estio"): Promise<Target> {
    await db.buildNode.create({ data: { projectId, id: subjectId, spec: { ...feature, name } } });
    await confirm(post(), { action: "confirm-feature", id: subjectId, name, revision: 1, app,
      primaryArea: "Studio", aliases, priorKeys: [] });
    return { subjectId, kind: "feature", nodeRevision: 2, app };
  }
  const submit = (target: Target, command: Input["command"]) => write(post(), { target, command });
  async function decision(target: Target, key: string, text: string, feedback = "Original private observation",
    action: "accept" | "dismiss" = "accept") {
    const recordId = key + "-duplicate";
    await submit(target, { action: "feedback", recordId: key + "-feedback", submissionId: key + "-secret-token",
      eventId: key + "-capture", expectedRevision: 0, text: feedback, reason: "Original feedback" });
    await submit(target, { action: "draft", kind: "decision", recordId, text, eventId: key + "-draft",
      reason: "Private drafting rationale", feedbackRecordId: key + "-feedback", feedbackRevision: 1, expectedRevision: 0 });
    await submit(target, { action, recordId, draftEventId: key + "-draft", expectedRevision: 1, activeRevision: null,
      eventId: key + "-review", reason: "Owner review for " + key });
  }

  await t.test("authorize before parsing and reject scope, access and query overrides", async () => {
    const original = { ...session };
    let touched = false;
    const trap = new Proxy(request, { get() { touched = true; throw new Error("input accessed"); } });
    for (const invalid of [{ actor: {} }, { host: "substo.com" }, { host: "tenant.example" }, { userId: "" }]) {
      Object.assign(session, invalid);
      assert.deepEqual(await search(trap), denied);
      Object.assign(session, original);
    }
    assert.equal(touched, false);
    for (const extra of [{ projectId }, { actor: admin }, { access: true }, { sql: "SELECT 1" }, { history: [] },
      { tokens: ["video"] }, { app: "both" }, { question: "\0" }, { question: " " }, { question: "x".repeat(513) },
      { id }, { selection: { ...selected, projectId } }, { selection: null }]) {
      assert.deepEqual(await search({ ...request, ...extra } as BriefingSearchQuery), review);
    }
    assert.deepEqual(await search(request), unknown);
    assert.equal(await db.buildControl.count(), 0);
  });

  const base = await add(id, "Add source", [], "both");
  const estio = { ...base, app: "estio" } as const;
  await decision(estio, "estio", libraryRules.previous, libraryFeedback.text);
  const edit = { action: "edit", recordId: "estio-duplicate", eventId: "estio-edit", expectedRevision: 2,
    feedbackRecordId: "estio-feedback", feedbackRevision: 1, reason: "Draft reason", text: libraryRules.current } as const;
  await submit(estio, edit);
  const reason = "Accept reuse with human notes intact.";
  await submit(estio, { action: "supersede", recordId: edit.recordId, eventId: "estio-supersede",
    expectedRevision: 3, activeRevision: 2, draftEventId: edit.eventId, reason });
  await submit(estio, { ...edit, eventId: "estio-alternative", expectedRevision: 4, text: libraryRules.proposed });
  await decision({ ...base, app: "substo" }, "substo", libraryRules.substo);
  await confirm(post(), { action: "confirm-feature", id, revision: 2, name: "Import video",
    primaryArea: "Studio", app: "both", aliases: ["Add source"], priorKeys: ["area:add-source"] });
  const competing = await add("editor", "Trim video", ["Cut footage", "Ebb tide"]);
  await decision(competing, "trim", "Retain the timeline markers.");
  await submit(competing, { action: "draft", kind: "goal", recordId: "chapters", eventId: "chapters-draft",
    expectedRevision: 0, text: "Preserve chapter timestamps.", reason: "Private drafting rationale",
    feedbackRecordId: "trim-feedback", feedbackRevision: 1 });
  await submit(competing, { action: "accept", recordId: "chapters", eventId: "chapters-review",
    expectedRevision: 1, activeRevision: null, draftEventId: "chapters-draft", reason: "Keep chapters aligned." });
  const adjacent = await add("synthetic-library-collections", "Curated baskets");
  await decision(adjacent, "collections", libraryRules.adjacent);
  await decision(adjacent, "discard", "Rebuild stellar index", "Declined", "dismiss");
  await confirm(post(), { action: "confirm-feature", id: adjacent.subjectId, revision: 2, name: "Saved folders",
    primaryArea: "Studio", app: "estio", aliases: [], priorKeys: [] });
  const processId = newProcessId();
  await confirm(post(), { action: "assign-process", id: processId, revision: 0, name: "Refresh captions",
    purpose: "Extract subtitle timings", primaryArea: "Studio", app: "estio", aliases: [], priorKeys: [] });
  await decision({ kind: "process", subjectId: processId, app: "estio", nodeRevision: 1 }, "refresh", "Keep subtitle timing.");
  const blank = await add("blank", "Blank slate");
  await db.buildNode.create({ data: { projectId, id: "unconfirmed", spec: { ...feature, name: "Add video" } } });
  await db.buildTalk.create({ data: { projectId, title: "Archived private transcript", state: "archived" } });

  const before = await state();
  const original = await search(request);
  await t.test("a new question finds each edition's exact current decision and original feedback after rename", async () => {
    for (const app of ["estio", "substo"] as const) {
      const expected = libraryBriefingCases[app];
      const result = await ask(expected.text, app);
      assert.equal(result.status, "advisory");
      assert.deepEqual(await ask(question, app), result);
      assert.equal((await checkPreview({ app, question })).match, "advisory");
      const citation = { ...expected.current[0], projectId };
      assert.deepEqual(result, { status: "advisory", subject: { ...selected, app, name: "Import video",
        kind: "feature", scope: "both", primaryArea: "Studio" },
        scopes: [{ app, accepted: [{
          kind: "decision", text: app === "estio" ? libraryRules.current : libraryRules.substo,
          reason: app === "estio" ? reason : "Owner review for substo", citation,
          feedback: { text: app === "estio" ? libraryFeedback.text : "Original private observation",
            citation: { projectId, app, subjectId: id, recordId: app + "-feedback", revision: 1 } },
        }], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }] });
      const json = JSON.stringify(result);
      for (const text of [libraryRules.previous, libraryRules.proposed, libraryRules.otherProject, libraryRules.adjacent,
        app === "estio" ? libraryRules.substo : libraryRules.current]) assert.ok(!json.includes(text));
      assert.doesNotMatch(json, /private-admin|secret-token|eventId|sourceId|actorId|confirmation|owner-v1|clerk|Draft reason/i);
      for (const forbidden of expected.forbidden) {
        const excluded = forbidden.projectId === expected.current[0].projectId ? { ...forbidden, projectId } : forbidden;
        assert.ok(!result.scopes.flatMap(s => s.accepted).some(u =>
          Object.entries(excluded).every(([key, value]) => u.citation[key as keyof typeof citation] === value)));
      }
    }
  });

  await t.test("normalize labels and accepted text, exclude unapproved evidence and require distinctive terms", async () => {
    for (const text of ["VIDEO, add!", "Adding videos", "Import-video", "Add sources", "preserve HUMAN notes", "duplicate URLs"])
      assert.deepEqual(await ask(text), original, text);
    for (const [text, match] of [["Ebbing tides", "editor"], ["Trim videos", "editor"], ["timelines markers", "editor"],
      ["refresh caption", processId], ["Saved folder", adjacent.subjectId]]) {
      const result = await ask(text);
      assert.equal(result.status, "advisory");
      assert.equal(result.subject.id, match);
    }
    for (const text of ["ask", "replace clear", "stellar index", "Curated baskets", "typed twice", "unapproved telescope",
      "archived transcript", "separate", "improve it please", "x' | !z; SELECT 1 --", "unrelated billing"]) {
      assert.deepEqual(await ask(text), unknown, text);
    }
    assert.deepEqual(await ask("videos"), ambiguous);
    assert.deepEqual(await ask("add add add"), weak);
    assert.deepEqual(await ask("source"), weak);
    assert.deepEqual(await ask("Blank slate"), { status: "unknown", reason: "no-accepted-memory",
      subject: { id: "blank", name: "Blank slate", kind: "feature", app: "estio", scope: "estio", revision: 2 },
      scopes: [{ app: "estio", accepted: [], omitted: 0 }] });
    assert.deepEqual(await ask("refresh captions", "substo"), unknown);
    assert.deepEqual(await search(request), original);
    assert.deepEqual(await state(), before);
  });

  await t.test("ignore question framing only, keeping the action, object and frequency in the score", async () => {
    for (const text of ["What happens when I add the same video URL twice?",
      "  WHAT would happen IF\nwe added the same VIDEO URL twice?!  "])
      assert.deepEqual(await ask(text), original, text);
    for (const [text, match] of [
      ["What should happen when I trim a video twice?", "editor"],
      ["What happens if I lose chapter timestamps?", "editor"],
      ["What will happen if I refresh captions twice?", processId],
      ["What happens when I save folders twice?", adjacent.subjectId],
    ]) {
      const result = await ask(text);
      assert.equal(result.status, "advisory", text);
      assert.equal(result.subject.id, match);
    }
    for (const text of ["What happens if I add a URL twice for billing?", "What happens if I delete the same video URL twice?",
      "What should happen if I change the same video URL twice?",
      "What happens when I trim the audio?", "What happens if I lose timeline timestamps?",
      "What happens if I ask about URLs?", "When should video imports happen twice?"])
      assert.deepEqual(await ask(text), weak, text);
    for (const text of ["typed twice", "replace and clear", "stellar index", "private observation", "drafting rationale",
      "archived transcript", "unapproved telescope", "billing fails"])
      assert.deepEqual(await ask("What happens if " + text + "?"), unknown, text);
    assert.deepEqual(await ask("What happens if I trim and import video?"), ambiguous);
    assert.deepEqual(await ask("What happens if I refresh captions twice?", "substo"), unknown);
    assert.deepEqual(await state(), before);
  });

  await t.test("a selection wins, including failure, and direct selectors keep their original result", async () => {
    const selection = { id: "editor", app: "estio", revision: 2 } as const;
    assert.deepEqual(await search({ ...request, question, selection }), await direct(selection));
    for (const change of [{ revision: 1 }, { id: "missing" }, { app: "substo" } as const])
      assert.deepEqual(await search({ ...request, question, selection: { ...selection, ...change } }), review);
    assert.deepEqual(await direct({ app: "estio", alias: "Add source" }), await direct(selected));
    assert.deepEqual(await direct({ ...selected, revision: 2, alias: "Add source" }), review);
    assert.deepEqual(await state(), before);
  });

  const proof = { source: "Private inspection", revision: "r1", coverage: "confirmed" };
  async function link(node: string, name: string, spec = {}, evidence = proof, reversed = false, kind = "contains") {
    await db.buildNode.create({ data: { projectId, id: node, spec: {
      ...feature, name, kind: "page", naming: "owner", coverage: "confirmed", freshness: "verified",
      evidenceRevision: "r1", checks: ["Private check"], ...spec,
    } } });
    await db.buildEdge.create({ data: { projectId, fromId: reversed ? id : node, toId: reversed ? node : id, kind, evidence } });
  }
  await link("library-page", "Library");
  await link("opposite-page", "Opposite", { app: "substo" });
  await link("stale", "Stale", { freshness: "stale" });
  await link("inferred", "Inferred", {}, { ...proof, coverage: "inferred" });
  await link("outdated", "Outdated", {}, { ...proof, revision: "r0" });
  await link("reverse", "Reverse", {}, proof, true);
  await link("wrong-kind", "Wrong", {}, proof, true, "uses");
  await link("file-unknown", "Unscoped", { kind: "resource" }, proof, true, "reads");
  await link("file-retired", "Retired", { app: "estio", observed: "Removed from tracked inventory" });
  await link("generated", "Generated", { naming: "derived" });
  await link("governing-rule", "Attribution", { kind: "rule", app: "estio" }, proof, true, "governed-by");
  await t.test("only current verified direct links corroborate a label hit", async () => {
    const saved = await state();
    for (const word of ["Library", "Attribution"]) assert.deepEqual(await ask(word + " video"), original);
    for (const word of ["Opposite", "Stale", "Inferred", "Outdated", "Reverse", "Wrong", "Unscoped", "Retired", "Generated"])
      assert.deepEqual(await ask(word + " video"), ambiguous, word);
    assert.equal((await checkPreview({ ...request, question: "Stale video" })).reason, "ambiguous");
    assert.equal((await checkPreview({ ...request, question: "Library video" })).match, "advisory");
    assert.deepEqual(await ask("Attribution"), unknown);
    assert.deepEqual(await ask("Attribution video", "substo"), weak);
    assert.deepEqual(await state(), saved);
  });

  async function duringWait(change: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    let pending!: ReturnType<typeof search>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${id} FOR UPDATE`;
      pending = search(request);
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) { await change(tx); return; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Expected a PostgreSQL lock wait");
    });
    return pending;
  }
  await t.test("recheck the original account after a lock wait, even when the sign-in ID transfers", async () => {
    const saved = await state();
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-admin'`), denied);
    assert.deepEqual(await search(request), denied);
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-admin'`;
    assert.deepEqual(await duringWait(async tx => {
      await tx.$executeRaw`UPDATE "User" SET "clerkId" = 'retired' WHERE id = 'private-admin'`;
      await tx.$executeRaw`INSERT INTO "User" VALUES ('new-admin','estio','PLATFORM_ADMIN','clerk')`;
    }), denied);
    assert.deepEqual(await search(request), original);
    sql("-c", `DELETE FROM "User" WHERE id='new-admin'; UPDATE "User" SET "clerkId"='clerk'`);
    assert.deepEqual(await state(), saved);
  });

  const shared = { ...base, nodeRevision: 3 };
  await decision(shared, "shared", "Quarantine repeated addresses.");
  const overlap = await search(request);
  await t.test("shared overlap retains both citations and never pools evidence across histories", async () => {
    assert.equal(overlap.status, "review");
    assert.equal(overlap.reason, "shared-overlap");
    assert.deepEqual(overlap, await direct(selected));
    assert.deepEqual(overlap.scopes.map(s => s.accepted[0].citation.app), ["estio", "both"]);
    assert.deepEqual(await ask("quarantine notes"), weak);
    assert.deepEqual(await ask("quarantine addresses"), overlap);
  });

  await t.test("a newer competing name cannot win a tie or override an explicit selection", async () => {
    const change = { action: "confirm-feature", id: competing.subjectId, primaryArea: "Studio",
      app: "estio" } as const;
    await confirm(post(), { ...change, name: "Add video", revision: 2, aliases: [], priorKeys: [] });
    const saved = await state();
    assert.deepEqual(await search(request), ambiguous);
    assert.deepEqual(await search({ ...request, selection: selected }), overlap);
    assert.deepEqual(await state(), saved);
    await confirm(post(), { ...change, name: "Trim video", revision: 3, aliases: [], priorKeys: [] });
    assert.deepEqual(await search(request), overlap);
  });

  await t.test("a match in an omitted unit requires review and keeps the original disclosure budget", async () => {
    for (let i = 0; i < 9; i++) await decision(blank, "budget-" + i, i === 8 ? "Rotate archives" : "Keep folders");
    const result = await ask("Rotate archives");
    assert.equal(result.status, "review");
    assert.equal(result.reason, "omissions");
    assert.equal(result.scopes[0].accepted.length, 8);
    assert.equal(result.scopes[0].omitted, 1);
    assert.doesNotMatch(JSON.stringify(result), /Rotate archives|budget-8/);
    assert.deepEqual(result, await direct({ id: blank.subjectId, app: "estio", revision: blank.nodeRevision }));
  });

  const extra = ["archive-one","archive-two","archive-three","archive-four"];
  for (const key of extra) await add(key,key);
  // Exercise invalid states on private copies, preserving the migrated schema.
  sql("-c", `ALTER TABLE "BuildNode" RENAME TO fixture_nodes;
    CREATE TABLE "BuildNode" AS TABLE fixture_nodes;
    ALTER TABLE "BuildEdge" RENAME TO fixture_edges;
    CREATE TABLE "BuildEdge" AS TABLE fixture_edges;
    ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_events;
    CREATE TABLE "BuildMemoryEvent" AS TABLE fixture_events`);
  const reset = (fault = "") => sql("-c", `TRUNCATE "BuildNode", "BuildEdge", "BuildMemoryEvent";
    INSERT INTO "BuildNode" TABLE fixture_nodes;
    INSERT INTO "BuildEdge" TABLE fixture_edges;
    INSERT INTO "BuildMemoryEvent" TABLE fixture_events; ${fault}`);
  await t.test("long histories still return the current decision and its exact original across both lookup paths", async () => {
    reset(`DELETE FROM "BuildMemoryEvent" WHERE app = 'both'`);
    const substo = await ask(question,"substo");
    const exact = await direct(selected);
    const fill = (subjectId:string, count:number)=>fillFeedback(db, projectId, subjectId, "estio", count);
    await fill(id,256);
    assert.deepEqual(await direct(selected),exact);
    await fill(id,257);
    assert.deepEqual(await direct(selected),exact);
    assert.deepEqual(await search(request),original);
    for (const key of ["editor",adjacent.subjectId,processId,blank.subjectId]) await fill(key,260);
    await fill(id,509);
    await decision({...estio,nodeRevision:3},"tail","Preserve orbital subtitles.","Exact final feedback");
    const before = await state();
    const start = performance.now();
    const result = await ask("orbital subtitles");
    t.diagnostic("Search of "+before[0].length+" fixture events took "+Math.round(performance.now()-start)+" ms");
    assert.equal(result.status,"advisory");
    assert.equal(result.subject.id,id);
    const latest = result.scopes[0].accepted.find(r=>r.citation.recordId==="tail-duplicate");
    assert.equal(latest?.feedback.text,"Exact final feedback");
    assert.equal(latest?.feedback.citation.recordId,"tail-feedback");
    assert.equal(latest?.citation.revision,2);
    const final = await direct(selected);
    assert.equal(final.status,"found");
    assert.deepEqual(result.scopes,final.scopes);
    assert.deepEqual(await ask("lunar telescope"),unknown);
    assert.deepEqual(await ask(question,"substo"),substo);
    assert.deepEqual(await state(),before);
    await db.$executeRaw`UPDATE "BuildMemoryEvent" SET text='corrupted' WHERE "eventId"='tail-capture'`;
    assert.deepEqual(await search(request),failed);
    assert.deepEqual(await direct(selected),failed);
    await db.$executeRaw`UPDATE "BuildMemoryEvent" SET text='Exact final feedback' WHERE "eventId"='tail-capture'`;
    for (const key of ["editor",adjacent.subjectId,processId,blank.subjectId,...extra.slice(0,3)]) await fill(key,512);
    assert.equal(await db.buildMemoryEvent.count({where:{projectId,app:"estio"}}),4096);
    const largeStart = performance.now();
    assert.deepEqual(await ask("orbital subtitles"),result);
    t.diagnostic("Search of 4096 applicable events took "+Math.round(performance.now()-largeStart)+" ms");
    await fill(extra[3],1);
    assert.deepEqual(await ask("orbital subtitles"),{status:"unavailable",reason:"history-limit"});
    assert.deepEqual(await direct(selected),final);
    await fill(id,513);
    assert.deepEqual(await direct(selected),{status:"unavailable",reason:"history-limit"});
    assert.deepEqual(await search(request),{status:"unavailable",reason:"history-limit"});
    reset();
  });
  await t.test("a changed winner requires review and an appended journal waits for the next snapshot", async () => {
    reset();
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1 WHERE id = ${id}`), review);
    assert.deepEqual(await duringWait(async tx => {
      await tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1 WHERE id = ${id}`;
      await tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-admin'`;
    }), denied);
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-admin'`;
    reset(`DELETE FROM "BuildMemoryEvent" WHERE app = 'both'`);
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`INSERT INTO "BuildMemoryEvent" SELECT * FROM fixture_events WHERE app = 'both'`), original);
    assert.deepEqual(await search(request), overlap);
  });

  await t.test("foreign and sibling collisions cannot displace or corrupt authorized results", async () => {
    reset(`UPDATE "BuildNode" SET "projectId" = 'foreign', spec = jsonb_set(spec, '{name}', '"Add video"');
      INSERT INTO "BuildNode" TABLE fixture_nodes;
      UPDATE "BuildEdge" SET "projectId" = 'foreign', evidence = '{}';
      INSERT INTO "BuildEdge" TABLE fixture_edges;
      UPDATE "BuildMemoryEvent" SET "projectId" = 'foreign', text = 'Reject duplicate URLs.';
      INSERT INTO "BuildMemoryEvent" TABLE fixture_events;
      UPDATE "BuildMemoryEvent" SET text = 'corrupt' WHERE app = 'substo';
      INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id = 'editor';
      UPDATE "BuildNode" SET spec = spec || '{"app":"substo","name":"Add video"}' WHERE id = 'editor'`);
    assert.deepEqual(await search(request), overlap);
    assert.deepEqual(await ask(question), overlap);
    assert.deepEqual(await ask("Reject"), unknown);
    assert.deepEqual(await ask("Library video"), overlap);
    reset(`UPDATE "BuildMemoryEvent" SET text = 'corrupt' WHERE app = 'substo'`);
    assert.deepEqual(await search(request), overlap);
    assert.deepEqual(await ask(request.question, "substo"), failed);
  });

  await t.test("fail closed on invalid evidence, unavailable sources or overflow without partial ranking", async () => {
    reset(`INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id = 'editor'`);
    assert.deepEqual(await search(request), review);
    for (const fault of [
      `UPDATE "BuildMemoryEvent" SET text = 'Add video' WHERE "eventId" = 'trim-draft'`,
      `UPDATE "BuildMemoryEvent" SET "sourceId" = 'broken' WHERE app = 'both'`,
      `DELETE FROM "BuildMemoryEvent" WHERE "eventId" = 'estio-edit'`,
      `UPDATE "BuildNode" SET revision = 2 WHERE id = 'synthetic-import-video'`,
    ]) {
      reset(fault);
      assert.deepEqual(await search(request), failed);
    }
    reset(`INSERT INTO "BuildMemoryEvent" SELECT e.* FROM fixture_events e, generate_series(1,512)
      WHERE e."eventId" = 'estio-capture'`);
    assert.deepEqual(await search(request), { status: "unavailable", reason: "history-limit" });
    await checkPreview(request);
    // Duplicate positions below the budget are corrupt, even across batches.
    reset(`INSERT INTO "BuildMemoryEvent" SELECT e.* FROM fixture_events e, generate_series(1,205)
      WHERE e."eventId" IN ('estio-capture', 'shared-capture', 'trim-capture', 'collections-capture', 'refresh-capture')`);
    assert.deepEqual(await search(request), failed);
    reset(`INSERT INTO "BuildNode" SELECT n.* FROM fixture_nodes n, generate_series(1,128) WHERE id = 'editor'`);
    assert.deepEqual(await search(request), { status: "unavailable", reason: "identity-limit" });
    await checkPreview(request);
    assert.deepEqual(await search({ ...request, selection: selected }), overlap);
    reset(`INSERT INTO "BuildEdge" SELECT e.* FROM fixture_edges e, generate_series(1,256) WHERE e."fromId" = 'library-page'`);
    assert.deepEqual(await search(request), { status: "unavailable", reason: "link-limit" });
    await checkPreview(request);
    reset();
    const confirmations = Array.from({ length: 32 }, (_, i) => ({
      revision: i + 2, actorId: "owner", at: "2026-12-19T13:00:00.000Z", priorKeys: [],
      aliases: Array.from({ length: 12 }, (_, j) => "x".repeat(150) + i + " " + j),
    }));
    await db.$executeRaw`INSERT INTO "BuildNode" ("projectId", id, spec, revision)
      SELECT "projectId", 'alias-heavy-' || n, jsonb_set(spec, '{productIdentity,confirmations}',
        ${JSON.stringify(confirmations)}::jsonb), 33 FROM fixture_nodes, generate_series(1,32) n WHERE id = 'editor'`;
    assert.deepEqual(await search(request), { status: "unavailable", reason: "search-limit" });
    await checkPreview(request);
    reset();
    for (const table of ["BuildMemoryEvent", "BuildEdge", "BuildNode"]) {
      sql("-c", `ALTER TABLE "${table}" RENAME TO missing_table`);
      assert.deepEqual(await search(request), failed);
      sql("-c", `ALTER TABLE missing_table RENAME TO "${table}"`);
    }
  });
});
