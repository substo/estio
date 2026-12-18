import { CHECKPOINT_HOURS, checkpointForAge, type CheckpointHours } from "../monitoring/planner";
import type { RankingEvidenceObservation } from "./evidence";

export const RANKING_SCORE_VERSION = "trends-score-v1";

export const RANKING_SCORE_THRESHOLDS = {
  maxPeers: 30,
  maxLookbackDays: 90,
  ageTolerancePercent: 15,
  provisionalPeers: 8,
  strongPeers: 15,
  breakoutLift: 2,
  breakoutPercentile: 90,
  risingPaceMultiple: 2,
  risingLift: 1.25,
  maxFreshHours: 24,
  // Initial pilot values. Change them with a new score version after replay on permitted data.
  minimumGains: {
    views: 100,
    plays: 100,
    reach: 100,
    likes: 10,
    reactions: 10,
    total_interactions: 10,
    comments: 5,
    shares: 5,
    saved: 5,
  },
} as const;

export interface RankingScoreOptions {
  asOf: string;
  /** Fixed for replay. Use the actual evidence validation time for a live decision. */
  evidenceValidationAt: string;
  maxLookbackDays?: number;
  /** Contender ID to a verified group in this scope. A bare ID is a pre-verified manual group. */
  creativeGroups?: ReadonlyMap<string, string | RankingCreativeGroup>;
}

export interface RankingCreativeGroup {
  id: string;
  /** All authorized observations used to establish this group membership. */
  observationIds: readonly string[];
}

export type RankingConfidence = "unavailable" | "cold_start" | "provisional" | "strong";
export type RankingStatus = "current" | "stale" | "hidden" | "unavailable";
export type RankingReason =
  | "hidden" | "unavailable" | "stale" | "imprecise" | "invalid_count"
  | "missing_time" | "missing_checkpoint" | "missed_checkpoint" | "backfill"
  | "missing_metadata" | "missing_history" | "insufficient_peers" | "insufficient_pairs"
  | "zero_median" | "small_absolute_gain" | "unsupported_metric" | "ratio_out_of_range"
  | "counter_reset" | "incomplete_interval" | "cohort_changed";

export interface RankingMetricGroup {
  platform: RankingEvidenceObservation["platform"];
  provider: RankingEvidenceObservation["provider"];
  channel: string;
  scope: RankingEvidenceObservation["scope"];
  format: RankingEvidenceObservation["format"];
  sponsored: boolean | null;
  audience: string | null;
  metric: string;
  definition: string;
}

export interface RankingObservationRef {
  observationId: string;
  contenderId: string;
  value: string | null;
  state: RankingEvidenceObservation["state"];
  precision: RankingEvidenceObservation["precision"];
  observedAt: string;
  availableAt: string;
  publishedAt: string | null;
  actualAgeSeconds: number | null;
  checkpointHours: CheckpointHours | null;
  isBackfill: boolean;
  deleteBy: string;
  usableUntil: string;
  connectionExpiresAt: string | null;
  metadataSnapshot: RankingEvidenceObservation["metadataSnapshot"];
  evidenceExpiresAt: string;
}

export interface RankingLift {
  group: RankingMetricGroup;
  observation: RankingObservationRef;
  numerator: string;
  median: string | null;
  /** Percentage of peer counts strictly below the candidate count. */
  percentile: number | null;
  /** Nearest-rank 90th percentile count, including ties. */
  p90: string | null;
  peerCount: number;
  comparators: RankingObservationRef[];
  lift: number | null;
  confidence: RankingConfidence;
  reasons: RankingReason[];
  breakout: boolean;
  sourceObservationIds: string[];
  evidenceExpiresAt: string;
}

export interface RankingInterval {
  start: RankingObservationRef;
  end: RankingObservationRef;
  gain: string;
  elapsedHours: number;
  pacePerHour: number | null;
  /** Includes both endpoints and all checked observations between them. */
  sourceObservationIds: string[];
  evidenceExpiresAt: string;
}

export interface RankingPace {
  interval: RankingInterval | null;
  previousInterval: RankingInterval | null;
  trend: "slowing" | "steady" | "accelerating" | "unknown";
  median: number | null;
  paceMultiple: number | null;
  peerCount: number;
  comparators: RankingInterval[];
  confidence: RankingConfidence;
  reasons: RankingReason[];
  rising: boolean;
  sourceObservationIds: string[];
  evidenceExpiresAt: string;
}

export interface RankingAssessment {
  version: typeof RANKING_SCORE_VERSION;
  asOf: string;
  evidenceValidationAt: string;
  contenderId: string;
  group: RankingMetricGroup;
  status: RankingStatus;
  reasons: RankingReason[];
  latest: RankingObservationRef;
  lastObserved: RankingObservationRef | null;
  /** Freshness cutoff from evidence. This does not indicate a scheduled check. */
  freshUntil: string | null;
  lift: RankingLift | null;
  historicalBreakout: RankingLift | null;
  pace: RankingPace | null;
  rising: boolean;
  strongPick: boolean;
  sourceObservationIds: string[];
  evidenceExpiresAt: string;
}

const MICROS_PER_SECOND = BigInt(1_000_000);
const HOUR = BigInt(3600) * MICROS_PER_SECOND;
const DAY = BigInt(24) * HOUR;
const THRESHOLDS = RANKING_SCORE_THRESHOLDS;
const BASE_KEYS = ["platform", "provider", "channel", "scope", "metric", "definition"] as const;

type Deadline = { at: bigint; iso: string };
type Point = {
  ref: RankingObservationRef;
  observed: bigint;
  available: bigint;
  published: bigint | null;
  age: bigint | null;
  expiry: Deadline;
  count: bigint | null;
  group: RankingMetricGroup;
  cohort: string;
  postId: string | null;
};
type Series = { id: string; points: Point[]; byCheckpoint: Map<string, Point[]> };
type CreativeIdentity = { id: string; points: Point[] };
type Peer = {
  series: Series;
  published: bigint;
  postId: string | null;
  creative: CreativeIdentity | undefined;
};
type ScoreContext = {
  peers: Peer[];
  lookback: bigint;
  creativeGroups: ReadonlyMap<string, CreativeIdentity>;
};
type Rate = { gain: bigint; elapsed: bigint };
type CheckedInterval = {
  result: RankingInterval | null;
  points: Point[];
  rate: Rate | null;
  reason: RankingReason | null;
};
type LiftResult = { lift: RankingLift; points: Point[]; numerator: bigint; medianTwice: bigint | null };
type PaceResult = { pace: RankingPace; points: Point[] };

function compare<T extends string | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Preserve the PostgreSQL microseconds that Date.parse drops. */
function timestamp(iso: string | null): bigint | null {
  if (iso === null) return null;
  const parts = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(iso);
  if (!parts) return null;
  const milliseconds = Date.parse(iso);
  if (!Number.isFinite(milliseconds)) return null;
  const fraction = parts[1] ?? "";
  return BigInt(milliseconds) * BigInt(1000) + BigInt(fraction.padEnd(6, "0").slice(3, 6));
}

function timestampText(at: bigint): string {
  const subMillisecond = ((at % BigInt(1000)) + BigInt(1000)) % BigInt(1000);
  const iso = new Date(Number((at - subMillisecond) / BigInt(1000))).toISOString();
  return subMillisecond === BigInt(0) ? iso : iso.replace("Z", String(subMillisecond).padStart(3, "0") + "Z");
}

function earliest(deadlines: readonly Deadline[]): Deadline {
  return deadlines.reduce((a, b) => compare(a.at, b.at) < 0
    || (a.at === b.at && compare(a.iso, b.iso) <= 0) ? a : b);
}

function expiryOf(points: readonly Point[]): string {
  return earliest(points.map(point => point.expiry)).iso;
}

function sourceIds(points: readonly Point[]): string[] {
  return [...new Set(points.map(point => point.ref.observationId))].sort(compareObservationId);
}

function compareObservationId(a: string, b: string): number {
  // IDs from the evidence reader are decimal PostgreSQL bigints.
  return a.length - b.length || compare(a, b);
}

function validCount(value: string | null): bigint | null {
  return value !== null && /^\d+(?:\.0+)?$/.test(value) ? BigInt(value.split(".")[0]) : null;
}

function checkpointKey(published: bigint, checkpoint: CheckpointHours): string {
  return published.toString() + "/" + checkpoint;
}

function withinAge(actual: bigint, target: bigint): boolean {
  const percent = BigInt(THRESHOLDS.ageTolerancePercent);
  return actual * BigInt(100) >= target * (BigInt(100) - percent) && actual * BigInt(100) <= target * (BigInt(100) + percent);
}

function preparePoint(row: RankingEvidenceObservation, asOf: bigint, validationAt: bigint): Point | null {
  const observed = timestamp(row.observedAt);
  const available = timestamp(row.availableAt);
  const published = timestamp(row.publishedAt);
  if (observed === null || available === null || available < observed || available > asOf
    || (published !== null && published > asOf)) return null;

  const snapshot = row.metadataSnapshot;
  const metadataObserved = timestamp(snapshot?.observedAt ?? null);
  const metadataAvailable = timestamp(snapshot?.availableAt ?? null);
  const metadata = snapshot?.version === 1 && metadataObserved !== null && metadataAvailable !== null
    && metadataObserved <= metadataAvailable && metadataAvailable <= available ? snapshot : null;

  const expiryInputs = [row.deleteBy, row.usableUntil];
  if (row.connectionExpiresAt !== null) expiryInputs.push(row.connectionExpiresAt);
  if (metadata) expiryInputs.push(metadata.deleteBy, metadata.usableUntil);
  const deadlines: Deadline[] = [];
  for (const iso of expiryInputs) {
    const at = timestamp(iso);
    if (at === null || at <= validationAt || at <= asOf) return null;
    deadlines.push({ at, iso });
  }
  const expiry = earliest(deadlines);

  const actualAge = published !== null && observed >= published ? observed - published : null;
  const age = actualAge !== null && Number(actualAge / MICROS_PER_SECOND) === row.ageSeconds ? actualAge : null;
  const planned = checkpointForAge(row.ageSeconds);
  const checkpoint = age !== null && planned !== null && planned === row.checkpointHours
    && withinAge(age, BigInt(planned) * HOUR) ? planned : null;
  const group: RankingMetricGroup = {
    platform: row.platform, provider: row.provider, channel: row.channel, scope: row.scope,
    metric: row.metric, definition: row.definition,
    format: metadata && row.format !== "unknown" ? row.format : null,
    sponsored: metadata ? row.sponsored : null,
    audience: metadata ? row.audience : null,
  };

  return {
    observed, available, published, age, expiry, group,
    cohort: JSON.stringify([group.format, group.sponsored, group.audience]),
    postId: row.externalPostId,
    count: row.state === "observed" && row.precision === "exact" ? validCount(row.value) : null,
    ref: {
      observationId: row.observationId, contenderId: row.contenderId,
      value: row.state === "observed" ? row.value : null, state: row.state, precision: row.precision,
      observedAt: row.observedAt, availableAt: row.availableAt, publishedAt: row.publishedAt,
      actualAgeSeconds: age === null ? null : Number(age) / Number(MICROS_PER_SECOND),
      checkpointHours: checkpoint, isBackfill: row.isBackfill,
      deleteBy: row.deleteBy, usableUntil: row.usableUntil, connectionExpiresAt: row.connectionExpiresAt,
      metadataSnapshot: metadata, evidenceExpiresAt: expiry.iso,
    },
  };
}

function pointOrder(a: Point, b: Point): number {
  return compare(a.observed, b.observed) || compare(a.available, b.available)
    || compareObservationId(a.ref.observationId, b.ref.observationId);
}

function buildSeries(points: Point[]): Series {
  const corrections = new Map<bigint, Point>();
  for (const point of points.sort(pointOrder)) corrections.set(point.observed, point);
  const series: Series = {
    id: points[0].ref.contenderId, points: [...corrections.values()], byCheckpoint: new Map(),
  };
  for (const point of series.points) {
    const checkpoint = point.ref.checkpointHours;
    if (point.published === null || checkpoint === null) continue;
    const key = checkpointKey(point.published, checkpoint);
    const matches = series.byCheckpoint.get(key) ?? [];
    matches.push(point);
    series.byCheckpoint.set(key, matches);
  }
  return series;
}

function pointIssue(point: Point): RankingReason | null {
  if (point.ref.state !== "observed") return point.ref.state;
  if (point.ref.precision !== "exact") return "imprecise";
  if (point.count === null) return "invalid_count";
  if (point.age === null) return "missing_time";
  if (point.ref.checkpointHours === null) return "missing_checkpoint";
  if (point.ref.isBackfill) return "backfill";
  return null;
}

function verifiedCreativeGroups(
  groups: RankingScoreOptions["creativeGroups"], observations: ReadonlyMap<string, Point>,
): Map<string, CreativeIdentity> {
  const verified = new Map<string, CreativeIdentity>();
  for (const [contenderId, group] of groups ?? []) {
    if (typeof group === "string") {
      if (group) verified.set(contenderId, { id: group, points: [] });
      continue;
    }
    const points = group.observationIds.map(id => observations.get(id));
    if (group.id && points.length && points.every(point => point !== undefined)) {
      verified.set(contenderId, { id: group.id, points });
    }
  }
  return verified;
}

function indexedPeers(series: Series[], creativeGroups: ScoreContext["creativeGroups"]): Peer[] {
  const peers = series.flatMap(history => {
    const publications = new Map<bigint, Peer>();
    for (const point of history.points) {
      if (point.published === null || pointIssue(point) !== null) continue;
      publications.set(point.published, {
        series: history, published: point.published, postId: point.postId,
        creative: creativeGroups.get(history.id),
      });
    }
    return [...publications.values()];
  });
  return peers.sort((a, b) => compare(a.published, b.published) || compare(b.series.id, a.series.id));
}

function precedingIndex(peers: Peer[], published: bigint): number {
  let lo = 0;
  let hi = peers.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (peers[mid].published < published) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function comparablePeers<T>(
  target: Point, context: ScoreContext, select: (peer: Peer) => T | null,
): { matches: T[]; creativeEvidence: Point[] } {
  const matches: T[] = [];
  const creativeEvidence: Point[] = [];
  if (target.published === null) return { matches, creativeEvidence };
  const contenders = new Set([target.ref.contenderId]);
  const postIds = new Set(target.postId === null ? [] : [target.postId]);
  const creative = context.creativeGroups.get(target.ref.contenderId);
  const creatives = new Map(creative === undefined ? [] : [[creative.id, creative.points]]);
  const earliestPublication = target.published - context.lookback;
  for (let i = precedingIndex(context.peers, target.published); i >= 0 && matches.length < THRESHOLDS.maxPeers; i--) {
    const peer = context.peers[i];
    if (peer.published < earliestPublication) break;
    if (contenders.has(peer.series.id) || (peer.postId !== null && postIds.has(peer.postId))) continue;
    const selected = select(peer);
    if (selected === null) continue;
    if (peer.creative) {
      const alreadySeen = creatives.get(peer.creative.id);
      if (alreadySeen) {
        creativeEvidence.push(...alreadySeen, ...peer.creative.points);
        continue;
      }
      creatives.set(peer.creative.id, peer.creative.points);
    }
    matches.push(selected);
    contenders.add(peer.series.id);
    if (peer.postId !== null) postIds.add(peer.postId);
  }
  return { matches, creativeEvidence };
}

function absolute(value: bigint): bigint {
  return value < BigInt(0) ? -value : value;
}

function closestPoint(peer: Peer, target: Point): Point | null {
  if (target.ref.checkpointHours === null || target.age === null) return null;
  const matches = peer.series.byCheckpoint.get(checkpointKey(peer.published, target.ref.checkpointHours)) ?? [];
  const targetAge = target.age;
  // Resolve the nearest measurement before checking its state. A hidden measurement cannot be skipped
  // in favor of a slightly more distant visible measurement for the same checkpoint.
  const closest = matches.filter(point => point.age !== null && withinAge(point.age, targetAge))
    .sort((a, b) => compare(absolute(a.age! - targetAge), absolute(b.age! - targetAge)) || pointOrder(b, a))[0];
  return closest && closest.cohort === target.cohort && pointIssue(closest) === null ? closest : null;
}

function hasComparableFormat(point: Point): boolean {
  return point.group.format !== null;
}

function confidenceFor(count: number, target: Point): RankingConfidence {
  if (count < THRESHOLDS.provisionalPeers) return "cold_start";
  return count >= THRESHOLDS.strongPeers && hasComparableFormat(target) ? "strong" : "provisional";
}

function minimumGain(group: RankingMetricGroup): bigint | null {
  const metric = group.platform === "instagram" && group.metric.startsWith("insights_")
    ? group.metric.slice("insights_".length)
    : group.metric;
  const floors = THRESHOLDS.minimumGains;
  return Object.hasOwn(floors, metric) ? BigInt(floors[metric as keyof typeof floors]) : null;
}

function ratio(numerator: bigint, denominator: bigint): number | null {
  const top = Number(numerator);
  const bottom = Number(denominator);
  if (Number.isFinite(top) && Number.isFinite(bottom)) {
    const result = top / bottom;
    return Number.isFinite(result) ? result : null;
  }
  // Keep the display ratio usable even when the exact integers overflow Number.
  const topDigits = numerator.toString();
  const bottomDigits = denominator.toString();
  const topPrefix = topDigits.slice(0, 17);
  const bottomPrefix = bottomDigits.slice(0, 17);
  const exponent = (topDigits.length - topPrefix.length) - (bottomDigits.length - bottomPrefix.length);
  const [coefficient, power] = (Number(topPrefix) / Number(bottomPrefix)).toExponential().split("e");
  const result = Number(`${coefficient}e${Number(power) + exponent}`);
  return Number.isFinite(result) ? result : null;
}

function twiceMedian(values: bigint[]): bigint | null {
  if (!values.length) return null;
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] * BigInt(2) : values[mid - 1] + values[mid];
}

function decimalHalf(twice: bigint): string {
  return String(twice / BigInt(2)) + (twice % BigInt(2) ? ".5" : "");
}

function assessLift(target: Point, context: ScoreContext): LiftResult | null {
  const numerator = target.count;
  if (numerator === null || pointIssue(target) !== null) return null;
  const { matches: peers, creativeEvidence } = comparablePeers(target, context, peer => closestPoint(peer, target));
  const points = [target, ...peers, ...creativeEvidence];
  const values = peers.map(peer => peer.count!).sort(compare);
  const peerCount = values.length;
  const median = twiceMedian(values);
  const p90 = values[Math.ceil(peerCount * THRESHOLDS.breakoutPercentile / 100) - 1] ?? null;
  const confidence = confidenceFor(peerCount, target);
  const reasons: RankingReason[] = [];
  if (!hasComparableFormat(target)) reasons.push("missing_metadata");
  if (peerCount < THRESHOLDS.provisionalPeers) reasons.push(peerCount ? "insufficient_peers" : "missing_history");
  const floor = minimumGain(target.group);
  if (floor === null) reasons.push("unsupported_metric");

  let lift: number | null = null;
  let breakout = false;
  if (median === BigInt(0)) reasons.push("zero_median");
  if (median !== null && median > BigInt(0) && floor !== null && peerCount >= THRESHOLDS.provisionalPeers) {
    const aboveMedian = BigInt(2) * numerator - median;
    if (median < BigInt(2) * floor && aboveMedian < BigInt(2) * floor) reasons.push("small_absolute_gain");
    else {
      lift = ratio(BigInt(2) * numerator, median);
      if (lift === null) reasons.push("ratio_out_of_range");
      breakout = lift !== null && p90 !== null
        && BigInt(2) * numerator >= BigInt(THRESHOLDS.breakoutLift) * median && numerator > p90;
    }
  }

  return {
    points, numerator, medianTwice: median,
    lift: {
      group: target.group, observation: target.ref, numerator: String(numerator),
      median: median === null ? null : decimalHalf(median),
      percentile: peerCount ? 100 * values.filter(value => value < numerator).length / peerCount : null,
      p90: p90?.toString() ?? null, peerCount, comparators: peers.map(peer => peer.ref),
      confidence: lift === null && confidence !== "cold_start" ? "unavailable" : confidence,
      reasons, lift, breakout, sourceObservationIds: sourceIds(points), evidenceExpiresAt: expiryOf(points),
    },
  };
}

function priorCheckpoint(checkpoint: CheckpointHours): CheckpointHours | null {
  return CHECKPOINT_HOURS[CHECKPOINT_HOURS.indexOf(checkpoint) - 1] ?? null;
}

function ownStart(series: Series, end: Point): Point | null {
  const checkpoint = end.ref.checkpointHours === null ? null : priorCheckpoint(end.ref.checkpointHours);
  if (checkpoint === null || end.published === null) return null;
  const matches = series.byCheckpoint.get(checkpointKey(end.published, checkpoint)) ?? [];
  const center = BigInt(checkpoint) * HOUR;
  return [...matches].sort((a, b) => compare(absolute(a.age! - center), absolute(b.age! - center)) || pointOrder(b, a))[0] ?? null;
}

function checkInterval(series: Series, start: Point | null, end: Point): CheckedInterval {
  if (start === null || start.observed >= end.observed) {
    const reason = end.ref.checkpointHours === CHECKPOINT_HOURS[0] ? "missing_history" : "missed_checkpoint";
    return { result: null, points: [end], rate: null, reason };
  }
  const points = series.points.filter(point => point.observed >= start.observed && point.observed <= end.observed);
  const endpointIssue = pointIssue(start) ?? pointIssue(end);
  if (endpointIssue) return { result: null, points: [start, end], rate: null, reason: endpointIssue };
  if (start.cohort !== end.cohort) return { result: null, points: [start, end], rate: null, reason: "cohort_changed" };
  let lastCount = start.count!;
  let incomplete = false;
  for (const point of points) {
    if (point.count === null) {
      incomplete = true;
      continue;
    }
    if (point.count < lastCount) return { result: null, points, rate: null, reason: "counter_reset" };
    lastCount = point.count;
  }
  if (incomplete) return { result: null, points, rate: null, reason: "incomplete_interval" };

  const rate = { gain: end.count! - start.count!, elapsed: end.observed - start.observed };
  return {
    points, rate, reason: null,
    result: {
      start: start.ref, end: end.ref, gain: String(rate.gain), elapsedHours: Number(rate.elapsed) / Number(HOUR),
      pacePerHour: ratio(rate.gain * HOUR, rate.elapsed),
      sourceObservationIds: sourceIds(points), evidenceExpiresAt: expiryOf(points),
    },
  };
}

function compareRates(a: Rate, b: Rate): number {
  return compare(a.gain * b.elapsed, b.gain * a.elapsed);
}

function medianRate(rates: Rate[]): Rate | null {
  if (!rates.length) return null;
  const sorted = rates.sort(compareRates);
  const high = sorted[Math.floor(sorted.length / 2)];
  if (sorted.length % 2) return high;
  const low = sorted[sorted.length / 2 - 1];
  return { gain: low.gain * high.elapsed + high.gain * low.elapsed, elapsed: BigInt(2) * low.elapsed * high.elapsed };
}

function assessPace(series: Series, target: Point, lift: LiftResult, context: ScoreContext): PaceResult {
  const start = ownStart(series, target);
  const interval = checkInterval(series, start, target);
  const points = [...interval.points];
  const reasons: RankingReason[] = [];
  let previous: CheckedInterval | null = null;
  let trend: RankingPace["trend"] = "unknown";
  let peers: CheckedInterval[] = [];
  let median: Rate | null = null;
  let paceMultiple: number | null = null;
  let rising = false;
  let confidence: RankingConfidence = "unavailable";

  if (!interval.rate || !start) {
    if (interval.reason !== null) reasons.push(interval.reason);
  } else {
    previous = checkInterval(series, ownStart(series, start), start);
    points.push(...previous.points);
    if (previous.rate) {
      const change = compareRates(interval.rate, previous.rate);
      trend = change < 0 ? "slowing" : change > 0 ? "accelerating" : "steady";
    }
    const comparison = comparablePeers(target, context, peer => {
      const end = closestPoint(peer, target);
      const peerStart = closestPoint(peer, start);
      if (!end || !peerStart) return null;
      const pair = checkInterval(peer.series, peerStart, end);
      return pair.result ? pair : null;
    });
    peers = comparison.matches;
    points.push(...comparison.creativeEvidence);
    for (const peer of peers) points.push(...peer.points);
    median = medianRate(peers.map(peer => peer.rate!));
    confidence = confidenceFor(peers.length, target);
    if (!hasComparableFormat(target)) reasons.push("missing_metadata");
    if (peers.length < THRESHOLDS.provisionalPeers) reasons.push("insufficient_pairs");
    if (median?.gain === BigInt(0)) reasons.push("zero_median");
    const floor = minimumGain(target.group);
    if (floor === null) reasons.push("unsupported_metric");

    if (median && median.gain > BigInt(0) && floor !== null && peers.length >= THRESHOLDS.provisionalPeers) {
      const actual = interval.rate.gain * median.elapsed;
      const normal = median.gain * interval.rate.elapsed;
      const absoluteFloor = floor * median.elapsed;
      if (normal < absoluteFloor && actual - normal < absoluteFloor) reasons.push("small_absolute_gain");
      else {
        paceMultiple = ratio(actual, normal);
        if (paceMultiple === null) reasons.push("ratio_out_of_range");
        const liftMeetsThreshold = lift.medianTwice !== null
          && BigInt(200) * lift.numerator >= BigInt(THRESHOLDS.risingLift * 100) * lift.medianTwice;
        rising = paceMultiple !== null && actual >= BigInt(THRESHOLDS.risingPaceMultiple) * normal
          && lift.lift.lift !== null && liftMeetsThreshold;
      }
    }
    if (paceMultiple === null && confidence !== "cold_start") confidence = "unavailable";
  }

  return {
    points,
    pace: {
      interval: interval.result, previousInterval: previous?.result ?? null, trend,
      median: median ? ratio(median.gain * HOUR, median.elapsed) : null,
      paceMultiple, peerCount: peers.length, comparators: peers.map(peer => peer.result!),
      confidence, reasons, rising, sourceObservationIds: sourceIds(points), evidenceExpiresAt: expiryOf(points),
    },
  };
}

function freshness(target: Point, asOf: bigint): { deadline: bigint | null; missed: boolean; stale: boolean } {
  if (target.age === null || target.published === null) return { deadline: null, missed: false, stale: false };
  const maxFresh = target.observed + BigInt(THRESHOLDS.maxFreshHours) * HOUR;
  const next = CHECKPOINT_HOURS.find(checkpoint => {
    if (target.ref.checkpointHours !== null) return checkpoint > target.ref.checkpointHours;
    return target.age! <= BigInt(checkpoint) * HOUR * (BigInt(100) + BigInt(THRESHOLDS.ageTolerancePercent)) / BigInt(100);
  });
  const nextWindowEnd = next === undefined ? null
    : target.published + BigInt(next) * HOUR * (BigInt(100) + BigInt(THRESHOLDS.ageTolerancePercent)) / BigInt(100);
  const deadline = nextWindowEnd !== null && nextWindowEnd < maxFresh ? nextWindowEnd : maxFresh;
  return { deadline, missed: nextWindowEnd !== null && nextWindowEnd < asOf, stale: deadline < asOf };
}

function assessSeries(series: Series, context: ScoreContext, asOf: bigint, options: RankingScoreOptions): RankingAssessment {
  const latest = series.points[series.points.length - 1];
  const lastObserved = series.points.findLast(point => point.ref.state === "observed") ?? null;
  const { deadline, missed, stale } = freshness(latest, asOf);
  const status = latest.ref.state !== "observed" ? latest.ref.state : stale ? "stale" : "current";
  const issue = pointIssue(latest);
  const reasons: RankingReason[] = [];
  if (status !== "current") reasons.push(status);
  if (issue && !reasons.includes(issue)) reasons.push(issue);
  if (missed) reasons.push("missed_checkpoint");

  const lift = status === "current" ? assessLift(latest, context) : null;
  const pace = lift ? assessPace(series, latest, lift, context) : null;
  let historicalBreakout: LiftResult | null = lift?.lift.breakout ? lift : null;
  if (!historicalBreakout || historicalBreakout.lift.confidence !== "strong") {
    for (let i = series.points.length - 1; i >= 0; i--) {
      const point = series.points[i];
      if (point === latest && lift) continue;
      const historical = assessLift(point, context);
      if (!historical?.lift.breakout) continue;
      historicalBreakout ??= historical;
      if (historical.lift.confidence === "strong") {
        historicalBreakout = historical;
        break;
      }
    }
  }

  const sameCohort = historicalBreakout?.points[0].cohort === latest.cohort;
  const rising = pace?.pace.rising ?? false;
  const strongPick = lift?.lift.confidence === "strong" && (
    (sameCohort && historicalBreakout?.lift.confidence === "strong")
    || (rising && pace?.pace.confidence === "strong")
  );
  const points = [
    latest, ...(lastObserved ? [lastObserved] : []),
    ...(lift?.points ?? []), ...(historicalBreakout?.points ?? []), ...(pace?.points ?? []),
  ];

  return {
    version: RANKING_SCORE_VERSION, asOf: options.asOf, evidenceValidationAt: options.evidenceValidationAt,
    contenderId: series.id, group: latest.group, status, reasons, latest: latest.ref,
    lastObserved: lastObserved?.ref ?? null, freshUntil: deadline === null ? null : timestampText(deadline),
    lift: lift?.lift ?? null, historicalBreakout: historicalBreakout?.lift ?? null, pace: pace?.pace ?? null,
    rising, strongPick: Boolean(strongPick), sourceObservationIds: sourceIds(points), evidenceExpiresAt: expiryOf(points),
  };
}

/** Score authorized observations only. Each provider metric stream uses its latest eligible cohort. */
export function scoreRankingEvidence(
  observations: readonly RankingEvidenceObservation[], options: RankingScoreOptions,
): RankingAssessment[] {
  const asOf = timestamp(options.asOf);
  const validationAt = timestamp(options.evidenceValidationAt);
  const days = options.maxLookbackDays ?? THRESHOLDS.maxLookbackDays;
  if (asOf === null || validationAt === null || !Number.isFinite(days) || days < 0) return [];
  const lookback = BigInt(Math.floor(Math.min(THRESHOLDS.maxLookbackDays, days) * Number(DAY)));

  const groups = new Map<string, Map<string, Point[]>>();
  for (const row of observations) {
    const point = preparePoint(row, asOf, validationAt);
    if (!point) continue;
    const key = JSON.stringify(BASE_KEYS.map(field => row[field]));
    const group = groups.get(key) ?? new Map<string, Point[]>();
    const points = group.get(row.contenderId) ?? [];
    points.push(point);
    group.set(row.contenderId, points);
    groups.set(key, group);
  }

  const orderedSeries = [...groups].sort(([a], [b]) => compare(a, b)).map(([, byContender]) =>
    [...byContender].sort(([a], [b]) => compare(a, b)).map(([, points]) => buildSeries(points)),
  );
  const groupEvidence = new Map<string, Point>();
  if (options.creativeGroups?.size) {
    for (const series of orderedSeries.flat()) {
      for (const point of series.points) groupEvidence.set(point.ref.observationId, point);
    }
  }
  const creativeGroups = verifiedCreativeGroups(options.creativeGroups, groupEvidence);
  return orderedSeries.flatMap(series => {
    const peers = indexedPeers(series, creativeGroups);
    const context = { peers, lookback, creativeGroups };
    return series.map(history => assessSeries(history, context, asOf, options));
  });
}
