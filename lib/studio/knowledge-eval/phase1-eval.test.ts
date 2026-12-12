import assert from "node:assert/strict";
import test from "node:test";
import { phase1Eval, validatePhase1Eval } from "./phase1-eval";

test("Phase 1 fixture is internally consistent", () => {
  assert.deepEqual(validatePhase1Eval(phase1Eval), []);
});

test("Phase 1 fixture has the five cases and ten base facts", () => {
  assert.deepEqual(phase1Eval.cases.map(c => c.id), ["same", "paraphrase", "plus_two", "correction", "conflict"]);
  assert.equal(phase1Eval.base.facts.length, 10);
  assert.deepEqual(phase1Eval.base.facts.map(f => f.id), ["F1","F2","F3","F4","F5","F6","F7","F8","F9","F10"]);
});

test("every add or revise quote is found by indexOf in its case text", () => {
  for (const c of phase1Eval.cases) for (const f of c.expect.facts) {
    if (f.quote) assert.notEqual(c.text.indexOf(f.quote), -1, `${c.id}/${f.factId}`);
  }
});

test("the validator rejects a broken fixture", () => {
  const broken = structuredClone(phase1Eval);
  broken.cases[2].expect.facts.find(f => f.factId === "F11")!.quote = "not in the text";
  broken.base.facts.pop();
  assert.ok(validatePhase1Eval(broken).length >= 2);
});
