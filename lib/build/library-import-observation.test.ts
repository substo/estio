import assert from "node:assert/strict";
import test from "node:test";
import { prepare } from "../../scripts/build/library-proof";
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

  const captures: unknown[][] = [];
  const release = { revision: "a".repeat(40), buildId: "sample_1", fingerprint: "1".repeat(64), slot: "green",
    at: new Date(Date.now() - 30000).toISOString().replace(/\.\d+Z$/, "+00:00") };
  for (const [app, location] of [["estio", "east"], ["substo", "south"], ["estio", "west"]] as const) {
    await t.test(`${app} / ${location} — explicit Add source, edit, fresh key, retry`, async t => {
      const snapshots: unknown[] = [];
      measured.push(await measure(t, app, location, snapshots));
      captures.push(snapshots);
    });
  }
  await t.test("the operator can compare each series but cannot mix Locations or editions", () => {
    const inputs = measured.map((m, i) => ({
      project: m.projectId, feature: "pilot-20261220-studio-source-import", revision: 1,
      edition: m.subject.app, scenario: "library-video-import", release, test: m.testRevision, snapshots: captures[i],
    }));
    for (const [i, input] of inputs.entries()) {
      const sample = JSON.parse(prepare("measure", input));
      const m = measured[i];
      assert.equal(sample.edition, m.subject.app);
      assert.equal(sample.activeSources, m.newRequest.activeSources);
      assert.equal(sample.returnedOriginal, m.newRequest.returnedOriginal);
      assert.equal(sample.notesRetained, m.notesRetained);
      assert.equal(sample.retryReturnedSame, m.sameKeyRetry.returnedSame);
      assert.equal(sample.retryRowsUnchanged, m.sameKeyRetry.rowsUnchanged);
    }
    const [east, south, west] = captures;
    for (const other of [south, west]) {
      for (const snapshots of [[east[0], ...other.slice(1)], [east[0], east[1], other[2]]])
        assert.throws(() => prepare("measure", { ...inputs[0], snapshots }), /Inconsistent Studio snapshots/);
    }
  });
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
