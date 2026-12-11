import "server-only";
import { getStudioAccess } from "./access";
import { searchFilters, isSearching, type SearchRequest, type SearchResult } from "./library-search-policy";
import { studioDb } from "./studio-db";

/** Index-backed search of the Location's Library and scripts. Returns null when the user has no access. */
export async function searchStudio(locationId: string, request: SearchRequest, platform: string): Promise<SearchResult[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  if (!isSearching(request)) return [];
  const { scopes, kinds } = searchFilters(request);
  const since = request.sinceDays ? new Date(Date.now() - request.sinceDays * 86_400_000).toISOString() : null;
  return studioDb.call<SearchResult[]>("studio_search_platform", {
    p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId,
    p_query: request.q, p_scopes: scopes, p_kinds: kinds, p_since: since, p_include_archived: request.archived, p_limit: 30, p_platform: platform || null,
  });
}
