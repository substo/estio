import { clampInboxLimit, parseInboxFilters, type TrendsFailure } from "../inbox-policy";
import { guardMutation, readBoundedJson, respond, respondFailure, unavailable } from "../route-guard";
import type { RankingCommands } from "./commands";
import { RECOMMENDATION_SORTS, type RecommendationSort, type createTrendsRecommendations } from "./recommendations";

type RouteResult<T> = { ok: true; data: T } | { ok: false; error: TrendsFailure };
async function run<T>(work: () => Promise<RouteResult<T>>) {
  try {
    const result = await work();
    return result.ok ? respond(result.data) : respondFailure(result.error);
  } catch {
    return unavailable();
  }
}

async function mutate<T>(request: Request, work: (value: unknown) => Promise<RouteResult<T>>) {
  const blocked = guardMutation(request);
  if (blocked) return blocked;
  const body = await readBoundedJson(request);
  return body.ok ? run(() => work(body.value)) : body.response;
}

export function createRecommendationListHandler(list: ReturnType<typeof createTrendsRecommendations>) {
  return (request: Request, locationId: string) => {
    const params = new URL(request.url).searchParams;
    const sort = params.get("sort") ?? "recommended";
    if (!(RECOMMENDATION_SORTS as readonly string[]).includes(sort)) {
      return respond({ reason: "invalid_request", error: "Select a valid Trends sort." }, 400);
    }
    return run(() => list(locationId, {
      sort: sort as RecommendationSort, filters: parseInboxFilters(params),
      channelRecordId: params.get("channelRecordId")?.toLowerCase(), cursor: params.get("cursor"),
      limit: clampInboxLimit(params.get("limit")), includeFeatured: params.get("includeFeatured") === "1",
    }));
  };
}

export function createRankingCommandHandlers(commands: RankingCommands) {
  return {
    preferences: (locationId: string) => run(() => commands.preferences(locationId)),
    savePreferences: (request: Request, locationId: string) => mutate(request, value => commands.savePreferences(locationId, value)),
    feedback: (locationId: string, contenderId: string) => run(() => commands.feedback(locationId, contenderId)),
    recordFeedback: (request: Request, locationId: string, contenderId: string) =>
      mutate(request, value => commands.recordFeedback(locationId, contenderId, value)),
  };
}
