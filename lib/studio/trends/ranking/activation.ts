import { parseLocationIdList } from "../opt-in";

export interface RankingActivation {
  ranking: boolean;
  patterns: boolean;
}

export function rankingActivation(locationId: string, env: Record<string, string | undefined> = process.env): RankingActivation {
  return {
    ranking: env.STUDIO_TRENDS_RANKING_ENABLED === "1" && parseLocationIdList(env.STUDIO_TRENDS_RANKING_LOCATION_IDS).has(locationId),
    patterns: env.STUDIO_TRENDS_PATTERNS_ENABLED === "1" && parseLocationIdList(env.STUDIO_TRENDS_PATTERNS_LOCATION_IDS).has(locationId),
  };
}
