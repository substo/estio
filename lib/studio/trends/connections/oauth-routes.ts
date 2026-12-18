import "server-only";
import { getPlatformProfile } from "@/lib/platform/profile";
import { studioDb } from "@/lib/studio/studio-db";
import { createTrendsOAuthFlow } from "./oauth-flow";

/** The real wiring: the signed-in profile (never an impersonation), the Studio database, the real environment and `fetch`. */
const flow = createTrendsOAuthFlow({
  getProfile: async () => {
    const profile = await getPlatformProfile();
    return profile ? { brand: profile.brand, userId: profile.userId, sessionId: profile.sessionId, origin: profile.origin } : null;
  },
  db: studioDb,
});

export const startMetaTrends = (request: Request) => flow.start("meta", request);
export const finishMetaTrends = (request: Request) => flow.finish("meta", request);
export const removeMetaTrends = (request: Request) => flow.remove("meta", request);
export const startTiktokTrends = (request: Request) => flow.start("tiktok", request);
export const finishTiktokTrends = (request: Request) => flow.finish("tiktok", request);
export const removeTiktokTrends = (request: Request) => flow.remove("tiktok", request);
