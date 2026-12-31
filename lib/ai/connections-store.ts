import type { SafeChatGptUsageLimits } from "./codex-device-auth";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { getSubscriptionPicker, prefix } from "./subscription-catalog";
import { getStoredProviderModelOptions } from "./provider-model-catalog";
import { assembleAiConnections, type AiConnectionInputs, type AiConnections, type AiModelOption } from "./connections-model";

/**
 * Worker-safe loader behind getAiConnections (lib/ai/connections.ts adds the Location's Macs). CRM server routing reads it
 * without devices: no CRM call runs on a Mac. No secret value is read or returned, only presence, status and models.
 */
export type AiDeviceRow = { id: string; name: string; created_by: string; revoked_at: string | null; paused: boolean; processing_enabled: boolean; seen_at: string | null; report: Record<string, unknown> };

async function locationModelCatalog(locationId: string): Promise<NonNullable<AiConnectionInputs["catalogs"]>> {
  const stored = (provider: "openai_api" | "google_gemini") => getStoredProviderModelOptions({ provider, scopeType: "LOCATION", scopeId: locationId })
    .then(options => options.map((o): AiModelOption => ({ id: o.value, label: o.label }))).catch(() => [] as AiModelOption[]);
  const [openai, gemini] = await Promise.all([stored("openai_api"), stored("google_gemini")]);
  return {
    chatgpt_subscription: await getSubscriptionPicker(locationId).then(({ models, defaultModel }) => models.map(m => ({
      id: m.value.slice(prefix.length), label: m.label.replace(/^ChatGPT Subscription /, ""), isDefault: m.value === defaultModel,
    }))).catch(() => []),
    openai_key: openai, gemini_key: gemini,
  };
}

function hasLocationSecret(locationId: string, domain: typeof SETTINGS_DOMAINS.LOCATION_AI | typeof SETTINGS_DOMAINS.LOCATION_INTEGRATIONS, secretKey: string) {
  return settingsService.hasSecret({ scopeType: "LOCATION", scopeId: locationId, domain, secretKey }).catch(() => false);
}

export async function loadPersonalChatGptConnection(userId: string) {
  const scope = { scopeType: "USER" as const, scopeId: userId, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS };
  const doc = await settingsService.getDocument<{
    enabled?: boolean; health?: string; verifiedAt?: string | null; usageLimits?: SafeChatGptUsageLimits | null;
  }>(scope);
  const account = doc?.payload;
  if (!account?.enabled || account.health !== "connected" || !account.verifiedAt) return null;
  const connected = await settingsService.hasSecret({ ...scope, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE });
  return connected ? { verifiedAt: account.verifiedAt, usageLimits: account.usageLimits } : null;
}

export async function loadLocationChatGptConnection(locationId: string) {
  const domain = SETTINGS_DOMAINS.LOCATION_INTEGRATIONS;
  const [integrations, accessToken, authCache] = await Promise.all([
    settingsService.getDocument<{ chatGptSubscription?: { enabled?: boolean; health?: string; verifiedAt?: string | null; usageLimits?: SafeChatGptUsageLimits | null } }>({
      scopeType: "LOCATION", scopeId: locationId, domain,
    }).catch(() => null),
    hasLocationSecret(locationId, domain, SETTINGS_SECRET_KEYS.CHATGPT_CODEX_ACCESS_TOKEN),
    hasLocationSecret(locationId, domain, SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE),
  ]);
  const chatGpt = integrations?.payload?.chatGptSubscription;
  return { enabled: chatGpt?.enabled === true, health: chatGpt?.health ?? null, hasCredential: accessToken || authCache,
    usageLimits: chatGpt?.usageLimits, verifiedAt: chatGpt?.verifiedAt };
}

export async function loadAiConnections(locationId: string, options: {
  listDevices?: () => Promise<AiDeviceRow[]>;
  safeCapabilities?: (report: Record<string, unknown>) => Record<string, unknown>;
  onlineSeconds?: number;
} = {}): Promise<AiConnections> {
  const [geminiKey, openAiKey, chatGpt, devices, catalogs] = await Promise.all([
    hasLocationSecret(locationId, SETTINGS_DOMAINS.LOCATION_AI, SETTINGS_SECRET_KEYS.GOOGLE_AI_API_KEY),
    hasLocationSecret(locationId, SETTINGS_DOMAINS.LOCATION_AI, SETTINGS_SECRET_KEYS.OPENAI_API_KEY),
    loadLocationChatGptConnection(locationId),
    options.listDevices ? options.listDevices().catch(() => [] as AiDeviceRow[]) : Promise.resolve([] as AiDeviceRow[]),
    locationModelCatalog(locationId),
  ]);
  const now = Date.now();
  const usage = [chatGpt.usageLimits?.primary, chatGpt.usageLimits?.secondary]
    .flatMap(window => {
      if (!window || !Number.isFinite(window.usedPercent) || !window.resetsAt) return [];
      const reset = new Date(window.resetsAt * 1000);
      return reset.getTime() > now ? [{ remainingPercent: 100 - Math.min(100, Math.max(0, window.usedPercent)), usageResetsAt: reset.toISOString() }] : [];
    })
    .sort((a, b) => a.remainingPercent - b.remainingPercent)[0];
  const capabilities = options.safeCapabilities ?? (() => ({}));
  return assembleAiConnections({
    geminiKey, openAiKey,
    chatGpt: { enabled: chatGpt.enabled, health: chatGpt.health, hasCredential: chatGpt.hasCredential, usage },
    devices: devices.map(d => ({ id: d.id, name: d.name, createdBy: d.created_by, revoked: !!d.revoked_at, paused: d.paused, processingEnabled: d.processing_enabled,
      seenAt: d.seen_at, draining: d.report?.draining === true, capabilities: capabilities(d.report) })),
    catalogs,
  }, now, options.onlineSeconds ?? 90);
}
