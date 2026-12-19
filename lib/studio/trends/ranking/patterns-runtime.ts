import "server-only";
import { auth } from "@clerk/nextjs/server";
import { studioDb } from "../../studio-db";
import { getTrendsInboxAccess } from "../inbox";
import { combinedOptInSource, envOptInSource } from "../opt-in";
import { rankingActivation } from "./activation";
import { rankingCommands } from "./commands-runtime";
import { teamPatternRules } from "./preferences";
import { readTrendsRankingPatternScan } from "./evidence";
import { createRankingPatternService } from "./patterns-service";

export const rankingPatterns = createRankingPatternService({
  db: studioDb,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  scan: readTrendsRankingPatternScan,
  deploymentOptIn: combinedOptInSource(envOptInSource(), {
    read: async (_app, locationId) => ({ enabled: rankingActivation(locationId).patterns }),
  }),
  loadRules: async access => teamPatternRules((await rankingCommands.readPreferences(access)).team),
});
