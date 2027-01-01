import { getStoredProviderModelOptions } from "@/lib/ai/provider-model-catalog";
import db from "@/lib/db";
import { getChatGptSubscriptionModelPickerState } from "@/lib/ai/chatgpt-subscription";
import { resolveLocationGoogleAiApiKey } from "@/lib/ai/location-google-key";
import { resolveLocationOpenAiApiKey } from "@/lib/ai/location-openai-key";
import type { ViewingSessionRequestContext } from "./auth";
import { quickAssistModelOptions } from "./quick-assist-models";

// All three consumers (list, save, answer) resolve the same current authority.
// Agent links have no signed-in identity and can only use Location connections.
export async function quickAssistCatalog(context: ViewingSessionRequestContext) {
    const { locationId, clerkUserId } = context;
    const user = clerkUserId ? await db.user.findFirst({
        where: { clerkId: clerkUserId, locations: { some: { id: locationId } } },
        select: { id: true },
    }) : null;
    if (clerkUserId && !user) throw new Error("Viewing session access changed.");
    const [googleKey, openaiKey, codex] = await Promise.all([
        resolveLocationGoogleAiApiKey(locationId),
        resolveLocationOpenAiApiKey(locationId),
        getChatGptSubscriptionModelPickerState(locationId, user?.id),
    ]);
    const providers = { google: !!googleKey, openai: !!openaiKey, codex: codex.models.length > 0 };
    const modelOptions = await scopedQuickAssistOptions(locationId, googleKey, openaiKey, codex);
    return { providers, modelOptions, userId: user?.id, googleKey };
}

export async function scopedQuickAssistOptions(locationId: string, googleKey: string | null | undefined,
    openaiKey: string | null | undefined, codex: Parameters<typeof quickAssistModelOptions>[0]["codex"]) {
    const models = async (provider: "google_gemini" | "openai_api") => {
        const rows = await getStoredProviderModelOptions({ provider, scopeType: "LOCATION", scopeId: locationId });
        return rows.map(({ value }) => provider === "openai_api" && !value.startsWith("openai:") ? "openai:" + value : value);
    };
    const [google, openai] = await Promise.all([googleKey ? models("google_gemini") : [], openaiKey ? models("openai_api") : []]);
    return quickAssistModelOptions({ google, openai, codex });
}
