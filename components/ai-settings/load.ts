import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import "server-only";
import { AiRoutingError, getLocationAiRouting } from "@/lib/ai/routing-service";
import { providerHref } from "@/lib/settings/connection-pages";
import type { AiSettingsLinks, LocationAiSettingsProps } from "./location-ai-settings-view";

/**
 * Server loader for <LocationAiSettings>. Pass the active Location the caller already resolved; access (member to view,
 * Location admin signed in as themselves to edit) is checked again here. Returns null when the viewer has no access.
 */
export async function loadLocationAiSettings(locationId: string, links: AiSettingsLinks): Promise<LocationAiSettingsProps | null> {
  try {
    return { locationId, routing: await getLocationAiRouting(locationId), links };
  } catch (error) {
    if (error instanceof AiRoutingError && error.status === 403) return null;
    throw error;
  }
}

/** Connection management links each app can open. Substo cannot open the Estio CRM integration pages. */
export function aiSettingsLinks(app: "estio" | "substo"): AiSettingsLinks {
  return {
    computer: DEVICE_ROUTES.computer,
    openai: providerHref("openai"),
    gemini: providerHref("google"),
    chatgpt: app === "estio" ? "/settings/connections/chatgpt-subscription" : undefined,
  };
}
