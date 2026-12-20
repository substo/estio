import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { behaviorComparisonFor, type BehaviorComparison } from "./behavior-comparison-api";
import { reviewedSamples, revisions } from "./behavior-comparison.test.fixture";
import { jobSpec } from "./contract";
import { observationFixture } from "./library-import-observation.test.fixture";
import { seedLibraryDecisions } from "./new-conversation.test.fixture";
import { getAdminProject } from "./project-access";
import { workspaceNode } from "./workspace-view";

type Edition = BehaviorComparison["edition"];
// Independent of the measurement, review, display name and browser request.
const binding = { projectId: "estio-pilot", id: "synthetic-import-video", revision: 3 } as const;
const replacement = {
  projectId: "estio-pilot", subject: { id: "synthetic-import-video", revision: 3, app: "substo" },
  decision: { recordId: "substo-duplicate", revision: 4, text: "Reuse the original source for a repeated video URL." },
  feedback: { recordId: "substo-reconsidered", revision: 1, text: "I want one source for this video." },
  source: "reuse", notes: "unspecified", retry: "unspecified",
} as const;

export async function importJourney(t: TestContext, bin: string) {
  const { db, session, measure, read, summaries } = await observationFixture(t, bin);
  const { submit, state } = await seedLibraryDecisions(db);
  await db.$executeRaw`INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER')`;
  await db.buildTalk.create({ data: { title: "Existing discussion" } });
  const spec = jobSpec.parse({
    title: "Existing work", outcome: "Describe imports", reason: "Sample", scope: ["lib/studio/library-import.ts"],
    nodeIds: [binding.id], acceptance: ["Check the notes"], baseRevision: "a".repeat(40), endpoint: "review",
    taskType: "inspect", profileId: "fixture", quality: 2, tools: ["git-read"], owner: "estio-build",
  });
  await db.buildJob.create({ data: { key: "existing", state: "proposed", spec } });
  const node = workspaceNode(await db.buildNode.findFirstOrThrow({ where: binding }));
  assert.ok(node.spec.kind === "feature" && node.spec.primaryArea === "Studio" && node.spec.app === "both");
  assert.equal(node.spec.name, "Import video");
  const measured = { estio: await measure(t, "estio", "east"), substo: await measure(t, "substo", "south") };
  Object.assign(session, { host: "estio.co", userId: "clerk" });
  const actor = await getAdminProject() ?? assert.fail("Missing test administrator");
  const { readBehaviorComparison } = await import("./behavior-comparison");
  const { readSubjectBriefing } = await import("./subject-briefing");
  const request = new Request("https://estio.co/dearbuild", { headers: { host: "estio.co" } });
  const files = revisions();
  const baseline = await state();
  assert.equal(baseline[3][0].paused, true);
  const rows = await read();
  const calls = structuredClone(summaries);
  let expected = baseline;
  async function unchanged() {
    assert.deepEqual(await state(), expected);
    assert.deepEqual(await read(), rows);
    assert.deepEqual(summaries, calls);
    assert.deepEqual(revisions(), files);
  }

  async function checkPair(sample: typeof reviewedSamples[Edition] | typeof replacement) {
    const { subject, decision, feedback } = sample;
    const result = await readSubjectBriefing(subject);
    assert.equal(result.status, "found");
    const units = result.scopes.flatMap(scope => scope.accepted);
    assert.equal(units.length, 1);
    const [unit] = units;
    assert.equal(unit.kind, "decision");
    const scope = { projectId: binding.projectId, subjectId: binding.id, app: subject.app };
    for (const [actual, reviewed] of [[unit, decision], [unit.feedback, feedback]] as const) {
      assert.deepEqual(actual.citation, { ...scope, recordId: reviewed.recordId, revision: reviewed.revision });
      assert.equal(actual.text, reviewed.text);
    }
  }
  await checkPair(reviewedSamples.estio);
  await checkPair(reviewedSamples.substo);

  async function replaceRule() {
    await unchanged();
    const { decision, feedback } = replacement;
    // The test owner makes these three explicit writes outside the comparison reader.
    await submit("substo", { action: "feedback", recordId: feedback.recordId, text: feedback.text, expectedRevision: 0,
      eventId: "reconsider", submissionId: "substo-follow-up", reason: "Changed sample preference" }, binding.revision);
    await submit("substo", { action: "edit", recordId: decision.recordId, text: decision.text, expectedRevision: 2,
      feedbackRecordId: feedback.recordId, feedbackRevision: 1, eventId: "propose-reuse", reason: "New sample" }, binding.revision);
    await submit("substo", { action: "supersede", recordId: decision.recordId, expectedRevision: 3, activeRevision: 2,
      draftEventId: "propose-reuse", eventId: "approve-reuse", reason: "Accept sample reuse" }, binding.revision);
    const after = await state();
    const added = after[0].filter(event => !baseline[0].some(old => old.eventId === event.eventId));
    assert.deepEqual(added.map(event => event.eventId), ["approve-reuse", "propose-reuse", "reconsider"]);
    assert.deepEqual(after[0].filter(event => !added.includes(event)), baseline[0]);
    assert.deepEqual(after.slice(1), baseline.slice(1));
    expected = after;
    await checkPair(replacement);
    await checkPair(reviewedSamples.estio);
    await unchanged();
  }

  async function compare(app: Edition, revision: number, mode: "original" | "omit-count" | "replacement" = "original") {
    assert.equal(revision, binding.revision);
    const subject = { id: binding.id, revision: binding.revision, app };
    const criteria = mode === "replacement" ? replacement : reviewedSamples[app];
    const data = measured[app];
    const observation = mode === "omit-count" ?
      { ...data, newRequest: { returnedOriginal: data.newRequest.returnedOriginal } } : data;
    const result = await readBehaviorComparison(request, actor, { projectId: binding.projectId, subject, ...files },
      criteria, observation);
    const value = behaviorComparisonFor(app, revision).parse(result);
    assert.deepEqual(value.test, { kind: "local-studio-postgres", sourceRevision: files.sourceRevision.slice(0, 12),
      testRevision: files.testRevision.slice(0, 12) });
    await unchanged();
    return value;
  }
  return { product: { node, subjectId: binding.id }, compare, replaceRule, unchanged };
}
