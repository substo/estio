import { z } from "zod";
import { clampInboxLimit, decodeInboxCursor, failure, inboxFilterParams, INBOX_SINCE_HOURS, isUuid, type InboxFilters } from "../inbox-policy";
import type { ContenderItem, InboxFacets, TrendsInbox } from "../inbox-service";
import type { RankingActivation } from "./activation";
import { rankingAccessError } from "./commands";
import type { RankingEvidenceReader } from "./evidence";
import type { RankingPattern } from "./patterns";
import { normalizePatternPhrase, patternDigest } from "./patterns-evidence";
import type { createRankingPatternService } from "./patterns-service";
import type { RankingCommands } from "./commands";
import { scoreRankingEvidence } from "./score";
import { selectRecommendations, type RecommendationEntry, type RecommendationExplanation } from "./selection";
import { rankingTimestamp as time } from "./time";

export type { RecommendationEntry, RecommendationExplanation, RecommendationGroup } from "./selection";

export const RECOMMENDATION_SORTS = ["recommended", "rising", "latest"] as const;
export type RecommendationSort = typeof RECOMMENDATION_SORTS[number];

export type RecommendationPattern = Omit<RankingPattern, "evidenceObservationIds" | "posts"> & {
  posts: Array<Omit<RankingPattern["posts"][number], "observationId">>;
};

export interface RecommendationPage {
  requestedSort: RecommendationSort;
  effectiveSort: RecommendationSort;
  rankingStatus: "off" | "collecting" | "unavailable" | "ready";
  /** Fixed across the page chain. Refresh without a cursor to start a new visit. */
  asOf: string;
  /** A ranked cursor fell back to the first Latest page. Replace the old rows. */
  reset: boolean;
  topPicks: RecommendationEntry[];
  items: RecommendationEntry[];
  patterns: RecommendationPattern[];
  facets: InboxFacets;
  nextCursor: string | null;
}

export interface RecommendationQuery {
  filters: InboxFilters;
  sort: RecommendationSort;
  channelRecordId?: string;
  cursor?: string | null;
  limit?: number;
  includeFeatured?: boolean;
}

type RankingInbox = Pick<TrendsInbox, "getTrendsInboxAccess" | "listContenders" | "readRankingCandidates" | "hydrateRankingContenders">;
type RecommendationDeps = {
  inbox: RankingInbox;
  readEvidence: RankingEvidenceReader;
  readPreferences: RankingCommands["readPreferences"];
  evaluatePatterns: ReturnType<typeof createRankingPatternService>["evaluate"];
  activation(locationId: string): RankingActivation;
  now?: () => Date;
};

const cursorBase = {
  asOf: z.string().max(40).refine(value => time(value) !== null),
  scope: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
};
const cursorSchema = z.discriminatedUnion("mode", [
  z.object({ ...cursorBase, mode: z.literal("latest"), after: z.string().refine(value => decodeInboxCursor(value) !== null) }).strict(),
  z.object({ ...cursorBase, mode: z.literal("ranked"), after: z.string().refine(isUuid) }).strict(),
]);
type Cursor = z.infer<typeof cursorSchema>;

const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");
function decodeCursor(raw: string): Cursor | null {
  if (raw.length > 700 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const result = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function patternCards(patterns: RankingPattern[], query: RecommendationQuery, validationAt: bigint): RecommendationPattern[] {
  const { filters, channelRecordId } = query;
  if (channelRecordId || filters.q || filters.language || filters.market || filters.since || !["all", "new"].includes(filters.state)) return [];
  return patterns.filter(pattern => (time(pattern.evidenceExpiresAt) ?? BigInt(0)) > validationAt
    && (!filters.platform || filters.platform === pattern.platform)
    && (!filters.topic || normalizePatternPhrase(filters.topic) === normalizePatternPhrase(pattern.topic)))
    .map(({ evidenceObservationIds: _ids, posts, ...pattern }) => ({
      ...pattern, posts: posts.map(({ observationId: _id, ...post }) => post),
    }));
}

const bad = (error: ReturnType<typeof failure>) => ({ ok: false as const, error });
const changed = () => bad(failure(409, "conflict", "These results changed. Reload Trends to see the current order."));
const unavailable = () => bad(failure(503, "unavailable", "Trends could not finish this request. Try again later."));
const MAX_VISIT_MS = 60 * 60 * 1000;

const stillCurrent = (explanation: RecommendationExplanation, at: bigint) =>
  time(explanation.evidenceExpiresAt)! > at && time(explanation.freshUntil)! > at;

async function listLatestFallback(inbox: RankingInbox, locationId: string, query: RecommendationQuery,
  asOf: string, limit: number, scope: string, reset: boolean) {
  const page = await inbox.listContenders(locationId, query.filters, null, limit, { asOf, channelRecordId: query.channelRecordId });
  if (!page.ok) return page;
  const data: RecommendationPage = {
    requestedSort: query.sort, effectiveSort: "latest", rankingStatus: "unavailable", reset, asOf,
    items: page.items.map(item => ({ item, recommendation: null })), topPicks: [], patterns: [],
    facets: page.facets, nextCursor: page.nextCursor
      ? encodeCursor({ mode: "latest", scope, asOf, after: page.nextCursor, revision: patternDigest([]) }) : null,
  };
  return { ok: true as const, data };
}

const noRanks: ReturnType<typeof selectRecommendations> = { order: [], topPicks: [] };

export function createTrendsRecommendations(deps: RecommendationDeps) {
  const { inbox } = deps;
  const now = deps.now ?? (() => new Date());

  return async (locationId: string, query: RecommendationQuery) => {
    try {
      const ctx = await inbox.getTrendsInboxAccess(locationId);
      const denied = rankingAccessError(ctx, locationId);
      if (!ctx || denied) return bad(denied ?? failure(403, "not_member", "You are not a member of this Location."));
      if (query.channelRecordId && !isUuid(query.channelRecordId)) {
        return bad(failure(400, "invalid_request", "Select a valid watched channel."));
      }
      const { access } = ctx;
      const { filters, sort, channelRecordId } = query;
      const limit = clampInboxLimit(query.limit);
      const scope = patternDigest([access.app, access.locationId, access.userId, inboxFilterParams(filters).toString(), sort, channelRecordId, Boolean(query.includeFeatured)]);
      const cursor = query.cursor ? decodeCursor(query.cursor) : null;
      const started = now();
      if (query.cursor && (!cursor || cursor.scope !== scope || Date.parse(cursor.asOf) > started.getTime()
        || Date.parse(cursor.asOf) <= started.getTime() - MAX_VISIT_MS)) return changed();
      const asOf = cursor?.asOf ?? started.toISOString();
      const options = { asOf, channelRecordId };
      const base = { requestedSort: sort, asOf };
      let rankingStatus: RecommendationPage["rankingStatus"] = "off";
      let ranks = noRanks;
      let patterns: RecommendationPattern[] = [];
      let hydrated = new Map<string, ContenderItem>();
      let confirmEvidence: (() => Promise<boolean>) | undefined;
      const activation = deps.activation(locationId);
      const rankRequested = activation.ranking && filters.state !== "dismissed" && filters.state !== "imported";
      const patternRequested = activation.patterns && !cursor && !channelRecordId;
      if (rankRequested) rankingStatus = "unavailable";
      if (rankRequested || patternRequested) {
        const [evidence, preferences] = await Promise.all([
          deps.readEvidence(access, { asOf, confirmBeforeReturn: true, includePatterns: patternRequested || activation.patterns,
            ...(filters.platform ? { filters: { platform: filters.platform } } : {}) }).catch(() => null),
          rankRequested ? deps.readPreferences(access).catch(() => null) : Promise.resolve(null),
        ]);
        if (evidence?.ok) {
          const { observations } = evidence;
          confirmEvidence = evidence.confirm;
          // Creative proof can also affect ranking. Evaluate with the same cutoff on later ranked pages.
          const patternResult = activation.patterns && observations.some(row => row.patternPermission)
            ? await deps.evaluatePatterns(access, observations, { asOf, evidenceValidationAt: now().toISOString() }).catch(() => null)
            : null;
          if (patternRequested && patternResult?.ok) {
            patterns = patternCards(patternResult.data.patterns, query, time(now().toISOString())!);
          }
          if (rankRequested && preferences) {
            try {
              const creativeGroups = patternResult?.ok ? patternResult.data.creativeGroups : new Map();
              const evidenceValidationAt = now().toISOString();
              const assessments = scoreRankingEvidence(observations, { asOf, evidenceValidationAt, creativeGroups });
              const ids = [...new Set(assessments.filter(row => row.status === "current" && row.lift).map(row => row.contenderId))];
              // Topic filters can also match currently permitted phrases. Apply them after the narrow SQL read.
              const scopedFilters = { ...filters, topic: null, since: null };
              const publishedSince = filters.since
                ? new Date(Date.parse(asOf) - INBOX_SINCE_HOURS[filters.since] * 3600_000).toISOString()
                : undefined;
              const candidates = await inbox.readRankingCandidates(ctx, ids, scopedFilters, options);
              const observationsById = new Map(observations.map(row => [row.observationId, row]));
              const selection = {
                candidates, assessments: channelRecordId ? assessments.filter(row =>
                  observationsById.get(row.latest.observationId)?.channelRecordId === channelRecordId) : assessments,
                observations, creativeGroups, preferences, publishedSince, topicFilter: filters.topic, validationAt: now().toISOString(),
              };
              const best = selectRecommendations({ ...selection, risingOnly: false });
              const rising = sort === "rising" ? selectRecommendations({ ...selection, risingOnly: true }) : best;
              ranks = { order: rising.order, topPicks: best.topPicks };
              if (ranks.topPicks.length || ranks.order.length) {
                const shown = new Set(ranks.topPicks.map(pick => pick.id));
                const order = query.includeFeatured ? ranks.order : ranks.order.filter(row => !shown.has(row.id));
                const offset = cursor?.mode === "ranked" ? order.findIndex(row => row.id === cursor.after) + 1 : 0;
                const currentPage = sort === "latest" ? [] : order.slice(offset, offset + limit);
                const pageIds = [...new Set([...shown, ...currentPage.map(row => row.id)])];
                const items = await inbox.hydrateRankingContenders(ctx, pageIds, scopedFilters, options);
                hydrated = new Map(items.map(item => [item.id, item]));
                // Evidence or review changed during hydration. Treat the optional rank as unavailable.
                const validatedAt = time(now().toISOString())!;
                if (pageIds.some(id => !hydrated.has(id)) || [...ranks.topPicks, ...currentPage].some(({ explanation }) =>
                  time(explanation.evidenceExpiresAt)! <= validatedAt || time(explanation.freshUntil)! <= validatedAt)) {
                  ranks = noRanks;
                }
              }
              rankingStatus = ranks.order.length || ranks.topPicks.length ? "ready" : "collecting";
            } catch {
              ranks = noRanks;
            }
          }
        }
      }

      // Refresh the inbox gate even when the optional reads failed or returned no usable evidence.
      const current = await inbox.getTrendsInboxAccess(locationId);
      const lost = rankingAccessError(current, locationId);
      if (lost) return bad(lost);
      if (current?.access.userId !== access.userId || current.access.app !== access.app) return changed();
      const latestActivation = deps.activation(locationId);
      if (!latestActivation.ranking || (activation.patterns && !latestActivation.patterns)) {
        ranks = noRanks;
        rankingStatus = latestActivation.ranking ? "unavailable" : "off";
      }
      if (!latestActivation.patterns) patterns = [];
      const confirmDelivery = async (hasRank: boolean) => {
        if (!hasRank && !patterns.length) return true;
        if (confirmEvidence && !await confirmEvidence()) return false;
        const enabled = deps.activation(locationId);
        return (!hasRank || (enabled.ranking && (!activation.patterns || enabled.patterns)))
          && (!patterns.length || enabled.patterns);
      };
      const finish = time(now().toISOString())!;
      patterns = patterns.filter(pattern => time(pattern.evidenceExpiresAt)! > finish);
      if (ranks.topPicks.some(row => !stillCurrent(row.explanation, finish))) {
        ranks = noRanks;
        rankingStatus = "unavailable";
      }

      const display = (row: typeof ranks.order[number]): RecommendationEntry => ({
        item: hydrated.get(row.id)!, recommendation: row.explanation,
      });
      const topPicks = ranks.topPicks.map(display);
      const featured = new Set(ranks.topPicks.map(pick => pick.id));
      const order = query.includeFeatured ? ranks.order : ranks.order.filter(row => !featured.has(row.id));
      const displayRanked = sort !== "latest" && (ranks.order.length > 0 || (sort === "rising" && topPicks.length > 0));
      const rankedRevision = patternDigest([order.map(row => [row.id, row.explanation.group.id, row.explanation.kind, row.explanation.reason]), [...featured]]);
      const latestRevision = patternDigest([...featured]);
      if (displayRanked && cursor?.mode !== "latest") {
        if (cursor && cursor.revision !== rankedRevision) return changed();
        const offset = cursor ? order.findIndex(row => row.id === cursor.after) + 1 : 0;
        if (cursor && !offset) return changed();
        const page = order.slice(offset, offset + limit);
        const last = page[page.length - 1];
        const inboxPage = await inbox.listContenders(locationId, filters, null, 1, options);
        if (!inboxPage.ok) return inboxPage;
        const approved = await confirmDelivery(Boolean(page.length || topPicks.length));
        const servedAt = time(now().toISOString())!;
        if (!approved || page.some(row => !stillCurrent(row.explanation, servedAt)) || ranks.topPicks.some(row => !stillCurrent(row.explanation, servedAt))) {
          return listLatestFallback(inbox, locationId, query, asOf, limit, scope, Boolean(cursor));
        }
        const data: RecommendationPage = {
          ...base, effectiveSort: sort, rankingStatus, reset: false, topPicks, patterns: patterns.filter(pattern => time(pattern.evidenceExpiresAt)! > servedAt), items: page.map(display),
          facets: inboxPage.facets, nextCursor: last && offset + limit < order.length
            ? encodeCursor({ mode: "ranked", scope, asOf, after: last.id, revision: rankedRevision })
            : null,
        };
        return { ok: true as const, data };
      }

      const reset = cursor?.mode === "ranked" || (cursor?.mode === "latest" && cursor.revision !== latestRevision);
      const position = cursor?.mode === "latest" && !reset ? cursor.after : null;
      const result = await inbox.listContenders(locationId, filters, position, limit, {
        ...options, excludeIds: query.includeFeatured ? undefined : [...featured],
      });
      if (!result.ok) return result;
      const approved = await confirmDelivery(Boolean(topPicks.length));
      const servedAt = time(now().toISOString())!;
      if (!approved || ranks.topPicks.some(row => !stillCurrent(row.explanation, servedAt))) {
        return listLatestFallback(inbox, locationId, query, asOf, limit, scope, Boolean(cursor));
      }
      const data: RecommendationPage = {
        ...base, effectiveSort: "latest", rankingStatus, reset, topPicks, patterns: patterns.filter(pattern => time(pattern.evidenceExpiresAt)! > servedAt), facets: result.facets,
        items: result.items.map(item => ({ item, recommendation: null })),
        nextCursor: result.nextCursor
          ? encodeCursor({ mode: "latest", scope, asOf, after: result.nextCursor, revision: latestRevision }) : null,
      };
      return { ok: true as const, data };
    } catch {
      return unavailable();
    }
  };
}
