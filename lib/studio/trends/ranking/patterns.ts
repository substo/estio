import type { RankingEvidenceAccess, RankingEvidenceObservation } from "./evidence";
import {
  compare, groupBy, groupPatternCreatives, inPatternWindow, latestPatternEvidence, normalizePatternPhrase,
  patternDigest, postOrder, preparePatternEvidence, toPatternPost, type KnownPatternFormat, type PatternPost, type RankingPatternConfirmation,
} from "./patterns-evidence";
import type { RankingCreativeGroup } from "./score";
import { rankingTimestamp as time, rankingTimestampText as timeText } from "./time";

export type { RankingPatternConfirmation } from "./patterns-evidence";

export const RANKING_PATTERN_VERSION = "trends-pattern-v1";
export const RANKING_PATTERN_THRESHOLDS = {
  windowHours: 72,
  priorWindows: 4,
  minIndependentCreators: 3,
  minStablePanelCreators: 3,
  minStablePanelCoveragePercent: 60,
  minPositivePriorWindows: 2,
  minShareMultiple: 2,
  creativeLookbackDays: 90,
} as const;

const HOUR = BigInt(3_600_000_000);
const RULES = RANKING_PATTERN_THRESHOLDS;
const WINDOW = BigInt(RULES.windowHours) * HOUR;

/** Alias definitions and confirmations are resolved on the server for this Location. */
export interface RankingPatternTopic {
  id: string;
  label: string;
  phrases: readonly string[];
}

export interface RankingPatternRules {
  topics?: readonly RankingPatternTopic[];
  confirmations?: ReadonlyMap<string, RankingPatternConfirmation>;
  excludedTopics?: readonly string[];
}

/** A member's decision about one post in the event they opened. */
export interface RankingPatternSplit {
  patternId: string;
  contenderId: string;
  asOf: string;
  decidedAt: string;
}

export interface RankingPatternOptions extends RankingPatternRules {
  access: Pick<RankingEvidenceAccess, "app" | "locationId">;
  asOf: string;
  evidenceValidationAt: string;
  splits?: readonly RankingPatternSplit[];
}

export type RankingPatternReason =
  | "share_increased" | "insufficient_creators" | "insufficient_panel_coverage"
  | "zero_baseline" | "sparse_baseline" | "insufficient_panel_support" | "below_share_threshold";

export interface RankingPatternPost {
  contenderId: string;
  observationId: string;
  publishedAt: string;
  countsTowardCreatorTotal: boolean;
}

export interface RankingPatternWindow {
  startExclusive: string;
  endInclusive: string;
  activeCreators: number;
  panelCreatorsUsingPattern: number;
}

export interface RankingPattern {
  /** The event reference is this ID together with window.endInclusive. */
  id: string;
  version: typeof RANKING_PATTERN_VERSION;
  topic: string;
  platform: RankingEvidenceObservation["platform"];
  scope: RankingEvidenceObservation["scope"];
  audience: string | null;
  format: KnownPatternFormat;
  market: string | null;
  kind: "trend" | "new_pattern" | "not_qualified";
  reason: RankingPatternReason;
  window: RankingPatternWindow;
  /** Oldest to newest, with the current window last. */
  coverage: {
    windows: RankingPatternWindow[];
    stablePanelCreators: number;
    currentPanelCoverage: number;
  };
  creatorCount: number;
  posts: RankingPatternPost[];
  currentPanelShare: number | null;
  baselinePanelShare: number | null;
  shareMultiple: number | null;
  evidenceObservationIds: string[];
  evidenceExpiresAt: string;
  creatorIdentity: "provider_accounts" | "provider_accounts_and_confirmed_links";
  duplicateDetection: "stable_post_ids_and_likely_text_copies";
}

export interface RankingPatternEvaluation {
  /** Displayable trends and new patterns. */
  patterns: RankingPattern[];
  /** Includes candidates that fail the rules, for evaluation and replay. */
  evaluations: RankingPattern[];
  /** Server-side only. Supplied to the scorer or used for one creative per pick. */
  creativeGroups: ReadonlyMap<string, RankingCreativeGroup>;
}

type Topic = { id: string; label: string };
type Lane = { posts: PatternPost[]; creators: Map<string, string>; creatives: Map<PatternPost, string> };
type Rule = Topic & { phrases: string[] };

const deadline = (posts: readonly PatternPost[]) =>
  posts.map(post => post.expires).reduce((a, b) => a < b ? a : b);
const laneKey = (post: PatternPost) => JSON.stringify([post.partition, post.format]);
const contenderIdOf = (post: PatternPost) => post.evidence.row.contenderId;

function topicRules(topics: readonly RankingPatternTopic[]): Rule[] {
  return topics.map(topic => ({
    id: "topic:" + topic.id, label: topic.label,
    phrases: [...new Set([topic.label, ...topic.phrases].map(normalizePatternPhrase).filter(Boolean))],
  }));
}

function topicsFor(post: PatternPost, rules: readonly Rule[]): Topic[] {
  const matches = rules.filter(rule => rule.phrases.some(phrase =>
    post.phrases.some(text => (" " + text + " ").includes(" " + phrase + " ")) || post.hashtags.includes(phrase),
  ));
  const explicitAliases = new Set(matches.flatMap(rule => rule.phrases));
  return [...matches, ...post.hashtags.filter(tag => !explicitAliases.has(tag)).map(tag => ({
    id: "tag:" + tag, label: "#" + tag.replaceAll(" ", "_"),
  }))];
}

function makeLane(posts: PatternPost[]): Lane {
  const byCreator = groupBy(posts.filter(post => post.creatorId !== null), post => post.creatorId!);
  const creators = new Map<string, string>();
  for (const [id, authorPosts] of byCreator) {
    const links = [...new Set(authorPosts.flatMap(post => post.linkedCreatorId ? [post.linkedCreatorId] : []))];
    // Conflicting curated links cannot establish independent identity.
    if (links.length < 2) creators.set(id, links.length ? "linked:" + links[0] : "provider:" + id);
  }
  const creatives = new Map<PatternPost, string>();
  for (const group of groupPatternCreatives(posts)) {
    const id = contenderIdOf(group[0]);
    for (const post of group) creatives.set(post, id);
  }
  return { posts, creators, creatives };
}

function creatorFor(post: PatternPost, lane: Lane): string | undefined {
  return post.creatorId === null ? undefined : lane.creators.get(post.creatorId);
}

function activeCreators(lane: Lane): Set<string> {
  const active = lane.posts.filter(post => post.phrases.length).flatMap(post => creatorFor(post, lane) ?? []);
  return new Set(active);
}

/** Match distinct provider creators to distinct creatives. Alternating paths avoid an order-dependent undercount. */
function independentPosts(posts: PatternPost[], lane: Lane, panel?: ReadonlySet<string>): Set<PatternPost> {
  const eligible = posts.filter(post => {
    const creator = creatorFor(post, lane);
    return creator !== undefined && (!panel || panel.has(creator));
  }).sort(postOrder);
  const byCreator = groupBy(eligible, post => creatorFor(post, lane)!);
  const byCreative = new Map<string, PatternPost>();
  for (const creator of [...byCreator.keys()].sort(compare)) {
    const queue = [creator];
    const reached = new Map<string, PatternPost>();
    const incoming = new Map<string, string>();
    const visited = new Set(queue);
    search: for (let cursor = 0; cursor < queue.length; cursor++) {
      for (const post of byCreator.get(queue[cursor]) ?? []) {
        let creative = lane.creatives.get(post)!;
        if (reached.has(creative)) continue;
        reached.set(creative, post);
        const occupied = byCreative.get(creative);
        if (!occupied) {
          // Reassign along the path from the unused creative to the new creator.
          for (;;) {
            const next = reached.get(creative)!;
            byCreative.set(creative, next);
            const previous = incoming.get(creatorFor(next, lane)!);
            if (!previous) break;
            creative = previous;
          }
          break search;
        }
        const owner = creatorFor(occupied, lane)!;
        if (!visited.has(owner)) {
          visited.add(owner);
          queue.push(owner);
          incoming.set(owner, creative);
        }
      }
    }
  }
  return new Set(byCreative.values());
}

function splitIndex(splits: readonly RankingPatternSplit[], asOf: bigint): Map<string, bigint[]> {
  const index = new Map<string, bigint[]>();
  for (const split of splits) {
    const decided = time(split.decidedAt);
    const eventEnd = time(split.asOf);
    if (decided === null || eventEnd === null || eventEnd > decided || decided > asOf) continue;
    const key = JSON.stringify([split.patternId, split.contenderId]);
    const events = index.get(key);
    if (events) events.push(eventEnd);
    else index.set(key, [eventEnd]);
  }
  return index;
}

function isSplit(index: Map<string, bigint[]>, id: string, post: PatternPost): boolean {
  const events = index.get(JSON.stringify([id, contenderIdOf(post)]));
  return events?.some(end => post.published > end - WINDOW && post.published <= end) ?? false;
}

function classify(creatorCount: number, panelSize: number, activeCount: number, current: number, prior: number[]): {
  kind: RankingPattern["kind"]; reason: RankingPatternReason; shareMultiple: number | null;
} {
  const baseline = prior.reduce((total, count) => total + count, 0);
  const answer = (kind: RankingPattern["kind"], reason: RankingPatternReason, shareMultiple: number | null = null) =>
    ({ kind, reason, shareMultiple });
  if (creatorCount < RULES.minIndependentCreators) return answer("not_qualified", "insufficient_creators");
  if (panelSize < RULES.minStablePanelCreators || panelSize * 100 < RULES.minStablePanelCoveragePercent * activeCount) {
    return answer("new_pattern", "insufficient_panel_coverage");
  }
  if (baseline === 0) return answer("new_pattern", "zero_baseline");
  if (prior.filter(count => count > 0).length < RULES.minPositivePriorWindows) return answer("new_pattern", "sparse_baseline");
  if (current < RULES.minIndependentCreators) return answer("not_qualified", "insufficient_panel_support");
  const multiple = (current * RULES.priorWindows) / baseline;
  return current * RULES.priorWindows >= baseline * RULES.minShareMultiple
    ? answer("trend", "share_increased", multiple)
    : answer("not_qualified", "below_share_threshold", multiple);
}

function buildCreativeMap(posts: PatternPost[], tenant: RankingPatternOptions["access"]): Map<string, RankingCreativeGroup> {
  const partitions = groupBy(posts, post => post.partition);
  const contenders = groupBy(posts, contenderIdOf);
  const result = new Map<string, RankingCreativeGroup>();
  for (const [partition, candidates] of partitions) {
    for (const group of groupPatternCreatives(candidates)) {
      if (group.length < 2) continue;
      const members = group.map(contenderIdOf).sort(compare);
      const identity = {
        id: patternDigest([RANKING_PATTERN_VERSION, "creative", tenant.app, tenant.locationId, partition, members]),
        observationIds: group.map(post => post.evidence.row.observationId),
        usableUntil: timeText(deadline(group)),
      };
      // The score input map has one key per contender. Omit ambiguous multi-scope memberships.
      for (const member of members) if (contenders.get(member)?.length === 1) result.set(member, identity);
    }
  }
  return result;
}

/** Pass one Location's complete authorized ranking evidence with includePatterns enabled. */
export function evaluateRankingPatterns(
  observations: readonly RankingEvidenceObservation[], options: RankingPatternOptions,
): RankingPatternEvaluation {
  const asOf = time(options.asOf);
  const validationAt = time(options.evidenceValidationAt);
  const result: RankingPatternEvaluation = { patterns: [], evaluations: [], creativeGroups: new Map() };
  if (asOf === null || validationAt === null) return result;
  const expiryCutoff = asOf > validationAt ? asOf : validationAt;
  const evidence = observations.flatMap(row => preparePatternEvidence(row, options.access, asOf, validationAt) ?? []);
  const postsAt = (end: bigint) => latestPatternEvidence(evidence, end).flatMap(item =>
    toPatternPost(item, end, expiryCutoff, options.confirmations?.get(item.row.observationId)) ?? [],
  );
  const currentPosts = postsAt(asOf);
  result.creativeGroups = buildCreativeMap(currentPosts.filter(post =>
    post.published > asOf - BigInt(RULES.creativeLookbackDays * 24) * HOUR,
  ), options.access);

  const windows = Array.from({ length: RULES.priorWindows + 1 }, (_, index) => {
    const end = asOf - BigInt(RULES.priorWindows - index) * WINDOW;
    const start = end - WINDOW;
    const posts = (end === asOf ? currentPosts : postsAt(end)).filter(post => inPatternWindow(post, start, end));
    return { start, end, lanes: groupBy(posts, laneKey) };
  });
  const current = windows[RULES.priorWindows];
  const rules = topicRules(options.topics ?? []);
  const exclusions = new Set((options.excludedTopics ?? []).map(normalizePatternPhrase));
  for (const rule of rules) {
    if (exclusions.has(normalizePatternPhrase(rule.label))) for (const phrase of rule.phrases) exclusions.add(phrase);
  }
  const splits = windows.map(window => splitIndex(options.splits ?? [], window.end));

  // Use any still-permitted observation in the comparison span as a conservative cache fence.
  // This includes observations that suppress or correct an earlier matching snapshot.
  const evidenceExpiry = evidence.reduce<bigint | null>((earliest, item) =>
    item.observed > windows[0].start && (earliest === null || item.expires < earliest) ? item.expires : earliest, null);
  for (const [key, currentLane] of current.lanes) {
    const lanes = windows.map(window => makeLane(window.lanes.get(key) ?? []));
    const active = lanes.map(activeCreators);
    const currentActive = active[RULES.priorWindows];
    const panel = new Set([...currentActive].filter(creator => active.every(window => window.has(creator))));
    const [example] = currentLane;
    const partition = example.partition;
    const matching = lanes.map(lane => groupBy(lane.posts.flatMap(post =>
      topicsFor(post, rules).filter(topic => !exclusions.has(normalizePatternPhrase(topic.label))).map(topic => ({ post, topic })),
    ), entry => entry.topic.id));
    const comparisonPosts = lanes.flatMap(lane => lane.posts);
    const laneExpiry = deadline(comparisonPosts);
    const expires = evidenceExpiry !== null && evidenceExpiry < laneExpiry ? evidenceExpiry : laneExpiry;
    const proof = [...new Set(comparisonPosts.map(post => post.evidence.row.observationId))].sort(compare);
    for (const [{ topic }] of matching[RULES.priorWindows].values()) {
      const id = patternDigest([RANKING_PATTERN_VERSION, options.access.app, options.access.locationId, partition, example.format, topic.id]);
      const matches = matching.map((groups, index) => (groups.get(topic.id) ?? []).map(item => item.post)
        .filter(post => !isSplit(splits[index], id, post)));
      const recent = matches[RULES.priorWindows];
      if (!recent.length) continue;
      const support = independentPosts(recent, lanes[RULES.priorWindows]);
      const usingPattern = matches.map((posts, index) => independentPosts(posts, lanes[index], panel).size);
      const priorCounts = usingPattern.slice(0, -1);
      const currentCount = usingPattern[RULES.priorWindows];
      const decision = classify(support.size, panel.size, currentActive.size, currentCount, priorCounts);
      const coverageWindows = windows.map(({ start, end }, index) => ({
        startExclusive: timeText(start), endInclusive: timeText(end),
        activeCreators: active[index].size, panelCreatorsUsingPattern: usingPattern[index],
      }));
      result.evaluations.push({
        ...decision, id, version: RANKING_PATTERN_VERSION, topic: topic.label,
        platform: example.evidence.row.platform, scope: example.evidence.row.scope,
        audience: example.audience, format: example.format, market: example.market,
        window: coverageWindows[RULES.priorWindows],
        coverage: {
          windows: coverageWindows, stablePanelCreators: panel.size,
          currentPanelCoverage: currentActive.size ? panel.size / currentActive.size : 0,
        },
        creatorCount: support.size,
        posts: recent.filter(post => creatorFor(post, lanes[RULES.priorWindows]) !== undefined)
          .sort(postOrder)
          .map(post => ({
            contenderId: contenderIdOf(post), observationId: post.evidence.row.observationId,
            publishedAt: post.evidence.row.publishedAt!, countsTowardCreatorTotal: support.has(post),
          })),
        currentPanelShare: panel.size ? currentCount / panel.size : null,
        baselinePanelShare: panel.size ? priorCounts.reduce((sum, count) => sum + count, 0) / (panel.size * RULES.priorWindows) : null,
        evidenceObservationIds: proof, evidenceExpiresAt: timeText(expires),
        creatorIdentity: lanes.some(lane => [...lane.creators.values()].some(value => value.startsWith("linked:")))
          ? "provider_accounts_and_confirmed_links" : "provider_accounts",
        duplicateDetection: "stable_post_ids_and_likely_text_copies",
      });
    }
  }
  result.evaluations.sort((a, b) => b.creatorCount - a.creatorCount || compare(a.id, b.id));
  result.patterns = result.evaluations.filter(pattern => pattern.kind !== "not_qualified");
  return result;
}
