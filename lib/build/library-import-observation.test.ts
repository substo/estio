import assert from "node:assert/strict";
import test from "node:test";
import { checkComparisons, type Measurement } from "./behavior-comparison.test.fixture";
import { input, observationFixture, second } from "./library-import-observation.test.fixture";
import { seedLibraryDecisions, selection } from "./new-conversation.test.fixture";
import { libraryFeedback, libraryRules } from "./test-fixtures/library-history.test.data";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("local Library observation with independent sample citations", { skip: !bin }, async t => {
  const { db, session, signIn, read, measure, summaries, importStudioLibrary } = await observationFixture(t, bin!);
  const { state } = await seedLibraryDecisions(db);
  await db.$executeRaw`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`;
  const before = await state();
  const measured: Measurement[] = [];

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

  for (const [app, location] of [["estio", "east"], ["substo", "south"], ["estio", "west"]] as const) {
    await t.test(`${app} / ${location} — explicit Add source, edit, fresh key, retry`, async t => {
      measured.push(await measure(t, app, location));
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
