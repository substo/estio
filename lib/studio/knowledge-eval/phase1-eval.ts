import fixtureJson from "./phase1-eval.fixture.json";

export type EvalFactExpectation = {
  factId: string; allowed: string[]; preferred: string;
  quote?: string; supportQuote?: string; priorRevisionKept?: boolean; priorText?: string; originalStillCurrent?: boolean;
};
export type EvalCase = {
  id: string; title: string; text: string;
  newFacts?: { id: string; statement: string }[];
  expect: { adds: number; revises: number; newStatements: number; conflicts: number; facts: EvalFactExpectation[]; [key: string]: unknown };
  [key: string]: unknown;
};
export type Phase1Eval = {
  version: number; operations: string[];
  base: { text: string; facts: { id: string; statement: string }[] };
  cases: EvalCase[];
};

export const phase1Eval = fixtureJson as Phase1Eval;

/** Pure check of the fixture itself. Returns a list of problems; empty means valid. No AI calls. */
export function validatePhase1Eval(data: Phase1Eval): string[] {
  const problems: string[] = [];
  const ids = data.base.facts.map(f => f.id);
  if (data.base.facts.length !== 10) problems.push(`base has ${data.base.facts.length} facts, expected 10`);
  if (new Set(ids).size !== ids.length) problems.push("base fact ids are not unique");
  for (const fact of data.base.facts) if (!data.base.text.includes(fact.statement)) problems.push(`base text lacks ${fact.id}`);
  for (const c of data.cases) {
    const seen = new Set<string>();
    for (const f of c.expect.facts) {
      if (seen.has(f.factId)) problems.push(`${c.id}: duplicate fact id ${f.factId}`);
      seen.add(f.factId);
      if (!f.allowed.includes(f.preferred)) problems.push(`${c.id}/${f.factId}: preferred not in allowed`);
      for (const quote of [f.quote, f.supportQuote]) if (quote !== undefined && !c.text.includes(quote)) problems.push(`${c.id}/${f.factId}: quote not verbatim in text`);
      if ((f.allowed.includes("add") || f.allowed.includes("revise")) && !f.quote) problems.push(`${c.id}/${f.factId}: add/revise needs a quote`);
    }
    const count = (op: string) => c.expect.facts.filter(f => f.preferred === op).length;
    if (count("add") !== c.expect.adds) problems.push(`${c.id}: adds count mismatch`);
    if (count("revise") !== c.expect.revises) problems.push(`${c.id}: revises count mismatch`);
    if (count("conflict") !== c.expect.conflicts) problems.push(`${c.id}: conflicts count mismatch`);
    for (const id of ids) if (!seen.has(id)) problems.push(`${c.id}: no expectation for ${id}`);
  }
  return problems;
}
