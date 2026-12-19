import "server-only";
import { getPlatformProfile } from "@/lib/platform/profile";
import { studioDb } from "@/lib/studio/studio-db";
import { createProfileShareHandler } from "./profile-share";

export const profileShareHandler = createProfileShareHandler({
  getProfile: async () => {
    const profile = await getPlatformProfile();
    return profile ? { brand: profile.brand, userId: profile.userId, origin: profile.origin } : null;
  },
  db: studioDb,
});
