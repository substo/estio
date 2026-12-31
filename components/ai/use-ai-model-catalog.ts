'use client';

import { useCallback, useEffect, useMemo, useState } from "react";
import { getAiModelPickerDefaultsAction } from "@/app/(main)/admin/conversations/actions";

export type AiModelOption = {
    value: string;
    label: string;
    description?: string;
    unavailable?: boolean;
};

export type AiModelDefaults = {
    general: string;
    draft: string;
    extraction: string;
    design: string;
    imageGeneration: string;
    transcription: string;
    translation: string;
};

const EMPTY_DEFAULTS: AiModelDefaults = {
    general: "",
    draft: "",
    extraction: "",
    design: "",
    imageGeneration: "",
    transcription: "",
    translation: "",
};

function normalizeModelOption(value: unknown): AiModelOption | null {
    if (!value || typeof value !== "object") return null;
    const source = value as Record<string, unknown>;
    const modelValue = String(source.value || "").trim();
    if (!modelValue) return null;

    const label = String(source.label || "").trim() || modelValue;
    const descriptionRaw = String(source.description || "").trim();
    return {
        value: modelValue,
        label,
        description: descriptionRaw || undefined,
        unavailable: source.unavailable === true,
    };
}

function normalizeDefaults(value: unknown): AiModelDefaults {
    if (!value || typeof value !== "object") return { ...EMPTY_DEFAULTS };
    const source = value as Record<string, unknown>;

    return {
        general: String(source.general || "").trim(),
        draft: String(source.draft || "").trim(),
        extraction: String(source.extraction || "").trim(),
        design: String(source.design || "").trim(),
        imageGeneration: String(source.imageGeneration || "").trim(),
        transcription: String(source.transcription || "").trim(),
        translation: String(source.translation || "").trim(),
    };
}

export function useAiModelCatalog(interactive = false) {
    const [selectionScope, setSelectionScope] = useState("");
    const [models, setModels] = useState<AiModelOption[]>([]);
    const [defaults, setDefaults] = useState<AiModelDefaults>({ ...EMPTY_DEFAULTS });
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;

        let lastRead = 0;
        let pending = false;
        const load = async () => {
            if (pending || Date.now() - lastRead < 60_000 || cancelled) return;
            pending = true;
            setLoading(true);
            try {
                const payload = await getAiModelPickerDefaultsAction(interactive);
                if (cancelled) return;

                const normalizedModels = Array.isArray(payload?.models)
                    ? payload.models
                        .map((item) => normalizeModelOption(item))
                        .filter((item): item is AiModelOption => !!item)
                    : [];

                lastRead = Date.now();
                setSelectionScope(payload.selectionScope || "");
                // Keep unavailable historical choices in Settings, never in the execution menu.
                setModels(normalizedModels.filter(m => !m.value.startsWith("chatgpt_subscription:") ||
                    !m.unavailable));
                setDefaults(normalizeDefaults(payload?.defaults));
            } catch (error) {
                if (cancelled) return;
                console.error("Failed to load AI model catalog:", error);
                setSelectionScope("");
                setModels([]);
                setDefaults({ ...EMPTY_DEFAULTS });
            } finally {
                pending = false;
                if (!cancelled) setLoading(false);
            }
        };

        void load();
        window.addEventListener("focus", load);
        const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60 * 60 * 1000);
        return () => {
            cancelled = true;
            window.removeEventListener("focus", load);
            window.clearInterval(timer);
        };
    }, [interactive]);

    const modelValues = useMemo(() => new Set(models.map((model) => model.value)), [models]);

    const resolveModelForKind = useCallback((
        kind: keyof AiModelDefaults,
        fallbackModel?: string | null
    ) => {
        const preferred = String(defaults[kind] || "").trim();
        if (preferred && modelValues.has(preferred)) return preferred;

        const fallback = String(fallbackModel || "").trim();
        if (fallback && modelValues.has(fallback)) return fallback;

        return models[0]?.value || "";
    }, [defaults, modelValues, models]);

    return {
        models,
        defaults,
        loading,
        selectionScope,
        resolveModelForKind,
    };
}
