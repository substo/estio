import assert from "node:assert/strict";
import test from "node:test";
import { resolveProductIdentity } from "./product-identity";
import { readProductMemory, type ProductMemoryRevision } from "./product-memory";
import {
  createLibraryHistory, libraryBriefingCases, libraryFeedback, libraryRules,
} from "./test-fixtures/library-history.test.data";

function cite({ event, recordId, revision }: ProductMemoryRevision) {
  const { projectId, app, subjectId } = event;
  return { projectId, app, subjectId, recordId, revision };
}

for (const edition of ["estio", "substo"] as const) {
  test(`Library resolves the old name and replays only the ${edition} scope`, () => {
    const history = createLibraryHistory();
    const target = history[edition];
    const expected = libraryBriefingCases[edition];
    const { projectId, app, subjectId } = target.scope;
    assert.ok(app === "estio" || app === "substo");

    // One projection per subject in each project. Include the colliding foreign identity.
    const subjects = [...history.estio.scope.subjects, ...history.adjacent.scope.subjects, ...history.foreign.scope.subjects];
    const match = resolveProductIdentity({ projectId, app }, subjects, expected.identity);
    assert.deepEqual(match, {
      status: "matched", reason: "confirmed-alias", id: subjectId,
      kind: "feature", primaryArea: "Studio", links: [],
    });

    assert.equal(match.status, "matched");
    const scope = { projectId, app, subjectId: match.id, subjects };
    const { current, revisions } = readProductMemory(scope, structuredClone(target.events));
    assert.deepEqual(current.map(cite), expected.current);
    assert.deepEqual(current.map(row => row.text), [edition === "estio" ? libraryRules.current : libraryRules.substo]);
    assert.deepEqual(current.map(row => [row.kind, row.status, row.event.actor]), [["decision", "accepted", "owner"]]);

    const evidence = current.flatMap(({ evidence }) => {
      if (evidence.kind !== "memory") return [];
      const row = revisions.find(row => row.recordId === evidence.recordId && row.revision === evidence.revision);
      assert.ok(row);
      return [cite(row)];
    });
    assert.deepEqual(evidence, expected.evidence);

    const historicalCitations = Object.values(history).flatMap(({ scope, events }) =>
      readProductMemory(scope, events).revisions.map(cite));
    for (const citation of expected.forbidden) {
      assert.ok(historicalCitations.some(row => sameCitation(row, citation)), "Forbidden citation must exist in the fixture");
      assert.ok(!current.some(row => sameCitation(cite(row), citation)), "Forbidden citation entered current guidance");
    }
    for (const other of Object.values(history).filter(item => item !== target)) {
      assert.throws(() => readProductMemory(scope, other.events), /scope mismatch/);
    }
  });
}

function sameCitation(left: ReturnType<typeof cite>, right: ReturnType<typeof cite>) {
  return left.projectId === right.projectId && left.app === right.app && left.subjectId === right.subjectId &&
    left.recordId === right.recordId && left.revision === right.revision;
}

test("Library preserves original human evidence, the superseded decision, and the pending alternative", () => {
  const { estio } = createLibraryHistory();
  assert.equal(estio.scope.subjects[0].name, "Import video");
  const { revisions, current } = readProductMemory(estio.scope, estio.events);
  const [feedback, , previous, , accepted, proposed] = revisions;
  assert.equal(feedback.kind, "feedback");
  assert.equal(feedback.status, "recorded");
  assert.equal(feedback.text, libraryFeedback.text);
  assert.equal(feedback.event.actor, "reviewer");
  assert.equal(feedback.event.actorId, libraryFeedback.actorId);
  assert.equal(feedback.event.sourceId, libraryFeedback.evidence.id);
  assert.deepEqual(feedback.evidence, libraryFeedback.evidence);
  assert.equal(previous.text, libraryRules.previous);
  assert.equal(previous.status, "accepted");
  assert.equal(accepted.event.change.action, "supersede");
  assert.equal(accepted.event.change.supersedes, previous.revision);
  assert.equal(proposed.text, libraryRules.proposed);
  assert.equal(proposed.status, "draft");
  assert.equal(proposed.event.change.expectedRevision, accepted.revision);
  assert.deepEqual(current, [accepted]);
});

test("Library journals are deterministic and reuse event and record IDs only across projects", () => {
  const history = createLibraryHistory();
  assert.deepEqual(history, createLibraryHistory());
  const pilot = [history.estio, history.substo, history.adjacent];
  const eventIds = pilot.flatMap(({ events }) => events.map(event => event.change.eventId));
  const recordIds = pilot.flatMap(({ events }) => [...new Set(events.map(event => event.change.recordId))]);
  assert.equal(new Set(eventIds).size, eventIds.length);
  assert.equal(new Set(recordIds).size, recordIds.length);

  const ids = ({ events }: typeof history.substo) => events.map(({ change }) => [change.eventId, change.recordId]);
  assert.notEqual(history.foreign.scope.projectId, history.substo.scope.projectId);
  assert.equal(history.foreign.scope.subjectId, history.substo.scope.subjectId);
  assert.deepEqual(ids(history.foreign), ids(history.substo));
  const { current } = readProductMemory(history.foreign.scope, history.foreign.events);
  assert.deepEqual(current.map(row => row.text), [libraryRules.otherProject]);
});
