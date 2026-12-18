import type { ContenderState, RankingCandidate } from "../inbox-service";
import type { RankingEvidenceAccess, RankingEvidenceObservation } from "./evidence";
import { evaluateRankingPatterns, type RankingPatternSplit } from "./patterns";
import { compare } from "./patterns-evidence";
import { emptyPreferences, teamPatternRules, type RankingPreferencePair } from "./preferences";
import { scoreRankingEvidence } from "./score";
import { selectRecommendations } from "./selection";
import { rankingTimestamp as time } from "./time";

type Observation = RankingEvidenceObservation;
type ScopedObservation = Observation & Pick<RankingEvidenceAccess, "app" | "locationId">;
type Revision = { recordedAt: string };
type ReplayCandidate = Revision & {
  candidate: RankingCandidate;
  visible: boolean;
  state: ContenderState;
  creator: string | null;
};

/** One app, Location and reviewer. Revisions for the same key have distinct times. */
export interface ReplayHistory {
  access: RankingEvidenceAccess;
  /** Corrections append a new observation ID and availability time. */
  observations: readonly ScopedObservation[];
  candidates: readonly ReplayCandidate[];
  preferences: readonly (Revision & { value: RankingPreferencePair })[];
  splits: readonly RankingPatternSplit[];
  grantLosses: readonly (Revision & { evidenceId: string })[];
}

export interface ReplayOutcome {
  useful?: Revision & { value: boolean };
  importedAt?: string;
  usedAsIdeaAt?: string;
  /** Independent fixture rubric for the post's exact view count at the 24-hour age checkpoint. */
  breakoutViews?: string;
}

export interface ReplayWindow {
  asOf: string;
  /** Shared synthetic collection calls allocated to this window, including history costs assigned to it. */
  collectionCalls: number | null;
  outcomes: Readonly<Record<string, ReplayOutcome>>;
}

const DAY = BigInt(24 * 3600 * 1_000_000);
export const REPLAY_CARD_SECONDS = 12;

function through(iso: string | null, cutoff: bigint) {
  const at = time(iso);
  return at !== null && at <= cutoff;
}

function after(iso: string | null, cutoff: bigint) {
  const at = time(iso);
  return at !== null && at > cutoff;
}

function inWindow(iso: string | null, start: bigint, end: bigint) {
  return after(iso, start) && through(iso, end);
}

function knownRevisions<T extends Revision>(rows: readonly T[], cutoff: bigint) {
  return rows.filter(row => through(row.recordedAt, cutoff))
    .sort((a, b) => compare(time(a.recordedAt)!, time(b.recordedAt)!));
}

function newestObservation(a: Observation, b: Observation) {
  return compare(time(b.observedAt)!, time(a.observedAt)!)
    || compare(time(b.availableAt)!, time(a.availableAt)!)
    || compare(BigInt(b.observationId), BigInt(a.observationId));
}

function evidenceAt(history: ReplayHistory, cutoff: bigint, candidates: ReadonlyMap<string, ReplayCandidate>) {
  const revoked = new Set(knownRevisions(history.grantLosses, cutoff).map(event => event.evidenceId));
  return history.observations.flatMap(row => {
    if (row.app !== history.access.app || row.locationId !== history.access.locationId) return [];
    const observed = time(row.observedAt);
    const available = time(row.availableAt);
    if (observed === null || available === null || observed > available || available > cutoff
      || (row.publishedAt !== null && !through(row.publishedAt, observed)) || !through(row.consentGrantedAt, observed)
      || candidates.get(row.contenderId)?.visible === false || revoked.has(row.evidenceId) || revoked.has(row.rankingEvidenceId)
      || !/^[1-9]\d*$/.test(row.observationId)
      || !after(row.deleteBy, cutoff) || !after(row.usableUntil, cutoff)
      || (row.connectionExpiresAt !== null && !after(row.connectionExpiresAt, cutoff))) return [];
    const snapshot = row.metadataSnapshot;
    if (snapshot && !revoked.has(snapshot.evidenceId) && through(snapshot.availableAt, available)
      && through(snapshot.observedAt, observed) && through(snapshot.observedAt, time(snapshot.availableAt)!)
      && after(snapshot.usableUntil, cutoff) && after(snapshot.deleteBy, cutoff)) return [row];
    return [{
      ...row, metadataSnapshot: null, format: null, audience: null, author: null, authorExternalId: null,
      title: null, caption: null, sponsored: null,
    }];
  });
}

const latestFirst = (a: ReplayCandidate, b: ReplayCandidate) =>
  compare(time(b.candidate.createdAt)!, time(a.candidate.createdAt)!) || compare(b.candidate.id, a.candidate.id);

function exactValue(row: Observation | undefined) {
  return row?.state === "observed" && row.precision === "exact" && row.value && /^\d+$/.test(row.value)
    ? BigInt(row.value) : null;
}

function medianOrder(pool: readonly ReplayCandidate[], observations: readonly Observation[]) {
  const latest = new Map<string, Observation>();
  const cohorts = new Map<string, Observation[]>();
  const keyFor = (row: Observation) =>
    JSON.stringify([row.platform, row.provider, row.channel, row.scope, row.audience, row.format, row.sponsored, row.metric, row.definition]);
  // The fixture uses one metric stream per post. Keep only the latest measurement for each preceding post.
  for (const row of observations.slice().sort(newestObservation)) {
    if (latest.has(row.contenderId)) continue;
    latest.set(row.contenderId, row);
    if (!row.format || row.format === "unknown" || row.isBackfill || exactValue(row) === null) continue;
    const key = keyFor(row);
    const cohort = cohorts.get(key) ?? [];
    cohort.push(row);
    cohorts.set(key, cohort);
  }
  const scored = pool.map(entry => {
    const row = latest.get(entry.candidate.id);
    if (!row?.format || row.format === "unknown" || row.isBackfill || !row.publishedAt) return { entry, ratio: null };
    const count = exactValue(row);
    const posts = new Set([row.externalPostId ?? row.contenderId]);
    const peers: bigint[] = [];
    for (const peer of cohorts.get(keyFor(row)) ?? []) {
      const post = peer.externalPostId ?? peer.contenderId;
      if (!peer.publishedAt || !after(row.publishedAt, time(peer.publishedAt)!) || posts.has(post)) continue;
      posts.add(post);
      peers.push(exactValue(peer)!);
    }
    peers.sort(compare);
    const mid = Math.floor(peers.length / 2);
    const medianTwice = peers.length % 2 ? peers[mid] * BigInt(2) : (peers[mid - 1] ?? BigInt(0)) + (peers[mid] ?? BigInt(0));
    const ratio = count !== null && medianTwice > BigInt(0) ? { count, medianTwice } : null;
    return { entry, ratio };
  });
  return scored.sort((a, b) => {
    if (a.ratio && b.ratio) {
      const order = compare(b.ratio.count * a.ratio.medianTwice, a.ratio.count * b.ratio.medianTwice);
      if (order) return order;
    } else if (a.ratio || b.ratio) return a.ratio ? -1 : 1;
    return latestFirst(a.entry, b.entry);
  }).map(({ entry }) => entry);
}

function candidatesAt(history: ReplayHistory, cutoff: bigint) {
  return new Map(knownRevisions(history.candidates, cutoff)
    .filter(row => through(row.candidate.createdAt, cutoff)).map(row => [row.candidate.id, row]));
}

function rankWindow(history: ReplayHistory, asOf: string, cutoff: bigint) {
  const candidates = candidatesAt(history, cutoff);
  const latest = [...candidates.values()].filter(row => row.visible && (row.state === "new" || row.state === "shortlisted"))
    .sort(latestFirst);
  const observations = evidenceAt(history, cutoff, candidates);
  const preferences = knownRevisions(history.preferences, cutoff).at(-1)?.value
    ?? { team: emptyPreferences, personal: emptyPreferences };
  const clock = { asOf, evidenceValidationAt: asOf };
  const patterns = evaluateRankingPatterns(observations, {
    ...teamPatternRules(preferences.team), ...clock, access: history.access,
    splits: history.splits.filter(split => through(split.decidedAt, cutoff)),
  });
  const { creativeGroups } = patterns;
  const assessments = scoreRankingEvidence(observations, { ...clock, creativeGroups });
  const { topPicks } = selectRecommendations({
    candidates: latest.map(row => row.candidate), assessments, observations, creativeGroups,
    preferences, validationAt: asOf, topicFilter: null, risingOnly: false,
  });
  const displayed = topPicks.length || Math.min(10, latest.length);
  const coldStart = new Set(assessments.filter(row => row.lift?.confidence === "cold_start").map(row => row.contenderId));
  const withEvidence = new Set(assessments.map(row => row.contenderId));
  return {
    pool: latest,
    evidenceIds: observations.map(row => row.observationId).sort(compare),
    patterns: patterns.patterns,
    coldStart,
    withEvidence,
    mode: topPicks.length ? "ranked" as const : "latest" as const,
    lists: {
      phase4: topPicks.length ? topPicks.map(pick => candidates.get(pick.id)!) : latest.slice(0, displayed),
      latest: latest.slice(0, displayed),
      median: medianOrder(latest, observations).slice(0, displayed),
    },
  };
}

function labelWindow(history: ReplayHistory, window: ReplayWindow, cutoff: bigint, pool: readonly ReplayCandidate[]) {
  const end = cutoff + DAY;
  const future = evidenceAt(history, end, candidatesAt(history, end))
    .filter(row => row.metric === "views" && row.checkpointHours === 24 && !row.isBackfill && after(row.observedAt, cutoff))
    .sort(newestObservation);
  const checkpoint = new Map<string, Observation>();
  for (const row of future) if (!checkpoint.has(row.contenderId)) checkpoint.set(row.contenderId, row);
  return new Map(pool.map(({ candidate: { id } }) => {
    const label = window.outcomes[id];
    const views = exactValue(checkpoint.get(id));
    return [id, {
      useful: label?.useful && inWindow(label.useful.recordedAt, cutoff, end) ? label.useful.value : null,
      imported: inWindow(label?.importedAt ?? null, cutoff, end),
      usedAsIdea: inWindow(label?.usedAsIdeaAt ?? null, cutoff, end),
      brokeOut: views !== null && label?.breakoutViews !== undefined ? views >= BigInt(label.breakoutViews) : null,
    }];
  }));
}

const divide = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;

/** Compare ten or fewer cards from the same frozen inbox pool. Outcomes enter only after selection. */
export function replayRanking(history: ReplayHistory, windows: readonly ReplayWindow[]) {
  const cutoffs = windows.map(window => {
    const cutoff = time(window.asOf);
    if (cutoff === null) throw new Error("Replay cutoff must be an ISO timestamp with a time zone");
    return { window, cutoff };
  });
  return cutoffs.sort((a, b) => compare(a.cutoff, b.cutoff)).map(({ window, cutoff }) => {
    const { pool, evidenceIds, patterns, mode, lists, coldStart, withEvidence } = rankWindow(history, window.asOf, cutoff);
    const labels = labelWindow(history, window, cutoff, pool);
    const poolLabels = [...labels.values()];
    const breakouts = poolLabels.filter(label => label.brokeOut === true).length;
    const coldStartPool = pool.filter(({ candidate }) => coldStart.has(candidate.id)).length;
    const measure = (rows: readonly ReplayCandidate[]) => {
      const picks = rows.map(({ candidate }) => labels.get(candidate.id)!);
      const rated = picks.filter(label => label.useful !== null).length;
      const useful = picks.filter(label => label.useful === true).length;
      const firstUseful = picks.findIndex(label => label.useful === true);
      const breakoutLabeled = picks.filter(label => label.brokeOut !== null).length;
      const breakoutHits = picks.filter(label => label.brokeOut === true).length;
      const usefulImports = picks.filter(label => label.useful === true && label.imported).length;
      const knownCreators = rows.flatMap(row => row.creator === null ? [] : [row.creator]);
      const coldStartPicks = rows.filter(({ candidate }) => coldStart.has(candidate.id)).length;
      return {
        ids: rows.map(row => row.candidate.id), shown: rows.length, rated, useful,
        usefulPerTen: divide(10 * useful, rated),
        firstUsefulSeconds: firstUseful < 0 ? null : (firstUseful + 1) * REPLAY_CARD_SECONDS,
        breakoutLabeled, breakoutHits, precision: divide(breakoutHits, breakoutLabeled),
        recall: divide(breakoutHits, breakouts), breakoutMisses: breakouts - breakoutHits,
        distinctCreators: new Set(knownCreators).size, picksWithKnownCreator: knownCreators.length,
        imports: picks.filter(label => label.imported).length,
        ideasUsed: picks.filter(label => label.usedAsIdea).length, usefulImports,
        callsPerUsefulImport: window.collectionCalls === null ? null : divide(window.collectionCalls, usefulImports),
        coldStartPicks, coldStartCoverage: divide(coldStartPicks, coldStartPool),
      };
    };
    return {
      asOf: window.asOf, mode, evidenceIds, patterns,
      eligible: pool.length, evidenceBacked: pool.filter(({ candidate }) => withEvidence.has(candidate.id)).length,
      rated: poolLabels.filter(label => label.useful !== null).length,
      breakoutLabeled: poolLabels.filter(label => label.brokeOut !== null).length,
      breakouts, coldStartPool, collectionCalls: window.collectionCalls,
      phase4: measure(lists.phase4), latest: measure(lists.latest), median: measure(lists.median),
    };
  });
}
