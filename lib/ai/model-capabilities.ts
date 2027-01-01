import { modelFacts, supportsIO } from "./model-policy";
export interface AiModelDescriptor {
    value: string;
    label?: string;
    description?: string;
}

export type AiModelCapability =
    | "text"
    | "json"
    | "vision"
    | "audioInput"
    | "imageGeneration"
    | "imageEdit"
    | "embedding"
    | "tools"
    | "streaming"
    | "liveSpeechTranslation";

export type AiTaskId =
    | "conversation.draft"
    | "conversation.translation"
    | "general.text"
    | "property.import.text"
    | "property.import.vision"
    | "property.print.copy"
    | "property.translation"
    | "property.design"
    | "property.image.analysis"
    | "property.image.generation"
    | "audio.transcription"
    | "contact.requirements"
    | "contact.verification"
    | "viewing.translation"
    | "viewing.liveSpeechTranslation"
    | "viewing.insights"
    | "viewing.summary";

export interface AiTaskDefinition {
    id: AiTaskId;
    label: string;
    requiredCapabilities: AiModelCapability[];
    description?: string;
}

export interface PropertyImageModelDefaults {
    analysis: string;
    generation: string;
}

export interface PropertyImageModelCatalog<T extends AiModelDescriptor = AiModelDescriptor> {
    analysisModels: T[];
    generationModels: T[];
    defaults: PropertyImageModelDefaults;
}

function normalizeModelValue(value: string | null | undefined): string {
    return String(value || "").trim();
}

export function isLikelyPropertyImageGenerationModel(model: AiModelDescriptor): boolean {
    return supportsIO(model.value, ["text", "image"], "image");
}

export function isLikelyPropertyImageAnalysisModel(model: AiModelDescriptor): boolean {
    return !model.value.includes(":") && supportsIO(model.value, ["text", "image"], "text");
}

export function getModelCapabilities(model: AiModelDescriptor): AiModelCapability[] {
    const facts = modelFacts(model.value);
    if (!facts) return [];
    const result: AiModelCapability[] = [];
    if (supportsIO(model.value, ["text"], "text")) result.push("text");
    if (facts.structured) result.push("json");
    if (supportsIO(model.value, ["image"], "text")) result.push("vision");
    if (facts.input.includes("audio")) result.push("audioInput");
    if (facts.output.includes("image")) result.push("imageGeneration");
    if (supportsIO(model.value, ["image"], "image")) result.push("imageEdit");
    if (facts.streaming) result.push("streaming");
    if (facts.interpreter) result.push("liveSpeechTranslation");
    return result;
}

export const AI_TASK_DEFINITIONS: Record<AiTaskId, AiTaskDefinition> = {
    "conversation.draft": {
        id: "conversation.draft",
        label: "AI drafts and replies",
        requiredCapabilities: ["text", "json"],
    },
    "conversation.translation": {
        id: "conversation.translation",
        label: "Conversation translation",
        requiredCapabilities: ["text", "json"],
    },
    "general.text": {
        id: "general.text",
        label: "General text generation",
        requiredCapabilities: ["text", "json"],
    },
    "property.import.text": {
        id: "property.import.text",
        label: "Property import text extraction",
        requiredCapabilities: ["text", "json"],
    },
    "property.import.vision": {
        id: "property.import.vision",
        label: "Property import screenshot vision",
        requiredCapabilities: ["vision", "json"],
    },
    "property.print.copy": {
        id: "property.print.copy",
        label: "Property print copy",
        requiredCapabilities: ["text", "json"],
    },
    "property.translation": {
        id: "property.translation",
        label: "Property translation",
        requiredCapabilities: ["text", "json"],
    },
    "property.design": {
        id: "property.design",
        label: "Design and content generation",
        requiredCapabilities: ["text", "json"],
    },
    "property.image.analysis": {
        id: "property.image.analysis",
        label: "Property image analysis",
        requiredCapabilities: ["vision", "json"],
    },
    "property.image.generation": {
        id: "property.image.generation",
        label: "Property image generation and editing",
        requiredCapabilities: ["imageGeneration"],
    },
    "audio.transcription": {
        id: "audio.transcription",
        label: "Audio transcription",
        requiredCapabilities: ["audioInput"],
    },
    "contact.requirements": {
        id: "contact.requirements",
        label: "Contact requirements intelligence",
        requiredCapabilities: ["text", "json"],
    },
    "contact.verification": {
        id: "contact.verification",
        label: "Contact profile verification",
        requiredCapabilities: ["text", "json"],
    },
    "viewing.translation": {
        id: "viewing.translation",
        label: "Viewing-session translation",
        requiredCapabilities: ["text", "json"],
    },
    "viewing.liveSpeechTranslation": {
        id: "viewing.liveSpeechTranslation",
        label: "Live speech translation",
        requiredCapabilities: ["liveSpeechTranslation"],
    },
    "viewing.insights": {
        id: "viewing.insights",
        label: "Viewing-session insights",
        requiredCapabilities: ["text", "json"],
    },
    "viewing.summary": {
        id: "viewing.summary",
        label: "Viewing-session summary",
        requiredCapabilities: ["text", "json"],
    },
};

export function modelSupportsTask(model: AiModelDescriptor, taskId: AiTaskId): boolean {
    const task = AI_TASK_DEFINITIONS[taskId];
    if (!task) return false;
    if (taskId === "audio.transcription") return supportsIO(model.value, ["audio"], "text");
    if (taskId === "property.image.analysis") return isLikelyPropertyImageAnalysisModel(model);

    const capabilities = new Set(getModelCapabilities(model));
    return task.requiredCapabilities.every((capability) => capabilities.has(capability));
}

export function filterModelsForTask<T extends AiModelDescriptor>(models: readonly T[], taskId: AiTaskId): T[] {
    return models.filter((model) => modelSupportsTask(model, taskId));
}

export function filterPropertyImageAnalysisModels<T extends AiModelDescriptor>(models: readonly T[]): T[] {
    return filterModelsForTask(models, "property.image.analysis").filter((model) => isLikelyPropertyImageAnalysisModel(model));
}

export function filterPropertyImageGenerationModels<T extends AiModelDescriptor>(models: readonly T[]): T[] {
    return filterModelsForTask(models, "property.image.generation").filter((model) => isLikelyPropertyImageGenerationModel(model));
}

function resolvePreferredModel<T extends AiModelDescriptor>(
    models: readonly T[],
    preferredValues: Array<string | null | undefined>
): string {
    const allowed = new Set(models.map((model) => normalizeModelValue(model.value)).filter(Boolean));

    for (const preferred of preferredValues) {
        const normalized = normalizeModelValue(preferred);
        if (normalized && allowed.has(normalized)) {
            return normalized;
        }
    }

    return normalizeModelValue(models[0]?.value);
}

export function buildPropertyImageModelCatalog<T extends AiModelDescriptor>(
    models: readonly T[],
    defaults?: {
        general?: string | null;
        extraction?: string | null;
        design?: string | null;
        imageGeneration?: string | null;
    }
): PropertyImageModelCatalog<T> {
    const analysisModels = filterPropertyImageAnalysisModels(models);
    const generationModels = filterPropertyImageGenerationModels(models);

    return {
        analysisModels,
        generationModels,
        defaults: {
            analysis: resolvePreferredModel(analysisModels, [
                defaults?.extraction,
                defaults?.general,
            ]),
            generation: resolvePreferredModel(generationModels, [
                defaults?.imageGeneration,
                defaults?.design,
                defaults?.general,
            ]),
        },
    };
}
