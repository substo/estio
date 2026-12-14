import { createHash } from "node:crypto";
import fixture from "@/documentation/knowledge-v2-eval/phase6-orchard.json";

type ReleaseState = "planned" | "implemented";
type OrchardCase = {
  id: string;
  source: string;
  previous: string;
  claim: string;
  quote: string;
  startByte: number;
  endByte: number;
  expected: { sameFact: boolean; supported: boolean; sourceState: ReleaseState };
};

export const orchardCases: readonly OrchardCase[] = fixture.cases as OrchardCase[];

function replayKey(id: string) {
  return createHash("sha256").update(`orchard-v${fixture.version}/${id}`).digest("hex").slice(0, 20);
}

/** Keep the key in the replay runner. Each evaluator receives only its task input. */
export function orchardReplayInputs() {
  return orchardCases.map(({ id, source, previous, claim, quote }) => ({
    key: replayKey(id),
    duplicate: { source, previous },
    support: { claim, quote },
    releaseState: { source },
    position: { source, quote },
  }));
}

export function exactQuotePosition(source: string, quote: string, start: unknown, end: unknown) {
  if (typeof start !== "number" || typeof end !== "number" || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) || start < 0 || end <= start) return false;
  const bytes = Buffer.from(source, "utf8");
  return end <= bytes.length && bytes.subarray(start, end).equals(Buffer.from(quote, "utf8"));
}

type ReplayAnswer = {
  key: string;
  sameFact?: unknown;
  supported?: unknown;
  sourceState?: unknown;
  position?: { startByte?: unknown; endByte?: unknown } | null;
  accepted?: unknown;
};

type Tallies = ReturnType<typeof tallies>;
function tallies() {
  return { correct: 0, incorrect: 0, missing: 0, invalid: 0 };
}

function record<T>(metric: Tallies, actual: unknown, expected: T, valid: (value: unknown) => boolean) {
  if (actual === undefined) metric.missing++;
  else if (!valid(actual)) metric.invalid++;
  else if (actual === expected) metric.correct++;
  else metric.incorrect++;
}

const isBool = (value: unknown) => typeof value === "boolean";
const isState = (value: unknown) => value === "planned" || value === "implemented";

export function scoreOrchardReplay(input: unknown) {
  if (!Array.isArray(input)) throw new Error("Replay answers must be a JSON array.");
  const byKey = new Map<string, ReplayAnswer[]>();
  const known = new Set(orchardCases.map(item => replayKey(item.id)));
  let extraRows = 0;
  for (const answer of input) {
    if (!answer || typeof answer !== "object" || !known.has(answer.key)) {
      extraRows++;
      continue;
    }
    const group = byKey.get(answer.key) ?? [];
    group.push(answer);
    byKey.set(answer.key, group);
  }

  const duplicate = { ...tallies(), missedDuplicates: 0, falseMerges: 0 };
  const support = tallies();
  const releaseState = tallies();
  const position = tallies();
  const acceptedClaims = { supported: 0, unsupported: 0, rejected: 0, unknown: 0 };
  let duplicateCases = 0;
  let missingCases = 0;
  for (const test of orchardCases) {
    const group = byKey.get(replayKey(test.id));
    if (!group) missingCases++;
    if (group && group.length > 1) duplicateCases++;
    const answer = group?.length === 1 ? group[0] : undefined;
    record(duplicate, answer?.sameFact, test.expected.sameFact, isBool);
    record(support, answer?.supported, test.expected.supported, isBool);
    record(releaseState, answer?.sourceState, test.expected.sourceState, isState);
    const range = answer?.position;
    const validRange = range && Number.isSafeInteger(range.startByte) && Number.isSafeInteger(range.endByte);
    const exact = validRange
      ? range.startByte === test.startByte && range.endByte === test.endByte
        && exactQuotePosition(test.source, test.quote, range.startByte, range.endByte)
      : range === undefined ? undefined : null;
    record(position, exact, true, isBool);

    if (test.expected.sameFact && answer?.sameFact === false) duplicate.missedDuplicates++;
    if (!test.expected.sameFact && answer?.sameFact === true) duplicate.falseMerges++;
    if (answer?.accepted === true) acceptedClaims[test.expected.supported ? "supported" : "unsupported"]++;
    else if (answer?.accepted === false) acceptedClaims.rejected++;
    else acceptedClaims.unknown++;
  }

  const withCoverage = <T extends Tallies>(metric: T) => {
    const scored = metric.correct + metric.incorrect;
    return { ...metric, scored, total: orchardCases.length, accuracy: scored ? metric.correct / scored : null };
  };

  return {
    dataset: `Orchard v${fixture.version}`,
    synthetic: true,
    cases: orchardCases.length,
    uniqueAnswers: byKey.size - duplicateCases,
    missingCases,
    duplicateCases,
    extraRows,
    position: withCoverage(position),
    duplicate: {
      ...withCoverage(duplicate),
      expectedDuplicates: orchardCases.filter(item => item.expected.sameFact).length,
      expectedDistinct: orchardCases.filter(item => !item.expected.sameFact).length,
    },
    support: withCoverage(support),
    releaseState: withCoverage(releaseState),
    acceptedClaims: { ...acceptedClaims, total: acceptedClaims.supported + acceptedClaims.unsupported },
  };
}
