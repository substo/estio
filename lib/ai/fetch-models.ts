import { getLocationConfig } from "@/lib/location-config/service";
import db from "@/lib/db";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS } from "@/lib/settings/constants";
import {
    GEMINI_DRAFT_FAST_DEFAULT,
    GEMINI_FLASH_LITE_LATEST_ALIAS,
    GEMINI_FLASH_LATEST_ALIAS,
    GEMINI_FLASH_STABLE_FALLBACK,
    GEMINI_IMAGE_FAST_DEFAULT,
    GEMINI_IMAGE_GENERAL_DEFAULT,
    GEMINI_IMAGE_LEGACY_FALLBACK,
    GOOGLE_AI_MODELS,
} from "./models";
import { buildPropertyImageModelCatalog, modelSupportsTask } from "./model-capabilities";
import { getStoredProviderModelOptions } from "@/lib/ai/provider-model-catalog";

export interface ModelOption {
    value: string;
    label: string;
    description?: string;
    unavailable?: boolean;
}

export type AiModelDefaultKind = "general" | "draft" | "extraction" | "design" | "imageGeneration" | "transcription" | "translation";

interface ConfiguredAiModelFields {
    googleAiModel: string | null;
    googleAiModelDraft: string | null;
    googleAiModelExtraction: string | null;
    googleAiModelDesign: string | null;
    googleAiModelTranscription: string | null;
    googleAiModelTranslation: string | null;
}

export interface ModelsApiResponse {
    models?: Array<{
        name?: string;
        baseModelId?: string;
        displayName?: string;
        description?: string;
        supportedGenerationMethods?: string[];
    }>;
    nextPageToken?: string;
}

export type ApiModel = NonNullable<ModelsApiResponse["models"]>[number];

function mapCuratedLabel(modelId: string): string | undefined {
    return GOOGLE_AI_MODELS.find((m) => m.value === modelId)?.label;
}

export function normalizeGoogleModelId(model: ApiModel): string | null {
    const baseModelId = typeof model.baseModelId === "string" ? model.baseModelId.trim() : "";
    if (baseModelId) return baseModelId;

    const name = typeof model.name === "string" ? model.name.trim() : "";
    if (!name) return null;

    return name.replace(/^models\//, "") || null;
}

function dedupeModelOptions(models: ModelOption[]): ModelOption[] {
    const seen = new Set<string>();
    const deduped: ModelOption[] = [];

    for (const model of models) {
        const value = (model.value || "").trim();
        if (!value || seen.has(value)) continue;
        seen.add(value);
        deduped.push({
            value,
            label: model.label || value,
            description: model.description,
            ...(model.unavailable && { unavailable: true }),
        });
    }

    return deduped;
}

function sortModels(models: ModelOption[]): ModelOption[] {
    return [...models].sort((a, b) =>
        b.label.localeCompare(a.label, undefined, { numeric: true })
    );
}

export function buildAvailableModelOptions(models: ModelOption[]): ModelOption[] {
    return sortModels(dedupeModelOptions(models));
}

export async function fetchGoogleModels(apiKey: string): Promise<NonNullable<ModelsApiResponse["models"]> | null> {
    const collected: NonNullable<ModelsApiResponse["models"]> = [];
    let nextPageToken: string | undefined;

    do {
        const params = new URLSearchParams({ key: apiKey, pageSize: "100" });
        if (nextPageToken) params.set("pageToken", nextPageToken);

        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?${params.toString()}`);

        if (!response.ok) {
            console.error(`[Model Fetch] Failed: ${response.status} ${response.statusText}`);
            return null;
        }

        const data = await response.json() as ModelsApiResponse;
        if (Array.isArray(data.models)) {
            collected.push(...data.models);
        }

        nextPageToken = typeof data.nextPageToken === "string" && data.nextPageToken.trim()
            ? data.nextPageToken
            : undefined;
    } while (nextPageToken);

    return collected;
}

function isDraftPickerModel(model: ModelOption): boolean {
    return !model.value.includes(":") && modelSupportsTask(model, "conversation.draft");
}

function ensureModelOption(models: ModelOption[], modelId: string): ModelOption[] {
    if (!modelId || models.some((m) => m.value === modelId)) return models;
    const curatedLabel = mapCuratedLabel(modelId);
    return [{ value: modelId, label: (curatedLabel || modelId) + " (unavailable)", unavailable: true }, ...models];
}

async function getConfiguredAiModelFields(locationId?: string): Promise<ConfiguredAiModelFields | null> {
    if (!locationId) return null;

    const normalize = (value: string | null | undefined) => {
        const trimmed = typeof value === "string" ? value.trim() : "";
        return trimmed || null;
    };

    const [siteConfig, aiDoc] = await Promise.all([
        getLocationConfig(locationId),
        settingsService.getDocument<any>({
            scopeType: "LOCATION",
            scopeId: locationId,
            domain: SETTINGS_DOMAINS.LOCATION_AI,
        }).catch(() => null),
    ]);

    if (!siteConfig && !aiDoc) {
        return null;
    }

    const payload = aiDoc?.payload && typeof aiDoc.payload === "object" ? aiDoc.payload : {};
    const general = normalize((payload as any).googleAiModel) || normalize(siteConfig?.googleAiModel);

    return {
        googleAiModel: general,
        googleAiModelDraft: normalize((payload as any).googleAiModelDraft) || general,
        googleAiModelExtraction: normalize((payload as any).googleAiModelExtraction) || normalize(siteConfig?.googleAiModelExtraction),
        googleAiModelDesign: normalize((payload as any).googleAiModelDesign) || normalize(siteConfig?.googleAiModelDesign),
        googleAiModelTranscription: normalize((payload as any).googleAiModelTranscription) || normalize((siteConfig as any)?.googleAiModelTranscription),
        googleAiModelTranslation: normalize((payload as any).googleAiModelTranslation) || normalize((siteConfig as any)?.googleAiModelTranslation),
    };
}

function getConfiguredDefaultForKind(fields: ConfiguredAiModelFields | null, kind: AiModelDefaultKind): string | null {
    if (!fields) return null;

    if (kind === "draft") {
        return fields.googleAiModelDraft || fields.googleAiModel || null;
    }

    if (kind === "general") {
        return fields.googleAiModel || null;
    }

    if (kind === "extraction") {
        return fields.googleAiModelExtraction || fields.googleAiModel || null;
    }

    if (kind === "design") {
        return fields.googleAiModelDesign || fields.googleAiModel || null;
    }

    if (kind === "imageGeneration") {
        return null;
    }

    if (kind === "transcription") {
        return fields.googleAiModelTranscription || null;
    }

    if (kind === "translation") {
        return fields.googleAiModelTranslation || null;
    }

    return fields.googleAiModel || null;
}

export async function getAvailableModels(locationId?: string): Promise<ModelOption[]> {
    const models = await getStoredProviderModelOptions({ provider: "google_gemini",
        scopeType: locationId ? "LOCATION" : "GLOBAL", scopeId: locationId || "global" });
    return sortModels(models);
}

export async function resolveAiDraftDefaultModel(locationId?: string, models?: ModelOption[]): Promise<string> {
    return resolveAiModelDefault(locationId, "draft", models);
}

export async function resolveAiModelDefault(
    locationId?: string,
    kind: AiModelDefaultKind = "general",
    models?: ModelOption[]
): Promise<string> {
    const configuredFields = await getConfiguredAiModelFields(locationId);
    const configured = getConfiguredDefaultForKind(configuredFields, kind);
    // Keep an invalid saved choice visible. Dispatch must reject it against the current account.
    if (configured) return configured;
    const available = models ?? await getAvailableModels(locationId);
    const task = kind === "imageGeneration" ? "property.image.generation"
        : kind === "transcription" ? "audio.transcription" : "general.text";
    const eligible = new Set(available.filter(m => !m.unavailable && modelSupportsTask(m, task)).map(m => m.value));
    const order = kind === "imageGeneration" ? [GEMINI_IMAGE_FAST_DEFAULT, GEMINI_IMAGE_GENERAL_DEFAULT, GEMINI_IMAGE_LEGACY_FALLBACK]
        : kind === "translation" ? [GEMINI_FLASH_LITE_LATEST_ALIAS, GEMINI_DRAFT_FAST_DEFAULT, GEMINI_FLASH_LATEST_ALIAS, GEMINI_FLASH_STABLE_FALLBACK]
        : kind === "draft" || kind === "transcription" ? [GEMINI_DRAFT_FAST_DEFAULT, GEMINI_FLASH_STABLE_FALLBACK]
        : [GEMINI_FLASH_LATEST_ALIAS, GEMINI_FLASH_STABLE_FALLBACK, GEMINI_DRAFT_FAST_DEFAULT];
    return order.find(id => eligible.has(id)) ?? "";
}

export async function getAiDraftModelPickerState(locationId?: string, userId?: string): Promise<{ models: ModelOption[]; defaultModel: string }> {
    if (!locationId) return { models: [], defaultModel: "" };
    const { getChatGptSubscriptionModelPickerState } = await import("@/lib/ai/chatgpt-subscription");
    const { readLocationAiRouting } = await import("./routing-store");
    const [google, openAI, subscription, routing] = await Promise.all([
        getStoredProviderModelOptions({ provider: "google_gemini", scopeType: "LOCATION", scopeId: locationId, taskId: "conversation.draft" }),
        getStoredProviderModelOptions({ provider: "openai_api", scopeType: "LOCATION", scopeId: locationId, taskId: "conversation.draft" }),
        getChatGptSubscriptionModelPickerState(locationId, userId), readLocationAiRouting(locationId),
    ]);
    const kinds = new Set(routing.settings.chain.map(step => step.kind));
    const models = dedupeModelOptions([
        ...(kinds.has("gemini_key") ? google : []),
        ...(kinds.has("openai_key") ? openAI : []),
        ...(kinds.has("chatgpt_subscription") || kinds.has("device_codex") ? subscription.models : []),
    ]);
    return { models, defaultModel: "" }; // The composer supplies the Location order option.
}

export function buildAiDraftModelPickerStateResult(
    googleModels: ModelOption[],
    openAiModels: ModelOption[],
    googleDefaultModel: string,
    openAiDefaultModel?: string | null
): { models: ModelOption[]; defaultModel: string } {
    const openAiDefault = String(openAiDefaultModel || "").trim();
    const mergedModels = dedupeModelOptions([
        ...googleModels,
        ...openAiModels,
    ]);
    const defaultModel = openAiDefault && mergedModels.some((model) => model.value === openAiDefault)
        ? openAiDefault
        : googleDefaultModel;

    return {
        models: mergedModels,
        defaultModel,
    };
}

export async function getAiModelPickerState(
    locationId?: string,
    kind: AiModelDefaultKind = "general"
): Promise<{ models: ModelOption[]; defaultModel: string }> {
    const allModels = await getAvailableModels(locationId);
    const draftModels = sortModels(allModels.filter(isDraftPickerModel));
    const defaultModel = await resolveAiModelDefault(locationId, kind, draftModels);

    return {
        models: ensureModelOption(draftModels, defaultModel),
        defaultModel
    };
}

export function buildAiModelPickerDefaultsResult(
    pickerModels: ModelOption[],
    openAiModels: ModelOption[],
    defaults: Record<AiModelDefaultKind, string>,
    options: { textDefaultModel?: string | null } = {}
): {
    models: ModelOption[];
    defaults: Record<AiModelDefaultKind, string>;
} {
    const textDefaultModel = String(options.textDefaultModel || "").trim();
    const textDefaultAvailable = !!textDefaultModel
        && [...pickerModels, ...openAiModels].some((model) => !model.unavailable && model.value === textDefaultModel);
    const resolvedDefaults = textDefaultAvailable
        ? {
            ...defaults,
            general: textDefaultModel,
            draft: textDefaultModel,
        }
        : defaults;

    const availableValues = new Set([...pickerModels, ...openAiModels].filter(m => !m.unavailable).map((model) => model.value));
    const configuredOption = (value: string) => {
        const available = availableValues.has(value);
        const baseLabel = mapCuratedLabel(value) || value;
        return {
            value,
            label: available ? baseLabel : `${baseLabel} (currently unavailable)`,
            ...(!available && { unavailable: true }),
            description: available ? undefined : "Saved selection preserved; reconnect the provider or choose another compatible model.",
        };
    };
    const models = dedupeModelOptions([
        ...pickerModels,
        ...openAiModels,
        configuredOption(resolvedDefaults.general),
        configuredOption(resolvedDefaults.draft),
        configuredOption(resolvedDefaults.extraction),
        configuredOption(resolvedDefaults.design),
        configuredOption(resolvedDefaults.imageGeneration),
        configuredOption(resolvedDefaults.transcription),
        configuredOption(resolvedDefaults.translation),
    ]);

    return {
        models: sortModels(models),
        defaults: resolvedDefaults,
    };
}

export async function getAiModelPickerDefaults(locationId?: string, userId?: string): Promise<{
    models: ModelOption[];
    defaults: Record<AiModelDefaultKind, string>;
}> {
    const allModels = await getAvailableModels(locationId);
    const pickerModels = sortModels(allModels.filter(isDraftPickerModel));
    const { getOpenAiImageModelPickerState, getOpenAiTextModelPickerState, hasOpenAiApiKey } = await import("@/lib/ai/openai-models");
    const {
        getChatGptSubscriptionImageModelPickerState,
        getChatGptSubscriptionModelPickerState,
    } = await import("@/lib/ai/chatgpt-subscription");
    const openAiAvailable = await hasOpenAiApiKey(locationId);
    const [openAiState, openAiImageState, chatGptSubscriptionState, chatGptSubscriptionImageState] = await Promise.all([
        openAiAvailable
            ? getOpenAiTextModelPickerState(locationId)
            : Promise.resolve({ models: [] as ModelOption[], defaultModel: "" }),
        openAiAvailable
            ? getOpenAiImageModelPickerState(locationId)
            : Promise.resolve({ models: [] as ModelOption[], defaultModel: "" }),
        getChatGptSubscriptionModelPickerState(locationId, userId),
        getChatGptSubscriptionImageModelPickerState(),
    ]);

    const [general, draft, extraction, design, imageGeneration, transcription, translation] = await Promise.all([
        resolveAiModelDefault(locationId, "general", pickerModels),
        resolveAiModelDefault(locationId, "draft", pickerModels),
        resolveAiModelDefault(locationId, "extraction", pickerModels),
        resolveAiModelDefault(locationId, "design", pickerModels),
        resolveAiModelDefault(locationId, "imageGeneration", allModels),
        resolveAiModelDefault(locationId, "transcription", pickerModels),
        resolveAiModelDefault(locationId, "translation", pickerModels),
    ]);

    return buildAiModelPickerDefaultsResult(
        pickerModels,
        [
            ...openAiState.models,
            ...openAiImageState.models,
            ...chatGptSubscriptionState.models,
            ...chatGptSubscriptionImageState.models,
        ],
        { general, draft, extraction, design, imageGeneration, transcription, translation },
        { textDefaultModel: openAiState.defaultModel }
    );
}

export async function getPropertyImageEnhancementModelCatalog(locationId?: string) {
    if (!locationId) return buildPropertyImageModelCatalog<ModelOption>([]);
    const [google, openai, configured] = await Promise.all([
        getStoredProviderModelOptions({ provider: "google_gemini", scopeType: "LOCATION", scopeId: locationId }),
        getStoredProviderModelOptions({ provider: "openai_api", scopeType: "LOCATION", scopeId: locationId, taskId: "property.image.generation" }),
        getConfiguredAiModelFields(locationId),
    ]);
    return buildPropertyImageModelCatalog(dedupeModelOptions([...google, ...openai]), {
        general: configured?.googleAiModel, extraction: configured?.googleAiModelExtraction, design: configured?.googleAiModelDesign,
    });
}
