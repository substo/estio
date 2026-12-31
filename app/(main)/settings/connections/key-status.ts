import "server-only";
import db from "@/lib/db";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS as keys } from "@/lib/settings/constants";
import type { ConnectionId } from "@/lib/studio/ai/connections";

const secret = {
  openai: keys.OPENAI_API_KEY, google: keys.GOOGLE_AI_API_KEY, fal: keys.FAL_API_KEY,
  elevenlabs: keys.ELEVENLABS_API_KEY, fish: keys.FISH_API_KEY, replicate: keys.REPLICATE_API_KEY,
  bfl: keys.BFL_API_KEY, ideogram: keys.IDEOGRAM_API_KEY, stability: keys.STABILITY_API_KEY,
} satisfies Record<ConnectionId, string>;

// One metadata query for visible providers. A stored key does not guarantee a model is available.
export async function savedProviders(locationId: string, ids: ConnectionId[]) {
  if (!ids.length) return new Set<ConnectionId>();
  const rows = await db.settingsSecret.findMany({
    where: { scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_AI, secretKey: { in: ids.map(id => secret[id]) } },
    select: { secretKey: true },
  });
  const saved = new Set(rows.map(row => row.secretKey));
  return new Set(ids.filter(id => saved.has(secret[id])));
}
