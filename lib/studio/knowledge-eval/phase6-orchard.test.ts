import assert from "node:assert/strict";
import { test } from "node:test";
import { exactQuotePosition, orchardCases, orchardReplayInputs, scoreOrchardReplay } from "./phase6-orchard";

test("Orchard exports only held-out task inputs and validates all independent byte-position labels", () => {
  const cases = orchardReplayInputs();
  assert.equal(cases.length, 20);
  assert.equal(new Set(cases.map(item => item.key)).size, 20);
  const combinations = new Set();
  for (const [index, item] of orchardCases.entries()) {
    assert.equal(exactQuotePosition(item.source, item.quote, item.startByte, item.endByte), true);
    assert.equal(exactQuotePosition(item.source, item.quote, item.startByte, item.endByte - 1), false);
    assert.deepEqual(cases[index].duplicate, { source: item.source, previous: item.previous });
    assert.deepEqual(cases[index].support, { claim: item.claim, quote: item.quote });
    assert.deepEqual(cases[index].releaseState, { source: item.source });
    assert.deepEqual(cases[index].position, { source: item.source, quote: item.quote });
    assert.notEqual(cases[index].key, item.id);
    combinations.add(JSON.stringify(item.expected));
  }
  assert.equal(combinations.size, 8);
  assert.equal(orchardCases.filter(item => item.expected.sameFact).length, 10);
  assert.equal(orchardCases.filter(item => item.expected.supported).length, 10);
  assert.equal(orchardCases.filter(item => item.expected.sourceState === "implemented").length, 10);
});

test("scoring counts incomplete, malformed, disputed and duplicate answers without awarding credit", () => {
  const [api, audit, bin, exportCase, labels] = orchardReplayInputs();
  const result = scoreOrchardReplay([
    { key: api.key, sameFact: false, supported: true, sourceState: "implemented", accepted: true,
      position: { startByte: 23, endByte: 87 } },
    { key: audit.key, sameFact: true },
    { key: audit.key, sameFact: false },
    { key: bin.key, position: { startByte: 23, endByte: 85 } },
    { key: exportCase.key, sameFact: true, supported: true, sourceState: "implemented", accepted: true },
    { key: labels.key, supported: "true", sourceState: "released", accepted: false },
    { key: "unrecognized" },
  ]);
  assert.equal(result.uniqueAnswers, 4);
  assert.equal(result.missingCases, 15);
  assert.equal(result.duplicateCases, 1);
  assert.equal(result.extraRows, 1);
  assert.deepEqual(result.duplicate, { correct: 0, incorrect: 2, missing: 18, invalid: 0, missedDuplicates: 1,
    falseMerges: 1, scored: 2, total: 20, accuracy: 0, expectedDuplicates: 10, expectedDistinct: 10 });
  assert.equal(result.position.correct, 1);
  assert.equal(result.position.incorrect, 1);
  assert.equal(result.support.invalid, 1);
  assert.equal(result.releaseState.invalid, 1);
  assert.deepEqual(result.acceptedClaims, { supported: 1, unsupported: 1, rejected: 1, unknown: 17, total: 2 });
  assert.equal(scoreOrchardReplay([]).support.accuracy, null);
});
