import "server-only";
import { auth } from "@clerk/nextjs/server";
import { studioDb } from "../../studio-db";
import { getTrendsInboxAccess } from "../inbox";
import { readTrendsRankingPatternScan } from "./evidence";
import { createRankingPatternService } from "./patterns-service";

export const rankingPatterns = createRankingPatternService({
  db: studioDb,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  scan: readTrendsRankingPatternScan,
});
