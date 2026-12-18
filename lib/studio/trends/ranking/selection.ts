import type { ContenderItem, RankingCandidate } from "../inbox-service";
import type { RankingEvidenceObservation } from "./evidence";
import { compare, normalizePatternPhrase, patternDigest } from "./patterns-evidence";
import { preferenceTopics, type RankingPreferencePair, type RankingPreferences } from "./preferences";
import type { RankingAssessment, RankingCreativeGroup, RankingMetricGroup } from "./score";
import { rankingTimestamp as time } from "./time";

export type RecommendationReason = "breakout" | "rising" | "historical_breakout";
export type RecommendationGroup = Pick<RankingMetricGroup, "platform" | "scope" | "metric" | "definition" | "format" | "sponsored"> & { id: string };
export interface RecommendationExplanation {
  kind: "proven" | "exploration";
  reason: RecommendationReason;
  confidence: "strong" | "provisional";
  group: RecommendationGroup;
  matchedTopic: string | null;
  lift: number | null;
  paceMultiple: number | null;
  paceTrend: "slowing" | "steady" | "accelerating" | "unknown";
  historicalBreakout: { lift: number; observedAt: string; peerCount: number; ageSeconds: number | null } | null;
  peerCount: number;
  ageSeconds: number | null;
  publishedAt: string | null;
  observedAt: string;
  freshUntil: string;
  /** The earliest permission or evidence deadline for this explanation. */
  evidenceExpiresAt: string;
}

export interface RecommendationEntry {
  item: ContenderItem;
  recommendation: RecommendationExplanation | null;
}

type CandidateScore = {
  id: string;
  explanation: RecommendationExplanation;
  relevance: number;
  signal: number;
  recency: bigint;
  creators: string[];
  external: string | null;
  creative: string | null;
};

const containsPhrase = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `);
const sameLanguage = (language: string, rule: string) =>
  language === rule || (!rule.includes("-") && language.startsWith(rule + "-"));

function qualifies(candidate: RankingCandidate, prefs: RankingPreferences) {
  const market = candidate.market && normalizePatternPhrase(candidate.market);
  const knownMarketAllowed = !market || (!prefs.excludedMarkets.some(value => normalizePatternPhrase(value) === market)
    && (!prefs.markets.length || prefs.markets.some(value => normalizePatternPhrase(value) === market)));
  const language = candidate.language;
  return knownMarketAllowed
    && (!language || !prefs.excludedLanguages.some(value => sameLanguage(language, value)))
    && (!prefs.languages.length || Boolean(language && prefs.languages.some(value => sameLanguage(language, value))));
}

function matchTopic(
  candidate: RankingCandidate, row: RankingEvidenceObservation, preferences: RankingPreferencePair, topicFilter: string | null,
) {
  const prefs = [preferences.team, preferences.personal];
  const texts = [row.title, row.caption].filter((value): value is string => value !== null).map(normalizePatternPhrase);
  const label = normalizePatternPhrase(candidate.topic ?? "");
  const has = (phrase: string) => label === phrase || texts.some(text => containsPhrase(text, phrase));
  const terms = prefs.map(preference => new Map(preferenceTopics(preference).map(topic =>
    [topic.id, [topic.id, ...topic.phrases]],
  )));
  const matches = (topic: string) => {
    const key = normalizePatternPhrase(topic);
    return Boolean(key && [key, ...terms.flatMap(rules => rules.get(key) ?? [])].some(has));
  };
  if ((topicFilter && !matches(topicFilter)) || prefs.some(pref => pref.excludedTopics.some(matches))) return null;

  const team = preferences.team.topics.find(matches);
  const personal = preferences.personal.topics.find(matches);
  return { relevance: Number(Boolean(team)) + 2 * Number(Boolean(personal)), matchedTopic: personal ?? team ?? null };
}

function groupFor(group: RankingMetricGroup): RecommendationGroup {
  const { platform, provider, scope, metric, definition, format, sponsored, audience } = group;
  return {
    id: patternDigest([platform, provider, scope, metric, definition, format, sponsored, audience]),
    platform, scope, metric, definition, format, sponsored,
  };
}

function assessCandidate(
  candidate: RankingCandidate, row: RankingEvidenceObservation, assessment: RankingAssessment,
  preferences: RankingPreferencePair, topicFilter: string | null, validAt: bigint,
  creative: { id: string; expiresAt: bigint; deadline: string } | null, risingOnly: boolean,
): CandidateScore | null {
  const expiry = time(assessment.evidenceExpiresAt);
  const fresh = time(assessment.freshUntil);
  if (assessment.status !== "current" || !assessment.freshUntil || expiry === null || fresh === null
    || expiry <= validAt || fresh <= validAt || !qualifies(candidate, preferences.team) || !qualifies(candidate, preferences.personal)) return null;
  const topic = matchTopic(candidate, row, preferences, topicFilter);
  if (!topic) return null;
  const { lift, pace, historicalBreakout } = assessment;
  if (!lift || lift.lift === null) return null;
  const group = groupFor(assessment.group);
  const historic = historicalBreakout?.breakout && groupFor(historicalBreakout.group).id === group.id ? historicalBreakout : null;
  const hasRising = assessment.rising && pace?.rising === true && pace.paceMultiple !== null;
  if (risingOnly && !hasRising) return null;

  const signals = [
    ...(hasRising ? [{
      reason: "rising" as const, signal: pace.paceMultiple!, peerCount: pace.peerCount,
      confidence: lift.confidence === "strong" && pace.confidence === "strong" ? "strong" : "provisional",
    }] : []),
    ...(!risingOnly && lift.breakout
      ? [{ reason: "breakout" as const, signal: lift.lift, confidence: lift.confidence, peerCount: lift.peerCount }] : []),
    ...(!risingOnly && historic && historic.lift !== null && historic.observation.observationId !== lift.observation.observationId
      ? [{
        reason: "historical_breakout" as const, signal: historic.lift, peerCount: historic.peerCount,
        confidence: lift.confidence === "strong" ? historic.confidence : "provisional",
      }] : []),
  ];
  const proven = assessment.strongPick && signals.some(signal => signal.confidence === "strong");
  const best = signals.filter(signal => signal.confidence === (proven ? "strong" : "provisional"))
    .sort((a, b) => b.signal - a.signal)[0];
  if (!best) return null;
  // Keep the monitor identity alongside the provider account ID. A counts-only snapshot cannot create a new creator.
  const creators = [JSON.stringify([row.platform, "monitor", row.channel])];
  if (row.authorExternalId) creators.push(JSON.stringify([row.platform, "provider", row.authorExternalId]));
  const evidenceExpiresAt = creative && creative.expiresAt < expiry ? creative.deadline : assessment.evidenceExpiresAt;
  return {
    id: candidate.id, ...topic, signal: best.signal, recency: time(row.publishedAt) ?? time(row.observedAt) ?? BigInt(0),
    creators, external: row.externalPostId ? JSON.stringify([row.platform, row.externalPostId]) : null,
    creative: creative?.id ?? null,
    explanation: {
      kind: proven ? "proven" : "exploration", reason: best.reason, confidence: proven ? "strong" : "provisional",
      group, matchedTopic: topic.matchedTopic, lift: lift.lift, paceMultiple: pace?.paceMultiple ?? null,
      paceTrend: pace?.trend ?? "unknown",
      historicalBreakout: historic && historic.lift !== null && historic.observation.observationId !== row.observationId ? {
        lift: historic.lift, observedAt: historic.observation.observedAt, ageSeconds: historic.observation.actualAgeSeconds,
        peerCount: historic.peerCount,
      } : null,
      peerCount: best.peerCount, ageSeconds: assessment.latest.actualAgeSeconds, publishedAt: row.publishedAt,
      observedAt: row.observedAt, freshUntil: assessment.freshUntil, evidenceExpiresAt,
    },
  };
}

const recentFirst = (a: CandidateScore, b: CandidateScore) => compare(b.recency, a.recency) || compare(a.id, b.id);

function orderWithinRelevance(scores: CandidateScore[]) {
  const groups = new Map<string, CandidateScore[]>();
  for (const score of scores) {
    const key = score.explanation.group.id;
    const group = groups.get(key);
    if (group) group.push(score);
    else groups.set(key, [score]);
  }
  // Rotate compatible groups at the same relevance. Compare only recency across groups in each round.
  return [...groups.values()].flatMap(group => group.sort((a, b) => b.signal - a.signal || recentFirst(a, b))
    .map((score, position) => ({ score, position })))
    .sort((a, b) => a.position - b.position || recentFirst(a.score, b.score)
      || compare(a.score.explanation.group.id, b.score.explanation.group.id))
    .map(entry => entry.score);
}

function orderScores(scores: CandidateScore[]) {
  return [3, 2, 1, 0].flatMap(relevance => orderWithinRelevance(scores.filter(score => score.relevance === relevance)));
}

function selectDiverse(proven: CandidateScore[], exploration: CandidateScore[], maxProven: number, maxExploration: number) {
  const creators = new Map<string, number>();
  const creatives = new Set<string>();
  const posts = new Set<string>();
  const contenders = new Set<string>();
  const take = (rows: CandidateScore[], max: number) => {
    const selected: CandidateScore[] = [];
    for (const row of rows) {
      if (selected.length >= max) break;
      if (row.creators.some(creator => (creators.get(creator) ?? 0) >= 2) || contenders.has(row.id)
        || (row.external && posts.has(row.external)) || (row.creative && creatives.has(row.creative))) continue;
      for (const creator of row.creators) creators.set(creator, (creators.get(creator) ?? 0) + 1);
      contenders.add(row.id);
      if (row.external) posts.add(row.external);
      if (row.creative) creatives.add(row.creative);
      selected.push(row);
    }
    return selected;
  };
  return [...take(proven, maxProven), ...take(exploration, maxExploration)];
}

export function selectRecommendations(input: {
  candidates: readonly RankingCandidate[];
  assessments: readonly RankingAssessment[];
  observations: readonly RankingEvidenceObservation[];
  creativeGroups: ReadonlyMap<string, RankingCreativeGroup>;
  preferences: RankingPreferencePair;
  topicFilter: string | null;
  validationAt: string;
  publishedSince?: string;
  risingOnly: boolean;
}) {
  const { candidates, assessments, creativeGroups, observations, preferences, topicFilter } = input;
  const validAt = time(input.validationAt);
  if (validAt === null) return { order: [], topPicks: [] };
  const publishedSince = time(input.publishedSince);
  const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
  const proof = new Map(observations.map(row => [row.observationId, row]));
  const scores = assessments.flatMap(assessment => {
    const candidate = byId.get(assessment.contenderId);
    const row = proof.get(assessment.latest.observationId);
    if (!candidate || !row || (publishedSince !== null && (time(row.publishedAt) ?? BigInt(0)) < publishedSince)) return [];
    const creative = creativeGroups.get(candidate.id);
    const creativeProof = creative?.observationIds.map(id => proof.get(id)) ?? [];
    const cutoff = time(assessment.asOf)!;
    const validCreative = creative && creativeProof.length && creativeProof.every(proofRow => {
      const available = time(proofRow?.availableAt);
      return available !== null && available <= cutoff;
    });
    let group: { id: string; expiresAt: bigint; deadline: string } | null = null;
    if (validCreative) {
      const deadlines = [creative.usableUntil, ...creativeProof.map(proofRow => proofRow?.usableUntil)].filter((value): value is string => value !== undefined);
      const earliest = deadlines.map(deadline => ({ deadline, expiresAt: time(deadline) ?? BigInt(0) }))
        .sort((a, b) => compare(a.expiresAt, b.expiresAt))[0];
      if (earliest && earliest.expiresAt > validAt && earliest.expiresAt > cutoff) group = { id: creative.id, ...earliest };
    }
    const score = assessCandidate(candidate, row, assessment, preferences, topicFilter, validAt, group, input.risingOnly);
    return score ? [score] : [];
  });
  const proven = orderScores(scores.filter(score => score.explanation.kind === "proven"));
  const exploration = orderScores(scores.filter(score => score.explanation.kind === "exploration"));
  return {
    order: selectDiverse(proven, exploration, Infinity, Infinity),
    topPicks: selectDiverse(proven, exploration, 8, 2),
  };
}
