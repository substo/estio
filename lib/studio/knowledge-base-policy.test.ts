import assert from "node:assert/strict";
import test from "node:test";
import {
  isKnowledgeAuthority, isKnowledgeLens, KNOWLEDGE_AUTHORITIES, KNOWLEDGE_LENSES,
  shouldAutoApplyKnowledgeUpdate, type KnowledgeAutoApplyInput,
} from "./knowledge-base-policy";

test("the lens and authority vocabularies validate exact stored values", () => {
  assert.equal(KNOWLEDGE_LENSES.length, 12);
  for (const lens of KNOWLEDGE_LENSES) assert.equal(isKnowledgeLens(lens), true);
  for (const authority of KNOWLEDGE_AUTHORITIES) assert.equal(isKnowledgeAuthority(authority), true);
  for (const unknown of [null, 0, "Feature", "official "]) {
    assert.equal(isKnowledgeLens(unknown), false);
    assert.equal(isKnowledgeAuthority(unknown), false);
  }
});

test("every evidence item must come from an auto source, regardless of lens and authority", () => {
  for (const action of ["add", "corroborate", "revise", "retire"] as const) {
    for (const lens of [...KNOWLEDGE_LENSES, null]) {
      const auto = KNOWLEDGE_AUTHORITIES.map(authority => ({ authority, trustAutoApply: true }));
      assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens, evidence: auto }), true);
      assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens, evidence: [] }), false);
      for (const trustAutoApply of [undefined, null, false]) {
        const ask = { authority: "official" as const, trustAutoApply };
        assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens, evidence: [...auto, ask] }), false);
      }
    }
  }
});

test("contradictions always require review", () => {
  const evidence: KnowledgeAutoApplyInput["evidence"] = [{ authority: "internal", trustAutoApply: true }];
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "contradict", lens: "change", evidence }), false);
});
