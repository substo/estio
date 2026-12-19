import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { SubjectBriefingQuery } from "./subject-briefing";
import { libraryBriefingCases, libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";
import { overviewFixture } from "./test-fixtures/owner-overview.test.fixture";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const post = () => new Request("https://estio.co/api/build", {
  method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
});
const id = "synthetic-import-video";
const estio = { id, revision: 3, app: "estio" } as const;
const substo = { ...estio, app: "substo" } as const;
const alias = { app: estio.app, alias: libraryBriefingCases.estio.identity.name };
const priorKey = "area:add-source";
const feature = { kind: "feature", name: "Add source", app: "both", product: "studio", purpose: "Add video",
  intent: "Keep notes", journey: "Paste URL", observed: "Ready", sourceRefs: [], sourceRevision: "r1",
  freshness: "unknown", checks: [], coverage: "inferred" };
const review = { status: "review", reason: "identity" };
const unknown = { status: "unknown", reason: "no-match" };
const failed = { status: "unavailable", reason: "read-failed" };
const denied = { status: "denied" };

test("server-only subject briefing on a private PostgreSQL socket", { skip: !bin }, async t => {
  const fixture = await buildTestDatabase(t, bin!);
  const { db, sql } = fixture;
  const { admin, session } = await buildTestAdmin(t, fixture, "private-admin");
  const projectId = admin.project.projectId;
  const { readSubjectBriefing: read } = await import("./subject-briefing");
  const { read: overview, response: overviewResponse } = await overviewFixture(t);
  const { confirmProductIdentity: confirm, newProcessId } = await import("./product-identity-store");
  const { writeOwnerMemory: write, readOwnerMemory } = await import("./product-memory-store");
  type Input = Parameters<typeof write>[1];
  type Target = Input["target"];
  const target: Target = { subjectId: id, app: "estio", kind: "feature", nodeRevision: 2 };
  const submit = (command: Input["command"], scope = target) => write(post(), { target: scope, command });
  const capture = (key: string, scope = target, text: string = libraryFeedback.text) => submit({
    action: "feedback", recordId: key + "-feedback", submissionId: key + "-secret-token", eventId: key + "-capture",
    expectedRevision: 0, text, reason: "Original feedback",
  }, scope);
  async function propose(key: string, recordId: string, text: string, scope = target,
    kind: "decision" | "goal" = "decision", action: "accept" | "dismiss" = "accept") {
    const draftEventId = recordId + "-draft";
    await submit({ action: "draft", kind, recordId, text, eventId: draftEventId, reason: "Draft rationale",
      feedbackRecordId: key + "-feedback", feedbackRevision: 1, expectedRevision: 0 }, scope);
    await submit({ action, recordId, draftEventId, expectedRevision: 1, activeRevision: null,
      eventId: recordId + "-review", reason: "Owner review for " + recordId }, scope);
  }
  async function addFeature(subjectId: string, app: Target["app"], name: string, aliases: string[]) {
    await db.buildNode.create({ data: { projectId, id: subjectId, spec: { ...feature, name } } });
    await confirm(post(), { action: "confirm-feature", id: subjectId, name, revision: 1, app,
      primaryArea: "Studio", aliases, priorKeys: [] });
  }
  const state = () => Promise.all([
    db.buildMemoryEvent.findMany({ orderBy: { eventId: "asc" } }), db.buildNode.findMany({ orderBy: { id: "asc" } }),
    db.buildControl.findMany(), db.buildJob.findMany(), db.buildTalk.findMany(), db.buildEdge.findMany(),
  ]);
  await t.test("the gate precedes parsing, scope and lookup", async () => {
    const original = { ...session };
    let accessed = false;
    const trap = new Proxy(estio, { get() { accessed = true; throw new Error("input accessed"); } });
    for (const invalid of [{ actor: {} }, { host: "substo.com" }, { host: "tenant.example" }, { userId: "" }]) {
      Object.assign(session, invalid);
      assert.deepEqual(await read(trap), denied);
      Object.assign(session, original);
    }
    assert.equal(accessed, false);
    assert.deepEqual(await read(alias), unknown);
    assert.deepEqual(await db.buildControl.count(), 0);
  });

  await addFeature(id, "both", feature.name, []);
  const process = newProcessId();
  await confirm(post(), { action: "assign-process", id: process, revision: 0, name: "Import", purpose: "Import video",
    primaryArea: "Studio", app: "estio", aliases: ["Ingest"], priorKeys: ["process:ingest"] });
  const operation: Target = { kind: "process", subjectId: process, app: "estio", nodeRevision: 1 };
  const selected = { id: process, revision: 1, app: "estio" } as const;

  await t.test("unapproved labels, unknowns, empty history and an assigned process", async () => {
    assert.deepEqual(await read(alias), review);
    assert.deepEqual(await read({ ...substo, id: process, revision: 1 }), review);
    assert.deepEqual(await read({ app: "substo", alias: "Ingest" }), unknown);
    assert.deepEqual(await read({ app: "estio", priorKey: "process:import" }), review);
    const empty = { status: "unknown", reason: "no-accepted-memory",
      subject: { ...selected, name: "Import", scope: "estio", kind: "process" },
      scopes: [{ app: "estio", accepted: [], omitted: 0 }] };
    assert.deepEqual(await read(selected), empty);
    await capture("process", operation);
    await propose("process", "reject", "Dismissed content", operation, "goal", "dismiss");
    assert.deepEqual(await read(selected), empty);
    await propose("process", "goal", "Keep the original", operation, "goal");
    const result = await read(selected);
    assert.equal(result.status, "found");
    assert.equal(result.scopes.length, 1);
    assert.equal(result.scopes[0].accepted[0].kind, "goal");
    assert.equal(result.scopes[0].accepted[0].text, "Keep the original");
    assert.doesNotMatch(JSON.stringify(result), /Dismissed content|reject/);
    assert.deepEqual(await read({ app: "estio", priorKey: "process:ingest" }), result);
    assert.deepEqual(await read({ app: "estio", alias: "Ingest" }), result);
  });

  await capture("estio");
  await propose("estio", "estio-duplicate", libraryRules.previous);
  for (let i = 0; i < 17; i++) await capture("padding-" + i, target, "Unrelated feedback");
  const recordId = "estio-duplicate";
  const edit = { action: "edit", recordId, eventId: "estio-edit", expectedRevision: 2,
    feedbackRecordId: "estio-feedback", feedbackRevision: 1, reason: "Draft reason", text: libraryRules.current } as const;
  await submit(edit);
  const reason = "Accept reuse with human notes intact.";
  await submit({ action: "supersede", recordId, eventId: "estio-supersede", draftEventId: edit.eventId,
    expectedRevision: 3, activeRevision: 2, reason });
  await submit({ ...edit, eventId: "estio-alternative", expectedRevision: 4, text: libraryRules.proposed });
  const other: Target = { ...target, app: "substo" };
  await capture("substo", other, "Substo owner feedback");
  await propose("substo", "substo-duplicate", libraryRules.substo, other);
  const adjacent = "synthetic-library-collections";
  await addFeature(adjacent, "estio", "Collections", ["Other"]);
  const neighbor = { ...target, subjectId: adjacent };
  await capture("adjacent", neighbor);
  await propose("adjacent", "estio-collections", libraryRules.adjacent, neighbor);
  await confirm(post(), { action: "confirm-feature", id, revision: 2, name: "Import video",
    primaryArea: "Studio", app: "both", aliases: [alias.alias], priorKeys: [priorKey] });
  target.nodeRevision++;
  await addFeature("opposite", "substo", "Add source", ["Add source"]);

  await t.test("one replay spans the old page boundary, preserves exact feedback and excludes private fields", async () => {
    const page = await readOwnerMemory(target);
    assert.equal(page.nextPosition, 20);
    const last = await readOwnerMemory({ ...target, afterPosition: 20 });
    assert.deepEqual(last.items.map(r => [r.revision, r.current]), [[3, false], [4, true], [5, false]]);
    const before = await state();
    for (const selection of [estio, substo]) {
      const app = selection.app;
      const expected = libraryBriefingCases[app];
      const result = await read(selection);
      const citation = { ...expected.current[0], projectId };
      assert.deepEqual(result, { status: "found", subject: { ...selection, name: "Import video", kind: "feature", scope: "both" },
        scopes: [{ app, accepted: [{
          kind: "decision", text: app === "estio" ? libraryRules.current : libraryRules.substo,
          reason: app === "estio" ? reason : "Owner review for substo-duplicate", citation,
          feedback: { text: app === "estio" ? libraryFeedback.text : "Substo owner feedback",
            citation: { projectId, app, subjectId: id, recordId: app + "-feedback", revision: 1 } },
        }], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }] });
      const json = JSON.stringify(result);
      for (const text of [libraryRules.previous, libraryRules.proposed, libraryRules.otherProject, libraryRules.adjacent,
        app === "estio" ? libraryRules.substo : libraryRules.current]) assert.ok(!json.includes(text));
      assert.doesNotMatch(json, /Unrelated feedback|actorId|sourceId|private-admin|clerk|owner-v1|confirmation|secret-token|submission|eventId|Draft reason/i);
      for (const forbidden of expected.forbidden) {
        const excluded = forbidden.projectId === expected.current[0].projectId ? { ...forbidden, projectId } : forbidden;
        assert.ok(!result.scopes.flatMap(s => s.accepted).some(u =>
          Object.entries(excluded).every(([key, value]) => u.citation[key as keyof typeof citation] === value)));
      }
    }
    const result = await read(estio);
    for (const extra of [{ actor: admin }, { projectId }, { authorization: true }, { history: [] },
      { sql: "SELECT 1" }, { app: "both" }, { revision: undefined }, { revision: 0 }, { alias: "" }]) {
      assert.deepEqual(await read({ ...estio, ...extra } as SubjectBriefingQuery), review);
    }
    assert.deepEqual(await read({ ...alias, id } as SubjectBriefingQuery), review);
    assert.deepEqual(await read({ ...alias, priorKey: id }), review);
    assert.deepEqual(await read(alias), result);
    assert.deepEqual(await read({ ...estio, alias: "  ADD   source ", priorKey }), result);
    assert.deepEqual(await read({ app: "estio", priorKey }), result);
    assert.deepEqual(await read({ ...estio, revision: 2, alias: alias.alias }), review);
    assert.deepEqual(await read({ ...estio, alias: "Other" }), review);
    assert.deepEqual(await read({ ...alias, projectId } as SubjectBriefingQuery), review);
    assert.deepEqual(await read({ ...alias, revision: 3 } as SubjectBriefingQuery), review);
    assert.deepEqual(await read({ ...estio, alias: "Unknown" }), review);
    assert.deepEqual(await read({ ...alias, priorKey: "process:ingest" }), review);
    assert.deepEqual(await read({ app: "substo", alias: alias.alias }), review);
    assert.deepEqual(await state(), before);
  });

  async function duringWait(change: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    let pending!: ReturnType<typeof read>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildNode" WHERE id = ${id} FOR UPDATE`;
      pending = read(alias);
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

  await t.test("an account change during a subject lock wait denies even a matching alias", async () => {
    const before = await state();
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`UPDATE "User" SET "platformRole" = 'STANDARD' WHERE id = 'private-admin'`), denied);
    assert.deepEqual(await read(estio), denied);
    await db.$executeRaw`UPDATE "User" SET "platformRole" = 'PLATFORM_ADMIN' WHERE id = 'private-admin'`;
    assert.deepEqual(await state(), before);
  });

  await t.test("a budget omits whole accepted units with their evidence and counts every omission", async () => {
    for (let i = 1; i <= 8; i++) await propose("process", "goal-" + i, "Keep " + i, operation, "goal");
    await capture("large", operation, "\u0001".repeat(3999) + "x");
    await propose("large", "a-large", "Do not split this unit".repeat(100), operation);
    const before = await state();
    const result = await read(selected);
    assert.equal(result.status, "review");
    assert.equal(result.reason, "omissions");
    const scope = result.scopes[0];
    assert.equal(scope.omitted, 2);
    assert.equal(scope.accepted.length, 8);
    assert.equal(scope.accepted.at(-1)?.citation.recordId, "goal-7");
    assert.doesNotMatch(JSON.stringify(result), /Do not split|a-large|goal-8|large-feedback/);
    const view = await overview(selected);
    assert.ok(view.status === "review" && view.reason === "omissions");
    assert.equal(view.scopes[0].omitted, 2);
    assert.equal(view.scopes[0].accepted.length, 8);
    assert.equal(view.scopes[0].accepted[0].kind, "goal");
    assert.doesNotMatch(JSON.stringify(view), /Do not split|a-large|goal-8|large-feedback/);
    assert.deepEqual(await read(selected), result);
    assert.deepEqual(await state(), before);
  });

  const single = await read(estio);
  const shared: Target = { ...target, app: "both" };
  await capture("shared", shared, "One shared note");
  await propose("shared", "shared-duplicate", "Reject the duplicate import", shared);
  await propose("shared", "shared-identical", libraryRules.current, shared);
  const overlap = await read(estio);
  await t.test("shared and edition memory have distinct citations with no implied winner", async () => {
    const view = await overview(estio);
    assert.ok(view.status === "review" && view.reason === "shared-overlap");
    assert.deepEqual(view.scopes.map(s => s.accepted.map(u => [u.citation.app, u.feedbackCitation.app])),
      [[["estio", "estio"]], [["both", "both"], ["both", "both"]]]);
    assert.equal(overlap.status, "review");
    assert.equal(overlap.reason, "shared-overlap");
    assert.deepEqual(overlap.scopes.map(s => [s.app, s.accepted[0].citation.app, s.accepted[0].feedback.citation.app,
      s.accepted[0].text]), [["estio", "estio", "estio", libraryRules.current], ["both", "both", "both", "Reject the duplicate import"]]);
    assert.deepEqual(await read(alias), overlap);
    assert.deepEqual(overlap.scopes.flatMap(s => s.accepted.filter(u => u.text === libraryRules.current)
      .map(u => u.citation.recordId)), ["estio-duplicate", "shared-identical"]);
  });

  // Hostile data only on copies. Keep the migrated tables and constraints intact.
  sql("-c", `ALTER TABLE "BuildNode" RENAME TO fixture_nodes;
    CREATE TABLE "BuildNode" AS TABLE fixture_nodes;
    ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_events;
    CREATE TABLE "BuildMemoryEvent" AS TABLE fixture_events`);
  const reset = (fault = "") => sql("-c", `TRUNCATE "BuildNode", "BuildMemoryEvent";
    INSERT INTO "BuildNode" TABLE fixture_nodes;
    INSERT INTO "BuildMemoryEvent" TABLE fixture_events; ${fault}`);
  await t.test("one snapshot covers the identity and both journals during a concurrent change", async () => {
    reset();
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`UPDATE "BuildNode" SET revision = revision + 1 WHERE id = ${id}`), review);
    reset(`DELETE FROM "BuildMemoryEvent" WHERE app = 'both'`);
    assert.deepEqual(await duringWait(tx =>
      tx.$executeRaw`INSERT INTO "BuildMemoryEvent" SELECT * FROM fixture_events WHERE app = 'both'`), single);
    assert.deepEqual(await read(estio), overlap);
    reset(`DELETE FROM "BuildMemoryEvent" WHERE app = 'estio' AND "subjectId" = 'synthetic-import-video'`);
    const result = await read(estio);
    assert.equal(result.status, "found");
    assert.deepEqual(result.scopes.map(s => s.accepted.map(u => u.citation.app)), [[], ["both", "both"]]);
  });

  await t.test("invalid or unsupported history in either applicable scope withholds the entire result", async () => {
    for (const fault of [
      `UPDATE "BuildMemoryEvent" SET text = 'substituted' WHERE "eventId" = 'estio-capture'`,
      `UPDATE "BuildMemoryEvent" SET "sourceId" = 'changed' WHERE "eventId" = 'shared-duplicate-review'`,
      `UPDATE "BuildMemoryEvent" SET actor = 'agent' WHERE "eventId" = 'estio-alternative'`,
      `DELETE FROM "BuildMemoryEvent" WHERE "eventId" = 'padding-10-capture'`,
    ]) {
      reset(fault);
      assert.deepEqual(await read(estio), failed);
    }
    reset(`UPDATE "BuildMemoryEvent" SET text = 'broken' WHERE app = 'substo' OR "subjectId" = 'synthetic-library-collections';
      UPDATE "BuildNode" SET spec = spec || '{"productIdentity":null}' WHERE spec->>'app' = 'substo'`);
    assert.deepEqual(await read(alias), overlap);
    assert.deepEqual(await read(substo), failed);
    reset(`INSERT INTO "BuildMemoryEvent" SELECT e.* FROM fixture_events e, generate_series(1,256)
      WHERE e."eventId" = 'shared-capture'`);
    assert.deepEqual(await read(estio), { status: "unavailable", reason: "history-limit" });
    await overviewResponse(estio, 503);
    reset();
    sql("-c", 'ALTER TABLE "BuildMemoryEvent" RENAME TO fixture_unavailable');
    assert.deepEqual(await read(estio), failed);
    sql("-c", 'ALTER TABLE fixture_unavailable RENAME TO "BuildMemoryEvent"');
  });

  await t.test("foreign collisions, duplicate subjects, competing aliases, stale confirmations and lookup limits", async () => {
    reset(`UPDATE "BuildNode" SET "projectId" = 'foreign';
      INSERT INTO "BuildNode" TABLE fixture_nodes;
      UPDATE "BuildMemoryEvent" SET "projectId" = 'foreign', text = 'Reject duplicate URLs.';
      INSERT INTO "BuildMemoryEvent" TABLE fixture_events`);
    assert.deepEqual(await read(alias), overlap);
    assert.equal((await overview(estio)).status, "review");
    sql("-c", `DELETE FROM "BuildNode" WHERE "projectId" = 'estio-pilot' AND id = 'synthetic-import-video'`);
    assert.deepEqual(await read(estio), review);
    assert.deepEqual(await read(alias), unknown);
    reset(`UPDATE "BuildNode" SET spec = spec - 'productIdentity' WHERE id = 'synthetic-import-video'`);
    assert.deepEqual(await read(estio), review);
    assert.deepEqual(await read(alias), unknown);
    reset(`INSERT INTO "BuildNode" SELECT * FROM fixture_nodes WHERE id = 'synthetic-import-video'`);
    assert.deepEqual(await read(estio), review);
    assert.deepEqual(await read(alias), review);
    reset(`UPDATE "BuildNode" SET spec = jsonb_set(spec, '{app}', '"estio"') WHERE id = 'opposite'`);
    assert.deepEqual(await read(alias), review);
    assert.deepEqual(await read({ ...estio, alias: alias.alias }), review);
    assert.deepEqual(await read(estio), overlap);
    reset(`UPDATE "BuildNode" SET revision = 2 WHERE id = 'synthetic-import-video'`);
    assert.deepEqual(await read({ ...estio, revision: 2 }), review);
    assert.deepEqual(await read(alias), review);
    reset(`INSERT INTO "BuildNode" SELECT n.* FROM fixture_nodes n, generate_series(1,128)
      WHERE id = 'synthetic-library-collections'`);
    assert.deepEqual(await read(alias), { status: "unavailable", reason: "identity-limit" });
    assert.deepEqual(await read(estio), overlap);
  });
});
