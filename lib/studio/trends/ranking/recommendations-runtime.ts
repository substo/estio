import "server-only";
import * as inbox from "../inbox";
import { rankingActivation } from "./activation";
import { rankingCommands } from "./commands-runtime";
import { readTrendsRankingEvidence } from "./evidence";
import { rankingPatterns } from "./patterns-runtime";
import { createTrendsRecommendations } from "./recommendations";

export const listTrendsRecommendations = createTrendsRecommendations({
  inbox,
  activation: rankingActivation,
  readEvidence: readTrendsRankingEvidence,
  evaluatePatterns: rankingPatterns.evaluate,
  readPreferences: rankingCommands.readPreferences,
});
