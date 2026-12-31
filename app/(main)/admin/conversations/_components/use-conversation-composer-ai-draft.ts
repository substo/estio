import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { useAiModelCatalog } from "@/components/ai/use-ai-model-catalog";
import { usePersistentAiModelSelection } from "@/components/ai/use-persistent-ai-model-selection";
import { Conversation } from "@/lib/ghl/conversations";
import {
    DEFAULT_REPLY_LANGUAGE,
    getReplyLanguageLabel,
    normalizeReplyLanguage,
    REPLY_LANGUAGE_AUTO_VALUE,
} from "@/lib/ai/reply-language-options";
import { appendAiStreamText } from "@/lib/ai/stream-text";
import {
    DEFAULT_DRAFT_OUTPUT_LENGTH,
    DRAFT_OUTPUT_LENGTH_STORAGE_KEY,
    normalizeDraftOutputLength,
    type DraftOutputLength,
} from "@/lib/ai/draft-output-length";
import {
    getConversationLanguageSourceLabel,
    resolveConversationLanguageContext,
} from "@/lib/conversations/language-context";
import {
    LOCATION_AI_ORDER,
    resolveComposerDraftModelOverride,
    selectComposerFinalDraftText,
    type ComposerAiDraftFeedback,
    type DraftChunkHandler,
    type GenerateDraftResult,
} from "./conversation-draft-generation";

type GenerateDraft = (
    instruction?: string,
    model?: string,
    draftLanguage?: string | null,
    baseDraft?: string | null,
    channel?: "SMS" | "Email" | "WhatsApp" | "SMS_RELAY" | null,
    onChunk?: DraftChunkHandler,
    outputLength?: DraftOutputLength
) => Promise<GenerateDraftResult | null>;

type SetReplyLanguageOverride = (
    replyLanguage: string | null
) => Promise<{ success: boolean; error?: string; replyLanguageOverride?: string | null }>;

interface UseConversationComposerAiDraftArgs {
    replyContextKey: string;
    conversation: Conversation | null;
    draft: string;
    isUnavailable: boolean;
    insertDraftSeed?: { key: string; body: string } | null;
    onDraftChange: (draft: string) => void;
    onGenerateDraft?: GenerateDraft;
    selectedChannel?: "SMS" | "Email" | "WhatsApp" | "SMS_RELAY" | null;
    onSetReplyLanguageOverride?: SetReplyLanguageOverride;
    onModelChange?: (model: string) => void;
    translationTargetLanguageLabel?: string | null;
    viewingLanguageLabel?: string | null;
}

function getAgentDraftLanguage() {
    if (typeof window === "undefined") return DEFAULT_REPLY_LANGUAGE;
    return normalizeReplyLanguage(window.navigator.language || "") || DEFAULT_REPLY_LANGUAGE;
}

function logComposerDraftTiming(event: string, fields: Record<string, unknown> = {}) {
    if (typeof console === "undefined") return;
    console.info("[AI Draft Timing]", JSON.stringify({
        event,
        ts: new Date().toISOString(),
        ...fields,
    }));
}

export function useConversationComposerAiDraft({
    replyContextKey,
    conversation,
    draft,
    isUnavailable,
    insertDraftSeed,
    onDraftChange,
    onGenerateDraft,
    selectedChannel,
    onSetReplyLanguageOverride,
    onModelChange,
    translationTargetLanguageLabel,
    viewingLanguageLabel,
}: UseConversationComposerAiDraftArgs): {
    generatingDraft: boolean;
    modelSelection: string;
    selectedModel: string;
    handleModelChange: (model: string) => void;
    availableModels: ReturnType<typeof useAiModelCatalog>["models"];
    outputLength: DraftOutputLength;
    handleOutputLengthChange: (value: string) => void;
    selectedReplyLanguage: string;
    setSelectedReplyLanguage: Dispatch<SetStateAction<string>>;
    replyLanguageOpen: boolean;
    setReplyLanguageOpen: Dispatch<SetStateAction<boolean>>;
    savingReplyLanguage: boolean;
    handleAiDraft: (instructionOverride?: string, baseDraftOverride?: string | null) => Promise<void>;
    latestAiDraftFeedback: ComposerAiDraftFeedback | null;
    canUndoAiDraft: boolean;
    undoAiDraft: () => void;
    handleManualDraftChange: (draft: string) => void;
    stopApplyingAiDraft: () => void;
    clearAiDraftState: () => void;
    handleReplyLanguageSelect: (value: string) => Promise<void>;
    selectedReplyLanguageLabel: string;
    agentWorkingLanguage: string;
    resolvedDraftLanguageLabel: string;
    resolvedSendLanguage: string;
    resolvedSendLanguageLabel: string;
    resolvedViewingLanguageLabel: string;
    replyLanguageSourceHint: string;
    autoTranslateTargetLabel: string;
} {
    const [generatingDraft, setGeneratingDraft] = useState(false);
    const { models, selectionScope, loading } = useAiModelCatalog(true);
    const availableModels = useMemo(() => [{ value: LOCATION_AI_ORDER, label: "Location AI order" }, ...models], [models]);
    const { selectedModel: modelSelection, handleModelChange } = usePersistentAiModelSelection({
        usageKey: "conversation.draft." + (selectionScope || "loading"),
        models: availableModels,
        defaultModel: LOCATION_AI_ORDER,
    });
    const selectedModel = resolveComposerDraftModelOverride(modelSelection) ?? "";
    const [selectedReplyLanguage, setSelectedReplyLanguage] = useState<string>(
        conversation?.replyLanguageOverride || REPLY_LANGUAGE_AUTO_VALUE
    );
    const [replyLanguageOpen, setReplyLanguageOpen] = useState(false);
    const [savingReplyLanguage, setSavingReplyLanguage] = useState(false);
    const [agentDraftLanguage, setAgentDraftLanguage] = useState<string>(DEFAULT_REPLY_LANGUAGE);
    const [outputLength, setOutputLength] = useState<DraftOutputLength>(DEFAULT_DRAFT_OUTPUT_LENGTH);
    const [latestAiDraftFeedback, setLatestAiDraftFeedback] = useState<ComposerAiDraftFeedback | null>(null);
    const [aiDraftRestorePoint, setAiDraftRestorePoint] = useState<{
        previousDraft: string;
        generatedDraft: string;
        previousFeedback: ComposerAiDraftFeedback | null;
    } | null>(null);
    const activeDraftRequestRef = useRef<{ previousDraft: string } | null>(null);
    const latestDraftRef = useRef(draft);

    const appliedInsertDraftSeedKeyRef = useRef<string | null>(null);
    const canGenerateDraft = !!onGenerateDraft && !isUnavailable;
    const replyScope = useMemo(() => ({ replyContextKey, canGenerateDraft }), [replyContextKey, canGenerateDraft]);
    const currentReplyScopeRef = useRef<typeof replyScope | null>(null);

    const stopApplyingAiDraft = useCallback(() => {
        activeDraftRequestRef.current = null;
        setGeneratingDraft(false);
    }, []);

    const clearAiDraftState = useCallback(() => {
        stopApplyingAiDraft();
        setAiDraftRestorePoint(null);
        setLatestAiDraftFeedback(null);
    }, [stopApplyingAiDraft]);

    const handleManualDraftChange = (nextDraft: string) => {
        stopApplyingAiDraft();
        latestDraftRef.current = nextDraft;
        setAiDraftRestorePoint(null);
        if (!nextDraft.trim()) setLatestAiDraftFeedback(null);
        onDraftChange(nextDraft);
    };

    useLayoutEffect(() => {
        currentReplyScopeRef.current = replyScope;
        clearAiDraftState();
        return () => {
            currentReplyScopeRef.current = null;
            activeDraftRequestRef.current = null;
        };
    }, [replyScope, clearAiDraftState]);

    useLayoutEffect(() => {
        latestDraftRef.current = draft;
        const request = activeDraftRequestRef.current;
        if (request && request.previousDraft !== draft) stopApplyingAiDraft();
        setAiDraftRestorePoint((point) => point?.generatedDraft === draft ? point : null);
        if (!draft.trim()) setLatestAiDraftFeedback(null);
    }, [draft, stopApplyingAiDraft]);

    useEffect(() => {
        onModelChange?.(selectedModel);
    }, [selectedModel, onModelChange]);

    useEffect(() => {
        setAgentDraftLanguage(getAgentDraftLanguage());
        try {
            setOutputLength(normalizeDraftOutputLength(
                window.localStorage.getItem(DRAFT_OUTPUT_LENGTH_STORAGE_KEY)
            ));
        } catch {
            setOutputLength(DEFAULT_DRAFT_OUTPUT_LENGTH);
        }
    }, []);

    const handleOutputLengthChange = (value: string) => {
        const nextValue = normalizeDraftOutputLength(value);
        setOutputLength(nextValue);
        try {
            window.localStorage.setItem(DRAFT_OUTPUT_LENGTH_STORAGE_KEY, nextValue);
        } catch {
            // The preference remains active for this session when storage is unavailable.
        }
    };

    useLayoutEffect(() => {
        if (!insertDraftSeed?.key) return;
        if (appliedInsertDraftSeedKeyRef.current === insertDraftSeed.key) return;
        appliedInsertDraftSeedKeyRef.current = insertDraftSeed.key;
        const nextBody = String(insertDraftSeed.body || "");
        clearAiDraftState();
        if (nextBody !== latestDraftRef.current) {
            setAiDraftRestorePoint({
                previousDraft: latestDraftRef.current,
                generatedDraft: nextBody,
                previousFeedback: latestAiDraftFeedback,
            });
        }
        latestDraftRef.current = nextBody;
        onDraftChange(nextBody);
    }, [insertDraftSeed?.key, insertDraftSeed?.body, onDraftChange, clearAiDraftState, latestAiDraftFeedback]);

    useEffect(() => {
        setSelectedReplyLanguage(conversation?.replyLanguageOverride || REPLY_LANGUAGE_AUTO_VALUE);
    }, [conversation?.id, conversation?.replyLanguageOverride]);

    const handleAiDraft = async (instructionOverride?: string, baseDraftOverride?: string | null) => {
        if (loading || !selectionScope) {
            toast.error(loading ? "Checking available models. Try again in a moment."
                : "Could not check the models for this account. Reload and try again.");
            return;
        }
        if (selectedModel.startsWith("chatgpt_subscription:") && !models.some(m => m.value === selectedModel)) {
            toast.error("This model is no longer available. Choose another model or Location AI order.");
            return;
        }
        if (!onGenerateDraft || !canGenerateDraft || activeDraftRequestRef.current) return;
        if (currentReplyScopeRef.current !== replyScope || latestDraftRef.current !== draft) return;
        const startedAt = Date.now();
        let firstChunkMs: number | null = null;
        const instruction = String(instructionOverride || "").trim() || undefined;
        const baseDraft = typeof baseDraftOverride === "string" && baseDraftOverride.trim()
            ? baseDraftOverride.trim()
            : null;
        const request = { previousDraft: draft };
        activeDraftRequestRef.current = request;
        logComposerDraftTiming("client_click_start", {
            conversationId: conversation?.id || null,
            hasInstructionOverride: !!instruction,
            hasBaseDraft: !!baseDraft,
        });
        setGeneratingDraft(true);
        try {
            const modelOverride = selectedModel || undefined;
            let streamedBuffer = "";
            const result = await onGenerateDraft(
                instruction,
                modelOverride,
                agentDraftLanguage,
                baseDraft,
                selectedChannel || null,
                (chunk, event) => {
                    if (activeDraftRequestRef.current !== request) return;
                    if (event?.reset) {
                        streamedBuffer = "";
                        logComposerDraftTiming("client_stream_reset", {
                            conversationId: conversation?.id || null,
                            reason: "truncation_retry",
                        });
                        return;
                    }
                    if (!chunk) return;
                    if (firstChunkMs === null) {
                        firstChunkMs = Date.now() - startedAt;
                        logComposerDraftTiming("client_first_chunk", {
                            conversationId: conversation?.id || null,
                            firstChunkMs,
                        });
                    }
                    streamedBuffer = appendAiStreamText(streamedBuffer, chunk);
                },
                outputLength
            );
            if (activeDraftRequestRef.current !== request) return;
            if (result?.truncated) {
                toast.error("The AI response reached its length limit. Your draft is unchanged.");
                logComposerDraftTiming("client_truncated_result_rejected", {
                    conversationId: conversation?.id || null,
                    elapsedMs: Date.now() - startedAt,
                    streamedChars: streamedBuffer.length,
                    model: result.model || modelOverride || selectedModel || null,
                });
                return;
            }
            const text = result?.draft || null;
            if (text?.trim()) {
                // Keep streamed text out of the editable reply until the server confirms completion.
                const selectedDraft = selectComposerFinalDraftText({
                    streamedText: streamedBuffer,
                    finalText: text,
                });
                if (selectedDraft === request.previousDraft) return;
                const feedback: ComposerAiDraftFeedback = {
                    sourceFeature: "ai_draft",
                    sourceAction: baseDraft ? "refine" : "draft",
                    aiOutput: selectedDraft.trim(),
                    agentExecutionId: result?.agentExecutionId || result?.generationId || null,
                    aiDecisionId: result?.decisionId || null,
                    traceId: result?.traceId || null,
                    skillId: result?.selectedSkillId || null,
                    model: result?.model || modelOverride || selectedModel || null,
                    reasoning: result?.reasoning || null,
                    routeReason: result?.routeReason || null,
                    requiresHumanApproval: result?.requiresHumanApproval ?? null,
                    metadata: {
                        hasInstruction: !!instruction,
                        hasBaseDraft: !!baseDraft,
                        draftLanguage: agentDraftLanguage,
                        outputLength,
                        selectedSkillId: result?.selectedSkillId || null,
                        routeReason: result?.routeReason || null,
                        requiresHumanApproval: result?.requiresHumanApproval ?? null,
                        reasoning: result?.reasoning || null,
                    },
                };
                setAiDraftRestorePoint({
                    previousDraft: request.previousDraft,
                    generatedDraft: selectedDraft,
                    previousFeedback: latestAiDraftFeedback,
                });
                setLatestAiDraftFeedback(feedback);
                latestDraftRef.current = selectedDraft;
                onDraftChange(selectedDraft);
            }
            logComposerDraftTiming("client_click_end", {
                conversationId: conversation?.id || null,
                elapsedMs: Date.now() - startedAt,
                firstChunkMs,
                receivedFinalText: !!text,
                streamedChars: streamedBuffer.length,
            });
        } catch (e) {
            logComposerDraftTiming("client_click_failed", {
                conversationId: conversation?.id || null,
                elapsedMs: Date.now() - startedAt,
                firstChunkMs,
                reason: e instanceof Error ? e.message : String(e || "Unknown error"),
            });
            console.error("Draft generation failed", e);
        } finally {
            if (activeDraftRequestRef.current === request) stopApplyingAiDraft();
        }
    };

    const handleReplyLanguageSelect = async (value: string) => {
        const nextSelection = value || REPLY_LANGUAGE_AUTO_VALUE;
        setReplyLanguageOpen(false);
        if (isUnavailable || !conversation || !onSetReplyLanguageOverride || savingReplyLanguage) return;

        const previousSelection = selectedReplyLanguage || REPLY_LANGUAGE_AUTO_VALUE;
        const normalizedReplyLanguage = normalizeReplyLanguage(nextSelection);

        setSelectedReplyLanguage(nextSelection);
        setSavingReplyLanguage(true);
        try {
            const result = await onSetReplyLanguageOverride(normalizedReplyLanguage);
            if (!result?.success) {
                setSelectedReplyLanguage(previousSelection);
                toast.error(result?.error || "Failed to save reply language.");
                return;
            }
            setSelectedReplyLanguage(result.replyLanguageOverride || REPLY_LANGUAGE_AUTO_VALUE);
        } catch (error: any) {
            setSelectedReplyLanguage(previousSelection);
            toast.error(error?.message || "Failed to save reply language.");
        } finally {
            setSavingReplyLanguage(false);
        }
    };

    const canUndoAiDraft = aiDraftRestorePoint?.generatedDraft === draft;
    const undoAiDraft = () => {
        if (!aiDraftRestorePoint || !canUndoAiDraft || activeDraftRequestRef.current) return;
        setAiDraftRestorePoint(null);
        setLatestAiDraftFeedback(aiDraftRestorePoint.previousFeedback);
        latestDraftRef.current = aiDraftRestorePoint.previousDraft;
        onDraftChange(aiDraftRestorePoint.previousDraft);
    };

    const languageContext = resolveConversationLanguageContext({
        manualOverrideLanguage: selectedReplyLanguage === REPLY_LANGUAGE_AUTO_VALUE ? null : selectedReplyLanguage,
        contactPreferredLanguage: conversation?.contactPreferredLanguage || null,
        conversationCurrentLanguage: conversation?.currentLanguage || conversation?.detectedThreadLanguage || null,
        locationDefaultLanguage: conversation?.locationDefaultReplyLanguage || DEFAULT_REPLY_LANGUAGE,
        agentWorkingLanguage: agentDraftLanguage,
        fallbackLanguage: DEFAULT_REPLY_LANGUAGE,
    });
    const selectedReplyLanguageLabel = selectedReplyLanguage === REPLY_LANGUAGE_AUTO_VALUE
        ? "Auto"
        : getReplyLanguageLabel(selectedReplyLanguage) || selectedReplyLanguage;
    const resolvedDraftLanguageLabel = getReplyLanguageLabel(agentDraftLanguage) || agentDraftLanguage || DEFAULT_REPLY_LANGUAGE;
    const autoTranslateTargetLabel = languageContext.sendLanguageLabel;
    const resolvedSendLanguageLabel = languageContext.sendLanguageLabel || translationTargetLanguageLabel || DEFAULT_REPLY_LANGUAGE;
    const resolvedViewingLanguageLabel = getReplyLanguageLabel(viewingLanguageLabel || null) || viewingLanguageLabel || DEFAULT_REPLY_LANGUAGE;
    const replyLanguageSourceHint = selectedReplyLanguage !== REPLY_LANGUAGE_AUTO_VALUE
        ? `Source: Conversation override (${getReplyLanguageLabel(selectedReplyLanguage) || selectedReplyLanguage})`
        : `Source: ${getConversationLanguageSourceLabel(languageContext.sendLanguageSource)} (${resolvedSendLanguageLabel})`;

    return {
        generatingDraft,
        modelSelection,
        selectedModel,
        handleModelChange,
        availableModels,
        outputLength,
        handleOutputLengthChange,
        selectedReplyLanguage,
        setSelectedReplyLanguage,
        replyLanguageOpen,
        setReplyLanguageOpen,
        savingReplyLanguage,
        handleAiDraft,
        latestAiDraftFeedback,
        canUndoAiDraft,
        undoAiDraft,
        handleManualDraftChange,
        stopApplyingAiDraft,
        clearAiDraftState,
        handleReplyLanguageSelect,
        selectedReplyLanguageLabel,
        agentWorkingLanguage: agentDraftLanguage,
        resolvedDraftLanguageLabel,
        resolvedSendLanguage: languageContext.sendLanguage,
        resolvedSendLanguageLabel,
        resolvedViewingLanguageLabel,
        replyLanguageSourceHint,
        autoTranslateTargetLabel,
    };
}
