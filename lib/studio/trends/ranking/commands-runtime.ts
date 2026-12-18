import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getBusinessProfile } from "@/lib/business-profile/service";
import { studioDb } from "../../studio-db";
import { getTrendsInboxAccess } from "../inbox";
import { createRankingCommands } from "./commands";

export const rankingCommands = createRankingCommands({
  db: studioDb,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  readBusinessProfile: async locationId => (await getBusinessProfile(locationId)).profile,
});
