import { resolveProviderModelForTask } from "@/lib/ai/provider-model-catalog";
import type { AiProviderModelProvider } from "@/lib/ai/provider-model-catalog";

export type PropertyImageGenerationModelResolution = {
    model: string;
    provider: AiProviderModelProvider;
    warning?: string;
};

export function resolvePropertyImageGenerationProvider(modelId: string): AiProviderModelProvider {
    const normalized = String(modelId || "").trim();
    if (normalized.startsWith("openai:")) return "openai_api";
    if (normalized.startsWith("chatgpt_subscription:")) return "chatgpt_subscription";
    return "google_gemini";
}

export async function resolvePropertyImageGenerationModel(input: {
    locationId: string;
    requestedModel?: string | null;
}): Promise<PropertyImageGenerationModelResolution | null> {
    const requestedModel = input.requestedModel?.trim();
    if (!requestedModel) return null;
    const provider = resolvePropertyImageGenerationProvider(requestedModel);
    if (provider === "chatgpt_subscription") return null;
    const match = await resolveProviderModelForTask({
        provider, scopeType: "LOCATION", scopeId: input.locationId,
        taskId: "property.image.generation", requestedModel,
    });
    return match ? { model: match.modelId, provider } : null;
}
