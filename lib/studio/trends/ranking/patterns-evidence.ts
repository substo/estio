import { createHash } from "node:crypto";
import { TRENDS_POST_FORMATS, type TrendsPostFormat } from "../contract";
import type { RankingEvidenceAccess, RankingEvidenceObservation } from "./evidence";
import { rankingTimestamp as time } from "./time";

export type KnownPatternFormat = Exclude<TrendsPostFormat, "unknown">;

/** Server-confirmed annotations for one currently authorized observation. */
export interface RankingPatternConfirmation {
  availableAt: string;
  usableUntil: string;
  market?: string;
  linkedCreatorId?: string;
}

export type PatternEvidence = {
  row: RankingEvidenceObservation;
  observed: bigint;
  available: bigint;
  published: bigint | null;
  expires: bigint;
};

export type PatternPost = {
  evidence: PatternEvidence;
  published: bigint;
  format: KnownPatternFormat;
  audience: string | null;
  market: string | null;
  partition: string;
  postId: string;
  creatorId: string | null;
  linkedCreatorId: string | null;
  phrases: string[];
  hashtags: string[];
  fingerprint: string | null;
  expires: bigint;
};

const FORMATS = new Set<string>(TRENDS_POST_FORMATS.filter(format => format !== "unknown"));

export function compare<T extends string | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function evidenceOrder(a: PatternEvidence, b: PatternEvidence): number {
  return compare(a.observed, b.observed) || compare(a.available, b.available)
    || a.row.observationId.length - b.row.observationId.length || compare(a.row.observationId, b.row.observationId);
}

export function normalizePatternPhrase(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function patternDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function preparePatternEvidence(
  row: RankingEvidenceObservation, access: Pick<RankingEvidenceAccess, "app" | "locationId">, asOf: bigint, validationAt: bigint,
): PatternEvidence | null {
  const permission = row.patternPermission;
  if (row.route !== "api_hosted" || row.provenance !== "scheduled_monitor" || !row.rankingEvidenceId
    || !permission || permission.app !== access.app || permission.locationId !== access.locationId
    || !/^[1-9]\d*$/.test(row.observationId)) return null;
  const observed = time(row.observedAt);
  const available = time(row.availableAt);
  const published = time(row.publishedAt);
  const consent = time(row.consentGrantedAt);
  if (observed === null || available === null || observed > available || available > asOf
    || consent === null || consent > observed || (published !== null && published > observed)) return null;
  const deadlines = [row.deleteBy, row.usableUntil, permission.usableUntil];
  if (row.connectionExpiresAt !== null) deadlines.push(row.connectionExpiresAt);
  let expires: bigint | undefined;
  for (const deadline of deadlines) {
    const at = time(deadline);
    if (at === null || at <= asOf || at <= validationAt) return null;
    if (expires === undefined || at < expires) expires = at;
  }
  return expires === undefined ? null : { row, observed, available, published, expires };
}

/** A counts-only or hidden latest observation can invalidate earlier membership. */
export function latestPatternEvidence(evidence: readonly PatternEvidence[], cutoff: bigint): PatternEvidence[] {
  const latest = new Map<string, PatternEvidence>();
  const observedMetrics = new Map<string, PatternEvidence>();
  const runKey = (item: PatternEvidence) => JSON.stringify([
    item.row.runId, item.row.contenderId, item.row.observedAt, item.row.availableAt,
  ]);
  for (const item of evidence) {
    if (item.available > cutoff) continue;
    const { row } = item;
    const key = JSON.stringify([row.platform, row.provider, row.scope, row.contenderId]);
    const prior = latest.get(key);
    if (!prior || evidenceOrder(item, prior) > 0) latest.set(key, item);
    if (row.state === "observed") {
      const key = runKey(item);
      const prior = observedMetrics.get(key);
      if (!prior || evidenceOrder(item, prior) > 0) observedMetrics.set(key, item);
    }
  }
  return [...latest.values()].map(item => observedMetrics.get(runKey(item)) ?? item).sort(evidenceOrder);
}

export function toPatternPost(
  evidence: PatternEvidence, cutoff: bigint, validationAt: bigint, confirmation?: RankingPatternConfirmation,
): PatternPost | null {
  const { row, published, observed, available } = evidence;
  const snapshot = row.metadataSnapshot;
  if (row.state !== "observed" || published === null || !row.externalPostId?.trim()
    || !row.format || !FORMATS.has(row.format) || !snapshot || snapshot.version !== 1) return null;
  const snapshotAt = time(snapshot.observedAt);
  const snapshotAvailable = time(snapshot.availableAt);
  const deleteBy = time(snapshot.deleteBy);
  const snapshotLimit = time(snapshot.usableUntil);
  if (snapshotAt === null || snapshotAvailable === null || snapshotAt < published || snapshotAt > observed
    || snapshotAvailable < snapshotAt || snapshotAvailable > available || snapshotAvailable > cutoff
    || deleteBy === null || snapshotLimit === null) return null;
  let expires = [evidence.expires, deleteBy, snapshotLimit].reduce((a, b) => a < b ? a : b);
  if (expires <= cutoff || expires <= validationAt) return null;

  const confirmedAt = time(confirmation?.availableAt);
  const confirmedUntil = time(confirmation?.usableUntil);
  const confirmed = confirmation && confirmedAt !== null && confirmedAt <= cutoff
    && confirmedUntil !== null && confirmedUntil > cutoff && confirmedUntil > validationAt;
  const market = confirmed && confirmation.market ? normalizePatternPhrase(confirmation.market) || null : null;
  const linkedCreatorId = confirmed && row.authorExternalId ? confirmation.linkedCreatorId?.trim() || null : null;
  if ((market || linkedCreatorId) && confirmedUntil !== null && confirmedUntil < expires) expires = confirmedUntil;

  const texts = [row.title ?? "", row.caption ?? ""];
  const phrases = texts.map(normalizePatternPhrase).filter(Boolean);
  const hashtags = texts.flatMap(text => [...text.normalize("NFKC").matchAll(
    /(?<![\p{L}\p{M}\p{N}_#])#([\p{L}\p{M}\p{N}_]{3,48})(?![\p{L}\p{M}\p{N}_])/gu,
  )].map(match => normalizePatternPhrase(match[1])));
  // Exact substantial text is a likely copy. Keep title and caption boundaries.
  const textParts = texts.map(normalizePatternPhrase);
  const text = textParts.join(" ").trim();
  const fingerprint = text.length >= 40 && text.split(" ").length >= 8 ? patternDigest(textParts) : null;
  const audience = row.audience ?? null;
  return {
    evidence, published, format: row.format as KnownPatternFormat, audience, market,
    partition: JSON.stringify([row.platform, row.provider, row.scope, audience, market]),
    postId: row.externalPostId, creatorId: row.authorExternalId?.trim() || null, linkedCreatorId,
    phrases, hashtags: [...new Set(hashtags)], fingerprint, expires,
  };
}

export function groupBy<T>(items: readonly T[], keyFor: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function postOrder(a: PatternPost, b: PatternPost): number {
  return compare(a.published, b.published) || compare(a.evidence.row.contenderId, b.evidence.row.contenderId);
}

/** Connect exact stable post IDs and probable full-text copies within the supplied partition. */
export function groupPatternCreatives(posts: readonly PatternPost[]): PatternPost[][] {
  const parents = posts.map((_, index) => index);
  const byKey = new Map<string, number>();
  function root(index: number) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  for (const [index, post] of posts.entries()) {
    const keys = ["post:" + post.postId];
    if (post.fingerprint) keys.push("text:" + post.format + ":" + post.fingerprint);
    for (const key of keys) {
      const match = byKey.get(key);
      if (match === undefined) byKey.set(key, index);
      else parents[root(index)] = root(match);
    }
  }
  return [...groupBy(posts.map((post, index) => ({ post, root: root(index) })), item => String(item.root)).values()]
    .map(group => group.map(item => item.post).sort(postOrder));
}

export function inPatternWindow(post: PatternPost, start: bigint, end: bigint): boolean {
  // Availability and publication both belong to the same rolling interval.
  return post.published > start && post.published <= end && post.evidence.available <= end;
}
