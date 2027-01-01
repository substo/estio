import { DEFAULT_API_IMAGE_MODEL, DEFAULT_API_TEXT_MODEL, supportsIO } from "./model-policy";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { getStoredProviderModelOptions } from "@/lib/ai/provider-model-catalog";

export const OPENAI_MODEL_VALUE_PREFIX = "openai:";
export const OPENAI_DEFAULT_TEXT_MODEL = DEFAULT_API_TEXT_MODEL;
export const OPENAI_DEFAULT_IMAGE_MODEL = DEFAULT_API_IMAGE_MODEL;

export type OpenAiModelOption = {
    value: string;
    label: string;
    description?: string;
    unavailable?: boolean;
};

type OpenAiModelsResponse = {
    data?: Array<{
        id?: string;
        object?: string;
        created?: number;
        owned_by?: string;
    }>;
};

export function normalizeOpenAiModelValue(modelId: string): string {
    const trimmed = String(modelId || "").trim();
    if (!trimmed) return "";
    return trimmed.startsWith(OPENAI_MODEL_VALUE_PREFIX)
        ? trimmed
        : `${OPENAI_MODEL_VALUE_PREFIX}${trimmed}`;
}

export function stripOpenAiModelPrefix(modelId: string): string {
    const trimmed = String(modelId || "").trim();
    return trimmed.startsWith(OPENAI_MODEL_VALUE_PREFIX)
        ? trimmed.slice(OPENAI_MODEL_VALUE_PREFIX.length)
        : trimmed;
}

export function isLikelyOpenAiTextGenerationModel(modelId: string): boolean {
    return supportsIO(normalizeOpenAiModelValue(modelId), ["text"], "text");
}

export function isLikelyOpenAiImageGenerationModel(modelId: string): boolean {
    return supportsIO(normalizeOpenAiModelValue(modelId), ["image"], "image");
}

export function labelOpenAiModel(modelId: string): string {
    return `OpenAI ${modelId
        .split("-")
        .map((part) => {
            if (!part) return part;
            if (part.toLowerCase() === "gpt") return "GPT";
            if (/^o\d/i.test(part)) return part.toLowerCase();
            return part[0].toUpperCase() + part.slice(1);
        })
        .join(" ")}`;
}

function dedupeModelOptions(models: OpenAiModelOption[]): OpenAiModelOption[] {
    const seen = new Set<string>();
    const result: OpenAiModelOption[] = [];
    for (const model of models) {
        const value = normalizeOpenAiModelValue(model.value);
        if (!value || seen.has(value)) continue;
        seen.add(value);
        result.push({
            ...model,
            value,
            label: model.label || labelOpenAiModel(stripOpenAiModelPrefix(value)),
        });
    }
    return result;
}

function sortOpenAiModels(models: OpenAiModelOption[]): OpenAiModelOption[] {
    return [...models].sort((a, b) => b.value.localeCompare(a.value, undefined, { numeric: true }));
}

async function resolveLocationOpenAiDefaultModel(locationId?: string): Promise<string | null> {
    const normalizedLocationId = String(locationId || "").trim();
    if (!normalizedLocationId) return null;

    const doc = await settingsService.getDocument<any>({
        scopeType: "LOCATION",
        scopeId: normalizedLocationId,
        domain: SETTINGS_DOMAINS.LOCATION_AI,
    }).catch(() => null);

    return normalizeOpenAiModelValue(String(doc?.payload?.openAiTextModel || "").trim()) || null;
}

async function resolveUserOpenAiDefaultModel(userId: string): Promise<string | null> {
    const normalizedUserId = String(userId || "").trim();
    if (!normalizedUserId) return null;

    const doc = await settingsService.getDocument<any>({
        scopeType: "USER",
        scopeId: normalizedUserId,
        domain: SETTINGS_DOMAINS.USER_OPENAI_INTEGRATIONS,
    }).catch(() => null);

    return normalizeOpenAiModelValue(String(doc?.payload?.defaultTextModel || "").trim()) || null;
}

export function resolveOpenAiDefaultModelFromOptions(
    models: OpenAiModelOption[],
    preferredModel?: string | null
): string {
    const preferred = normalizeOpenAiModelValue(String(preferredModel || "").trim());
    if (preferred) return preferred;
    const standard = normalizeOpenAiModelValue(OPENAI_DEFAULT_TEXT_MODEL);
    return models.some(model => model.value === standard) ? standard : "";
}

export function ensureOpenAiModelOption(
    models: OpenAiModelOption[],
    modelId?: string | null
): OpenAiModelOption[] {
    const value = normalizeOpenAiModelValue(String(modelId || "").trim());
    if (!value || models.some((model) => model.value === value)) return models;
    return [
        {
            value,
            label: `${labelOpenAiModel(stripOpenAiModelPrefix(value))} (currently unavailable)`,
            unavailable: true,
            description: "Saved selection preserved; reconnect OpenAI or choose another compatible model.",
        },
        ...models,
    ];
}

export async function resolveOpenAiApiKey(
    locationId?: string,
    options: { allowEstioGlobal?: boolean } = {}
): Promise<string | null> {
    if (locationId) {
        const locationSecret = await settingsService.getSecret({
            scopeType: "LOCATION",
            scopeId: locationId,
            domain: SETTINGS_DOMAINS.LOCATION_AI,
            secretKey: SETTINGS_SECRET_KEYS.OPENAI_API_KEY,
        }).catch(() => null);
        if (locationSecret) return locationSecret;
    }

    return options.allowEstioGlobal === true
        ? String(process.env.OPENAI_API_KEY || "").trim() || null
        : null;
}

export async function hasOpenAiApiKey(locationId?: string): Promise<boolean> {
    return Boolean(await resolveOpenAiApiKey(locationId));
}

export async function fetchOpenAiModels(apiKey: string): Promise<OpenAiModelsResponse["data"] | null> {
    const response = await fetch("https://api.openai.com/v1/models", {
        headers: {
            Authorization: `Bearer ${apiKey}`,
        },
    });

    if (!response.ok) {
        console.error(`[OpenAI Model Fetch] Failed: ${response.status} ${response.statusText}`);
        return null;
    }

    const data = await response.json() as OpenAiModelsResponse;
    return Array.isArray(data.data) ? data.data : [];
}

async function catalogOptions(scopeType: "LOCATION" | "USER" | "GLOBAL", scopeId: string,
    taskId: "general.text" | "property.image.generation") {
    const models = await getStoredProviderModelOptions({ provider: "openai_api", scopeType, scopeId, taskId });
    return sortOpenAiModels(dedupeModelOptions(models));
}

export const getAvailableOpenAiTextModels = (locationId?: string) =>
    catalogOptions(locationId ? "LOCATION" : "GLOBAL", locationId || "global", "general.text");
export const getAvailableOpenAiTextModelsForUser = (userId: string) =>
    catalogOptions("USER", userId, "general.text");
export const getAvailableOpenAiImageModels = (locationId?: string) =>
    catalogOptions(locationId ? "LOCATION" : "GLOBAL", locationId || "global", "property.image.generation");

export async function getOpenAiTextModelPickerState(
    locationId?: string
): Promise<{
    models: OpenAiModelOption[];
    defaultModel: string;
}> {
    const models = await getAvailableOpenAiTextModels(locationId);
    const preferredModel = await resolveLocationOpenAiDefaultModel(locationId);
    const defaultModel = resolveOpenAiDefaultModelFromOptions(models, preferredModel);
    const pickerModels = ensureOpenAiModelOption(models, preferredModel || defaultModel);

    return { models: pickerModels, defaultModel };
}

export async function getOpenAiImageModelPickerState(locationId?: string): Promise<{
    models: OpenAiModelOption[];
    defaultModel: string;
}> {
    const models = await getAvailableOpenAiImageModels(locationId);
    const defaultModel = models.find((model) => model.value === `${OPENAI_MODEL_VALUE_PREFIX}${OPENAI_DEFAULT_IMAGE_MODEL}`)?.value
        || models[0]?.value
        || "";

    return { models, defaultModel };
}
