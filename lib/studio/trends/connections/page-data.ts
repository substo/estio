import "server-only";
import { profileYoutubeConnection } from "@/lib/google/profile-youtube";
import type { PlatformProfile } from "@/lib/platform/profile";
import { hasStudioSecretsKey } from "@/lib/studio/secrets";
import { studioDb } from "@/lib/studio/studio-db";
import { metaConnectionId, tiktokConnectionId, youtubeConnectionId } from "../connection-sources";
import { providerAppSummary, type ProviderAppSummary } from "./config";
import { readMemberLocations, readOwnShares, readStoredConnections, type MemberLocation, type StoredConnectionSummary } from "./store";

export interface ProviderCardData { summary: ProviderAppSummary; ready: boolean; stored: StoredConnectionSummary | null }
export interface ShareableConnection {
  connectionId: string; label: string; platform: "youtube" | "instagram" | "facebook" | "tiktok";
  /** Per Location: shared now, shared an earlier version (the owner must share again), or not shared. */
  locations: Array<{ location: MemberLocation; state: "shared" | "stale" | "not_shared" }>;
}
export interface TrendsCardsData { meta: ProviderCardData; tiktok: ProviderCardData; shareables: ShareableConnection[]; locations: MemberLocation[] }

/** Everything the account page cards show for this profile. No secret, token or ciphertext is read. */
export async function getTrendsCardsData(profile: PlatformProfile): Promise<TrendsCardsData> {
  const keyed = hasStudioSecretsKey();
  const [stored, locations, shares, youtube] = await Promise.all([
    readStoredConnections(studioDb, profile.brand, profile.userId), readMemberLocations(studioDb, profile.brand, profile.userId),
    readOwnShares(studioDb, profile.brand, profile.userId), profileYoutubeConnection(profile),
  ]);
  const card = (provider: "meta" | "tiktok"): ProviderCardData => {
    const summary = providerAppSummary(profile.brand, provider);
    return { summary, ready: summary.configured && keyed, stored: stored.find(s => s.provider === provider) ?? null };
  };
  const meta = card("meta"), tiktok = card("tiktok");
  const candidates: Array<{ id: string; label: string; platform: ShareableConnection["platform"]; version: string }> = [];
  if (youtube) candidates.push({ id: youtubeConnectionId(profile.brand, profile.userId), label: "YouTube", platform: "youtube", version: youtube.version });
  if (meta.stored?.status === "active" && meta.stored.accountTypes.includes("instagram_professional")) candidates.push({ id: metaConnectionId("instagram", profile.brand, profile.userId), label: "Instagram professional account", platform: "instagram", version: meta.stored.version });
  if (meta.stored?.status === "active" && meta.stored.accountTypes.includes("facebook_page")) candidates.push({ id: metaConnectionId("facebook", profile.brand, profile.userId), label: "Facebook Pages", platform: "facebook", version: meta.stored.version });
  if (tiktok.stored?.status === "active" && tiktok.stored.accountTypes.includes("tiktok_user")) candidates.push({ id: tiktokConnectionId(profile.brand, profile.userId), label: "TikTok", platform: "tiktok", version: tiktok.stored.version });
  const shareables = candidates.map((c): ShareableConnection => ({
    connectionId: c.id, label: c.label, platform: c.platform,
    locations: locations.map(location => {
      const share = shares.find(s => s.locationId === location.id && s.connectionId === c.id);
      return { location, state: !share ? "not_shared" : share.connectionVersion === c.version ? "shared" : "stale" };
    }),
  }));
  return { meta, tiktok, shareables, locations };
}
