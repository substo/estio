import { inboxFilterParams, isUuid, parseInboxFilters, type RawFilters } from "@/lib/studio/trends/inbox-policy";
import type { RecommendationEntry, RecommendationExplanation, RecommendationPage, RecommendationQuery } from "@/lib/studio/trends/ranking/recommendations";

export type TrendsSegment = RecommendationQuery["sort"] | "all";
export type TrendsResultsQuery = Pick<RecommendationQuery, "filters" | "channelRecordId"> & { segment: TrendsSegment };

export function readTrendsResults(query: Exclude<RawFilters, URLSearchParams>): TrendsResultsQuery {
  const value = query.sort;
  const channelRecordId = typeof query.channelRecordId === "string" && isUuid(query.channelRecordId)
    ? query.channelRecordId.toLowerCase() : undefined;
  const segment = value === "latest" || (!channelRecordId && (value === "rising" || value === "all")) ? value : "recommended";
  return { filters: parseInboxFilters(query), segment, channelRecordId };
}

export function recommendationQuery({ filters, channelRecordId, segment }: TrendsResultsQuery): RecommendationQuery {
  return {
    filters, channelRecordId, sort: segment === "all" ? "latest" : segment,
    includeFeatured: segment === "all" || Boolean(channelRecordId),
  };
}

export function recommendationPath(query: TrendsResultsQuery, cursor?: string) {
  const { filters, sort, channelRecordId, includeFeatured } = recommendationQuery(query);
  const params = inboxFilterParams(filters);
  params.set("sort", sort);
  if (channelRecordId) params.set("channelRecordId", channelRecordId);
  if (includeFeatured) params.set("includeFeatured", "1");
  if (cursor) params.set("cursor", cursor);
  return `recommendations?${params}`;
}

export function trendsResultsHref({ filters, segment, channelRecordId }: TrendsResultsQuery, post?: string) {
  const params = new URLSearchParams({ view: "trends" });
  inboxFilterParams(filters).forEach((value, key) => params.set(key, value));
  if (segment !== "recommended") params.set("sort", segment);
  if (channelRecordId) params.set("channelRecordId", channelRecordId);
  if (post) params.set("post", post);
  return `/studio/library?${params}`;
}

export const explanationDeadline = (value: RecommendationExplanation) =>
  Math.min(Date.parse(value.evidenceExpiresAt), Date.parse(value.freshUntil));

export function nextEvidenceDeadline(page: RecommendationPage | null) {
  if (!page) return Infinity;
  const deadlines = [
    ...[...page.items, ...page.topPicks].flatMap(({ recommendation }) => recommendation ? [explanationDeadline(recommendation)] : []),
    ...page.patterns.map(pattern => Date.parse(pattern.evidenceExpiresAt)),
  ];
  return Math.min(Infinity, ...deadlines.map(deadline => Number.isFinite(deadline) ? deadline : 0));
}

export function stripExpiredEvidence(page: RecommendationPage, now: number): RecommendationPage {
  const isCurrent = (entry: RecommendationEntry) => entry.recommendation && explanationDeadline(entry.recommendation) > now;
  return {
    ...page,
    items: page.items.map(entry => isCurrent(entry) ? entry : { ...entry, recommendation: null }),
    topPicks: page.topPicks.filter(isCurrent),
    patterns: page.patterns.filter(pattern => Date.parse(pattern.evidenceExpiresAt) > now),
  };
}

export function groupEntries(entries: RecommendationEntry[]) {
  const groups = new Map<string | undefined, RecommendationEntry[]>();
  for (const entry of entries) {
    const key = entry.recommendation?.group.id;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups.values()].flat();
}

export function withoutEvidence(page: RecommendationPage): RecommendationPage {
  return {
    ...page, effectiveSort: "latest", rankingStatus: "unavailable", topPicks: [], patterns: [],
    nextCursor: null, items: page.effectiveSort === "latest" ? page.items.map(entry => ({ ...entry, recommendation: null })) : [],
  };
}
