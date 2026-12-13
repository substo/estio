import { createHash } from "node:crypto";
import fixture from "./phase2-retrieval.fixture.json";

type Passage = {
  id: string;
  scope: "subject" | "other-subject" | "other-location";
  text: string;
};

type QuestionGroup = {
  id: string;
  status: "known" | "uncertain" | "unknown";
  phrasings: { id: string; query: string }[];
  facts: { id: string; claim: string; allowedPassages: string[] }[];
  negatives: { passage: string; reason: "wrong-number" | "negation" | "wrong-subject" | "wrong-location" }[];
};

export type RetrievalFixture = {
  location: string;
  subject: string;
  passages: Passage[];
  groups: QuestionGroup[];
};

export type RetrievalHit = {
  id: string;
  revision: number;
  evidenceRefs: { evidenceId: string; sourceRevisionId: string }[];
};

export const phase2Retrieval = fixture as RetrievalFixture;
export const lexicalTopK = 8;

// The SQL seed derives the same synthetic IDs. They never identify production records.
export function fixtureId(kind: "statement" | "evidence", passage: string): string {
  const hex = createHash("md5").update(`kb-phase2-eval:${kind}:${passage}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function validateRetrievalFixture(data: RetrievalFixture): string[] {
  const problems: string[] = [];
  const passages = new Map(data.passages.map(p => [p.id, p]));
  if (passages.size !== data.passages.length) problems.push("Duplicate passage IDs");
  if (new Set(data.groups.map(group => group.id)).size !== data.groups.length) problems.push("Duplicate group IDs");
  for (const group of data.groups) {
    if (group.phrasings.length < 3 || new Set(group.phrasings.map(p => p.id)).size !== group.phrasings.length ||
      new Set(group.phrasings.map(p => p.query.trim().toLowerCase())).size !== group.phrasings.length ||
      group.phrasings.some(p => !p.query.trim())) problems.push(`${group.id}: needs distinct nonempty phrasings and IDs`);
    if ((group.status === "unknown") !== (group.facts.length === 0)) problems.push(`${group.id}: status and facts disagree`);
    const supported = new Set(group.facts.flatMap(fact => fact.allowedPassages));
    if (new Set(group.facts.map(fact => fact.id)).size !== group.facts.length) problems.push(`${group.id}: duplicate fact IDs`);
    for (const fact of group.facts) {
      if (!fact.claim.trim() || fact.allowedPassages.length === 0 ||
        fact.allowedPassages.some(id => passages.get(id)?.scope !== "subject")) {
        problems.push(`${group.id}/${fact.id}: needs a claim and in-scope support`);
      }
    }
    for (const negative of group.negatives) {
      const expectedScope = negative.reason === "wrong-subject" ? "other-subject"
        : negative.reason === "wrong-location" ? "other-location" : "subject";
      if (supported.has(negative.passage) || passages.get(negative.passage)?.scope !== expectedScope) {
        problems.push(`${group.id}/${negative.passage}: invalid hard negative`);
      }
    }
  }
  return problems;
}

export function scoreLexicalPhrasing(group: QuestionGroup, phrasingId: string, hits: RetrievalHit[]) {
  const top = hits.slice(0, lexicalTopK);
  const supportedFacts = group.facts.filter(fact => fact.allowedPassages.some(passage =>
    top.some(hit => hit.id === fixtureId("statement", passage) && hit.revision === 1))).length;
  const allowed = new Map(group.facts.flatMap(fact => fact.allowedPassages).map(passage =>
    [fixtureId("statement", passage), fixtureId("evidence", passage)]));
  const citations = top.flatMap(hit => hit.evidenceRefs.map(ref => ({ ...ref, statement: hit.id, revision: hit.revision })));
  const unsupported = citations.filter(ref => ref.revision !== 1 || ref.evidenceId !== ref.sourceRevisionId ||
    ref.evidenceId !== allowed.get(ref.statement));

  return {
    group: group.id,
    phrasing: phrasingId,
    expectedStatus: group.status,
    hits: top.length,
    supportedFacts,
    expectedFacts: group.facts.length,
    recallAt8: group.facts.length ? supportedFacts / group.facts.length : null,
    candidateCitations: citations.length,
    unsupportedCitations: unsupported.length,
    hardNegatives: group.negatives.filter(negative => top.some(hit => hit.id === fixtureId("statement", negative.passage))),
  };
}
