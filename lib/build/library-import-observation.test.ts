import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { checkComparisons, revisions, type Measurement } from "./behavior-comparison.test.fixture";
import { canonical, input, observationFixture } from "./library-import-observation.test.fixture";
import { seedLibraryDecisions, selection } from "./new-conversation.test.fixture";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const first = "d34db001-0000-4000-8000-000000000001";
const second = "d34db001-0000-4000-8000-000000000002";

test("local Library observation with independent sample citations", { skip: !bin }, async t => {
  const { db, session, signIn, edit, metadata, pages, summaries, importStudioLibrary } = await observationFixture(t, bin!);
  const { state } = await seedLibraryDecisions(db);
  await db.$executeRaw`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`;
  const before = await state();
  const measured: Measurement[] = [];
  const tested = revisions();

  await t.test("the owner trial reader resolves Add source and both sample originals", async t => {
    const { readSubjectBriefing } = await import("./subject-briefing");
    for (const app of ["estio", "substo"] as const) {
      const result = await readSubjectBriefing({ app, alias: "Add source" });
      assert.equal(result.status, "found");
      assert.deepEqual(result.subject, { ...selection, app, name: "Import video", kind: "feature", scope: "both" });
      const scope = { projectId: "estio-pilot", subjectId: selection.id, app };
      const [unit] = result.scopes[0].accepted;
      assert.equal(result.scopes.flatMap(s => s.accepted).length, 1);
      assert.equal(unit.kind, "decision");
      assert.deepEqual(unit.citation, { ...scope, recordId: app + "-duplicate", revision: app === "estio" ? 4 : 2 });
      assert.equal(unit.text, app === "estio" ? libraryRules.current : libraryRules.substo);
      assert.deepEqual(unit.feedback.citation, { ...scope, recordId: app + "-feedback", revision: 1 });
      assert.equal(unit.feedback.text, app === "estio" ? libraryFeedback.text : "Keep repeated imports separate.");
      t.diagnostic(JSON.stringify({ sample: unit }));
    }
  });

  // No sample decision, feedback or requested outcome enters the Studio commands.
  const read = () => db.$queryRaw<Array<{
    location: string; id: string; version: number; kind: string; url: string; active: boolean;
    payload: { notes?: string; importRequestKeys: string[] };
  }>>`SELECT location_id AS location,id,version::int,kind,source_url AS url,payload,
      (deleted_at IS NULL AND NOT archived) AS active
      FROM studio.studio_records ORDER BY location_id,id`;
  for (const [app, location] of [["estio", "east"], ["substo", "south"], ["estio", "west"]] as const) {
    await t.test(`${app} / ${location} — explicit Add source, edit, fresh key, retry`, async t => {
      signIn(app, location);
      const others = await read();
      const local = async () => {
        const rows = await read();
        assert.deepEqual(rows.filter(r => r.location !== location), others);
        return rows.filter(r => r.location === location);
      };
      assert.deepEqual(await local(), []);
      const key = (k: string) => `${app}:user_local:${k}`;
      const add = (idempotencyKey: string) => importStudioLibrary(location, { input, idempotencyKey });
      const start = metadata.length, summaryStart = summaries.length;
      const a = await add(first);
      const created = await local();
      assert.equal(metadata.length - start, 1);
      assert.equal(created.length, 1);
      assert.equal(created[0].id, a.recordId);
      assert.ok(others.every(r => r.id !== a.recordId));
      assert.equal(created[0].kind, "reference");
      assert.equal(created[0].url, canonical);
      assert.deepEqual(created[0].payload.importRequestKeys, [key(first)]);
      assert.equal(created[0].payload.notes, undefined);

      const notes = `My notes for ${location}\nKeep this line — 02:15.`;
      assert.deepEqual(await edit(location, a.recordId, notes, created[0].version), { ok: true });
      const edited = await local();
      assert.equal(edited.length, 1);
      assert.equal(edited[0].id, a.recordId);
      assert.equal(edited[0].payload.notes, notes);

      const b = await add(second);
      const added = await local();
      const reads = metadata.length;
      assert.equal(pages.length - start, 2);
      assert.equal(summaries.length - summaryStart, 2);
      const retry = await add(second);
      const retried = await local();
      const original = added.find(row => row.id === a.recordId && row.active);
      measured.push({
        ...tested, projectId: "estio-pilot", subject: { ...selection, app }, kind: "local-studio-postgres",
        newRequest: { activeSources: added.filter(row => row.active).length, returnedOriginal: b.recordId === a.recordId },
        notesRetained: original && original.payload.notes === edited[0].payload.notes,
        sameKeyRetry: { returnedSame: retry.recordId === b.recordId, rowsUnchanged: isDeepStrictEqual(retried, added) },
      });
      t.diagnostic(JSON.stringify({
        app, location, counts: [created, edited, added, retried].map(rows => rows.length),
        versions: [created, edited, added, retried].map(rows => rows.map(r => r.version)),
        sameRecord: b.recordId === a.recordId, retrySameRecord: retry.recordId === b.recordId,
        notesRetained: added.find(r => r.id === a.recordId)?.payload.notes === notes,
        storedKeys: added.map(r => r.payload.importRequestKeys.length),
        metadataCalls: reads - start, retryMetadataCalls: metadata.length - reads,
        summaryCalls: summaries.length - summaryStart,
      }));
      // Characterize the measured local baseline. A change calls for fresh evidence, not a Product decision.
      assert.equal(added.length, 1);
      assert.equal(b.recordId, a.recordId);
      assert.equal(added[0].id, b.recordId);
      assert.equal(added[0].active, true);
      assert.equal(added[0].kind, "reference");
      assert.equal(added[0].url, canonical);
      assert.equal(added[0].payload.notes, notes);
      assert.deepEqual(added[0].payload.importRequestKeys, [key(first), key(second)]);
      assert.deepEqual([created, edited, added].map(rows => rows[0].version), [1, 2, 3]);
      assert.equal(retry.recordId, b.recordId);
      assert.deepEqual(retried, added);
      assert.deepEqual(summaries.slice(summaryStart), [a, b, retry].map(r => [location, r.recordId]));
      assert.equal(reads - start, 2);
      assert.equal(metadata.length, reads);
      assert.deepEqual(pages.slice(start), [canonical, canonical]);
    });
  }
  await t.test("the import transaction rejects synthetic Substo access to an Estio Location", async () => {
    const rows = await read(), requests = summaries.length;
    signIn("substo", "east"); // Deliberately inconsistent stub. Exercise the real membership check.
    await assert.rejects(importStudioLibrary("east", { input, idempotencyKey: second }),
      { status: 403, message: "Location membership changed. Reload Studio." });
    assert.deepEqual(await read(), rows);
    assert.equal(summaries.length, requests);
  });
  Object.assign(session, { host: "estio.co", userId: "clerk" });
  const rows = await read();
  await checkComparisons(t, measured, session);
  assert.deepEqual(await read(), rows);
  assert.deepEqual(await state(), before);
});
