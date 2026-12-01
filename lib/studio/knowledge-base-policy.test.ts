import assert from "node:assert/strict";
import test from "node:test";
import {
  isKnowledgeAuthority, isKnowledgeLens, KNOWLEDGE_AUTHORITIES, KNOWLEDGE_LENSES,
  shouldAutoApplyKnowledgeUpdate, type KnowledgeAutoApplyInput,
} from "./knowledge-base-policy";

const evidence = (...authorities: Array<KnowledgeAutoApplyInput["evidence"][number]["authority"]>) =>
  authorities.map(authority => ({ authority }));

test("the lens and authority vocabularies validate exact stored values", () => {
  assert.equal(KNOWLEDGE_LENSES.length, 12);
  for (const lens of KNOWLEDGE_LENSES) assert.equal(isKnowledgeLens(lens), true);
  for (const authority of KNOWLEDGE_AUTHORITIES) assert.equal(isKnowledgeAuthority(authority), true);
  for (const unknown of [null, 0, "Feature", "official "]) {
    assert.equal(isKnowledgeLens(unknown), false);
    assert.equal(isKnowledgeAuthority(unknown), false);
  }
});

test("adds and revisions require factual lenses and high-authority evidence", () => {
  for (const action of ["add", "revise"] as const) {
    for (const lens of KNOWLEDGE_LENSES) {
      assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens, evidence: evidence("official", "internal") }),
        ["feature", "pricing", "change", "how_to", "statistic"].includes(lens));
    }
    assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens: "feature", evidence: evidence("official", "expert") }), false);
    assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens: "feature", evidence: [] }), false);
  }
});

test("corroboration accepts all authorities; conflicts and retirements always need the owner", () => {
  for (const authority of KNOWLEDGE_AUTHORITIES) {
    assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "corroborate", lens: null, evidence: evidence(authority) }), true);
  }
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "corroborate", lens: null, evidence: [] }), false);
  for (const action of ["contradict", "retire"] as const) {
    assert.equal(shouldAutoApplyKnowledgeUpdate({ action, lens: "change", evidence: [{ authority: "official", trustAutoApply: true }] }), false);
  }
});

test("watch overrides apply per evidence item and preserve the action and lens gates", () => {
  const trusted = { authority: "expert", trustAutoApply: true } as const;
  const declined = { authority: "official", trustAutoApply: false } as const;
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "revise", lens: "pricing", evidence: [trusted] }), true);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "revise", lens: "offer", evidence: [trusted] }), false);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "revise", lens: "pricing", evidence: [trusted, ...evidence("expert")] }), false);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "revise", lens: "pricing", evidence: [trusted, declined] }), false);
  assert.equal(shouldAutoApplyKnowledgeUpdate({ action: "corroborate", lens: "offer", evidence: [declined] }), false);
});
