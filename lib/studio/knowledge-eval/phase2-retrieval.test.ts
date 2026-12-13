import assert from "node:assert/strict";
import test from "node:test";
import { fixtureId, phase2Retrieval, scoreLexicalPhrasing, validateRetrievalFixture } from "./phase2-retrieval";

function hit(passage: string, citation = passage, revision = 1) {
  const evidenceId = fixtureId("evidence", citation);
  return { id: fixtureId("statement", passage), revision, evidenceRefs: [{ evidenceId, sourceRevisionId: evidenceId }] };
}

test("all groups have multiple unique phrasings and valid support and negative labels", () => {
  assert.deepEqual(validateRetrievalFixture(phase2Retrieval), []);
  assert.deepEqual(new Set(phase2Retrieval.groups.map(group => group.status)), new Set(["known", "uncertain", "unknown"]));
  assert.deepEqual(new Set(phase2Retrieval.groups.flatMap(group => group.negatives.map(negative => negative.reason))),
    new Set(["wrong-number", "negation", "wrong-subject", "wrong-location"]));
});

test("fixture validation rejects duplicate phrasings, contradictory labels and out-of-scope support", () => {
  const data = structuredClone(phase2Retrieval);
  const [retention] = data.groups;
  retention.phrasings[1].query = retention.phrasings[0].query;
  retention.facts[0].allowedPassages.push("juniper-retention");
  assert.equal(validateRetrievalFixture(data).length, 3);
});

test("a high-overlap wrong duration, swapped citation and stale revision cannot prove the fact", () => {
  const [retention] = phase2Retrieval.groups;
  const score = scoreLexicalPhrasing(retention, "direct", [
    hit("staging-retention"), hit("retention", "staging-retention"), hit("retention", "retention", 2),
  ]);
  assert.equal(score.recallAt8, 1);
  assert.equal(score.unsupportedCitations, 3);
  assert.deepEqual(score.hardNegatives, [{ passage: "staging-retention", reason: "wrong-number" }]);
  assert.equal(scoreLexicalPhrasing(retention, "direct", [hit("retention")]).unsupportedCitations, 0);
});

test("top-eight excludes late support and counts an unknown citation as unsupported", () => {
  const retention = phase2Retrieval.groups[0];
  const unknown = phase2Retrieval.groups.find(group => group.status === "unknown")!;
  const score = scoreLexicalPhrasing(retention, "semantic", [...Array.from({ length: 8 }, () => hit("staging-retention")), hit("retention")]);
  assert.equal(score.recallAt8, 0);
  assert.equal(scoreLexicalPhrasing(unknown, "direct", [hit("juniper-key-rotation")]).recallAt8, null);
  assert.equal(scoreLexicalPhrasing(unknown, "direct", [hit("juniper-key-rotation")]).unsupportedCitations, 1);
});
