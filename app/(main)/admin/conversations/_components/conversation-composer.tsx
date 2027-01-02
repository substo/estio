import { toast } from "sonner";
import { useCrmRealm } from "../../_components/crm-realm";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Conversation } from "@/lib/ghl/conversations";
import {
    REPLY_LANGUAGE_AUTO_VALUE,
    REPLY_LANGUAGE_OPTIONS,
} from "@/lib/ai/reply-language-options";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Languages, SlidersHorizontal, CalendarClock, Check, ChevronsUpDown, Loader2, Send, Paperclip, Mic, Square, Sparkles, Wand2, PhoneOutgoing, X, RotateCcw, MessageSquare, NotebookPen, ShieldCheck } from "lucide-react";
import { SuggestionBubbles } from "./suggestion-bubbles";
import { AiModelSelect } from "@/components/ai/ai-model-select";
import { getSmsSegmentInfo } from "@/lib/sms/segments";
import { languagesMatch } from "@/lib/conversations/language-context";
import {
    type ComposerChannel,
    useConversationComposerTranslationPreview,
} from "./use-conversation-composer-translation-preview";
import { useConversationComposerChannel } from "./use-conversation-composer-channel";
import { useConversationComposerMedia } from "./use-conversation-composer-media";
import { useConversationComposerAiDraft } from "./use-conversation-composer-ai-draft";
import { useConversationComposerSend } from "./use-conversation-composer-send";
import {
    getConversationComposerContentClassName,
    getConversationSurfaceTheme,
    type ConversationSurfaceTheme,
} from "./message-bubble-theme";
import { PropertyMessageAssist } from "./property-message-assist";
import type {
    ComposerAiDraftFeedback,
    DraftChunkHandler,
    GenerateDraftResult,
} from "./conversation-draft-generation";
import { buildComposerSuggestionBubbles } from "./conversation-composer-suggestions";
import { ConversationReplyGuidance, hasMeaningfulReplyEdit } from "./conversation-reply-guidance";
import { useChatWindowActivityNote } from "./use-chat-window-activity-note";
import {
    formatScheduleLocalSendSummary,
    getBrowserTimeZone,
    getDefaultScheduleLocalValue,
    getScheduleDelayLocalValue,
    getScheduleTimingWarning,
    parseDatetimeLocalValue,
} from "./scheduled-message-time";
import { LinkifiedText } from "./linkified-text";
import { StoSecureDeliveryIndicator } from "./sto-secure-delivery-indicator";
import {
    DRAFT_OUTPUT_LENGTH_OPTIONS,
    type DraftOutputLength,
} from "@/lib/ai/draft-output-length";

interface ConversationComposerProps {
    conversation: Conversation | null;
    draft: string;
    onDraftChange: (draft: string) => void;
    onDraftClear: () => void;
    onSendMessage: (
        text: string,
        type: ComposerChannel,
        options?: {
            carrierDeviceId?: string;
            approvalDeviceId?: string;
            translationSourceText?: string | null;
            translationTargetLanguage?: string | null;
            translationDetectedSourceLanguage?: string | null;
            agentFeedback?: ComposerAiDraftFeedback & { humanOutput: string };
        }
    ) => void | Promise<void>;
    onScheduleMessage?: (args: {
        body: string;
        channel: ComposerChannel;
        scheduledFor: string;
        scheduledTimeZone?: string | null;
        scheduledLocal?: string | null;
    }) => Promise<{ success: boolean; error?: string } | void> | void;
    onSendMedia?: (file: File, caption: string) => void | Promise<void>;
    onGenerateDraft?: (
        instruction?: string,
        model?: string,
        draftLanguage?: string | null,
        baseDraft?: string | null,
        channel?: ComposerChannel | null,
        onChunk?: DraftChunkHandler,
        outputLength?: DraftOutputLength
    ) => Promise<GenerateDraftResult | null>;
    onSetReplyLanguageOverride?: (replyLanguage: string | null) => Promise<{ success: boolean; error?: string; replyLanguageOverride?: string | null }>;
    onPreviewTranslatedReply?: (
        sourceText: string,
        channel: ComposerChannel,
        targetLanguage?: string | null,
        model?: string | null
    ) => Promise<{
        success: boolean;
        error?: string;
        targetLanguage?: string;
        sourceText?: string;
        translatedText?: string;
        detectedSourceLanguage?: string | null;
    }>;
    translationWriteEnabled?: boolean;
    suggestions?: string[];
    disabled?: boolean;
    disabledReason?: string;
    replyingToLabel?: string;
    onModelChange?: (model: string) => void;
    insertDraftSeed?: { key: string; body: string } | null;
    translationTargetLanguageLabel?: string | null;
    viewingLanguageLabel?: string | null;
    smsRelayEnabled?: boolean;
    surfaceTheme?: ConversationSurfaceTheme;
    onSelectedChannelChange?: (channel: ComposerChannel) => void;
    onAddActivityEntry?: (entryText: string, dateIso: string) => Promise<void>;
    suggestedResponseCount?: number;
    suggestedResponsesCollapsed?: boolean;
    onToggleSuggestedResponses?: () => void;
}

function getPlaceholderText(channel: ComposerChannel): string {
    const channelHints: Record<ComposerChannel, string> = {
        WhatsApp: "Write a WhatsApp message...",
        Email: "Write an email...",
        SMS: "Write a text message...",
        SMS_RELAY: "Write a device SMS...",
    };
    return channelHints[channel] || channelHints.SMS;
}

const EMPTY_COMPOSER_HEIGHT_PX = 36;
const DRAFT_COMPOSER_MIN_ROWS = 1;
const MOBILE_COMPOSER_MAX_VIEWPORT_RATIO = 0.32;
const MOBILE_COMPOSER_MAX_HEIGHT_PX = 188;
const DESKTOP_COMPOSER_MAX_HEIGHT_PX = 320;
const EMPTY_AI_INSTRUCTION = "";
const MOBILE_TOOLBAR_ICON_BUTTON_CLASS = "h-10 w-10 p-0 sm:h-7 sm:w-7";
const TOOLBAR_ICON_CLASS = "h-4 w-4 sm:h-3.5 sm:w-3.5";
const MOBILE_PRIMARY_SEND_BUTTON_CLASS = "ml-1 h-11 min-w-14 rounded-xl px-3 sm:ml-0 sm:h-7 sm:min-w-0 sm:rounded-lg";

type ReplyGuidanceSession = {
    mode: "choose" | "review";
    replyContextKey: string;
    trigger: HTMLButtonElement | null;
};

const QUICK_SCHEDULE_DELAYS = [
    { label: "5 min", minutes: 5 },
    { label: "10 min", minutes: 10 },
    { label: "15 min", minutes: 15 },
    { label: "30 min", minutes: 30 },
    { label: "1 hour", minutes: 60 },
    { label: "2 hours", minutes: 120 },
];

const CREATE_DRAFT_ACTIONS = [
    "Best next reply",
    "Short and direct",
    "Ask for budget",
    "Arrange a viewing",
    "Recommend similar properties",
];

const REFINE_DRAFT_ACTIONS = [
    "Make conversational",
    "Short and direct",
    "Warmer",
    "More formal",
    "Fix grammar",
    "Add next step",
];

type WhatsAppCallUiPhase =
    | "starting"
    | "offer_sent"
    | "ringing"
    | "accepted"
    | "ended"
    | "failed"
    | "waiting";

type WhatsAppCallUiState = {
    phase: WhatsAppCallUiPhase;
    label: string;
    detail: string;
    callAttemptId?: string | null;
    bridgeCallId?: string | null;
    whatsappCallId?: string | null;
    fallbackCallLink?: string | null;
    startedAt: number;
    updatedAt?: string | null;
};

const TERMINAL_WHATSAPP_CALL_PHASES = new Set<WhatsAppCallUiPhase>(["accepted", "ended", "failed"]);
const WHATSAPP_CALL_WAITING_AFTER_MS = 25_000;

function mapWhatsAppCallPayloadToState(
    payload: any,
    previous?: WhatsAppCallUiState | null
): WhatsAppCallUiState {
    const call = payload?.call || payload || {};
    const rawStatus = String(call.status || payload?.status || "").toLowerCase();
    const rawEvent = String(call.bridgeEvent || payload?.bridgeEvent || call.event || payload?.event || "").toLowerCase();
    const errorMessage = call.errorMessage || payload?.errorMessage || payload?.error || null;
    const bridgeCallId = call.bridgeCallId || payload?.bridgeCallId || null;
    const whatsappCallId = call.whatsappCallId || payload?.whatsappCallId || payload?.providerCallId || null;
    const callAttemptId = call.id || payload?.callAttemptId || payload?.attemptId || previous?.callAttemptId || null;
    const mediaStatus = call.mediaStatus || payload?.mediaStatus || null;
    const fallbackCallLink = call.fallbackCallLink || payload?.fallbackCallLink || payload?.bridgeCall?.fallbackCallLink || previous?.fallbackCallLink || null;
    const startedAt = previous?.startedAt || Date.now();
    let phase: WhatsAppCallUiPhase = "offer_sent";
    let label = "WhatsApp call offer sent";
    let detail = "Waiting for WhatsApp to report ringing.";

    if (rawStatus === "accepted" || rawEvent === "call_accepted" || rawEvent === "call_media_connected") {
        phase = "accepted";
        label = "WhatsApp call accepted";
        detail = mediaStatus === "audio_connected"
            ? "Audio is connected."
            : "The customer accepted. Waiting for the configured Calling API media path.";
    } else if (rawStatus === "ended" || rawEvent === "call_terminated") {
        phase = "ended";
        label = "WhatsApp call ended";
        detail = "The call lifecycle ended.";
    } else if (rawStatus === "rejected" || rawEvent === "call_rejected") {
        phase = "failed";
        label = "WhatsApp call rejected";
        detail = "The customer or WhatsApp rejected the offer.";
    } else if (rawStatus === "failed" || rawEvent === "call_failed" || rawEvent === "call_timeout" || rawEvent === "call_media_unknown" || errorMessage) {
        phase = "failed";
        label = rawEvent === "call_media_unknown"
            ? "Direct WhatsApp call did not ring"
            : rawEvent === "call_timeout"
                ? "WhatsApp call timed out"
                : "WhatsApp call failed";
        detail = errorMessage || (rawEvent === "call_media_unknown"
            ? "The provider returned a WhatsApp call id, but WhatsApp did not report ringing."
            : "The provider did not complete the call offer.");
    } else if (rawEvent === "call_ringing" || rawStatus === "ringing") {
        phase = "ringing";
        label = "WhatsApp call ringing";
        detail = "Waiting for the customer to answer or reject.";
    } else if (rawEvent === "call_offer_sent" || rawStatus === "call_attempted") {
        phase = "offer_sent";
        label = "WhatsApp call offer sent";
        detail = "Waiting for WhatsApp to report ringing. Microphone is not requested until real audio is wired.";
    }

    return {
        phase,
        label,
        detail,
        callAttemptId,
        bridgeCallId,
        whatsappCallId,
        fallbackCallLink,
        startedAt,
        updatedAt: call.updatedAt || payload?.updatedAt || null,
    };
}

function resizeComposerTextarea(textarea: HTMLTextAreaElement | null, hasDraft: boolean) {
    if (!textarea) return;
    if (typeof window === "undefined") return;

    textarea.style.height = "auto";

    if (!hasDraft) {
        textarea.style.height = `${EMPTY_COMPOSER_HEIGHT_PX}px`;
        textarea.style.overflowY = "hidden";
        return;
    }

    const computed = window.getComputedStyle(textarea);
    const lineHeight = Number.parseFloat(computed.lineHeight) || 24;
    const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0;
    const contentMinHeight = Math.ceil((lineHeight * DRAFT_COMPOSER_MIN_ROWS) + paddingTop + paddingBottom);
    const minHeight = Math.max(EMPTY_COMPOSER_HEIGHT_PX, contentMinHeight);
    const mobileViewportMax = Math.floor(window.innerHeight * MOBILE_COMPOSER_MAX_VIEWPORT_RATIO);
    const maxHeight = window.innerWidth < 640
        ? Math.max(minHeight, Math.min(MOBILE_COMPOSER_MAX_HEIGHT_PX, mobileViewportMax))
        : Math.max(minHeight, DESKTOP_COMPOSER_MAX_HEIGHT_PX);
    const nextHeight = Math.min(maxHeight, Math.max(minHeight, textarea.scrollHeight));

    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > nextHeight ? "auto" : "hidden";
}

export function ConversationComposer({
    conversation,
    draft,
    onDraftChange,
    onDraftClear,
    onSendMessage,
    onScheduleMessage,
    onSendMedia,
    onGenerateDraft,
    onSetReplyLanguageOverride,
    onPreviewTranslatedReply,
    translationWriteEnabled = false,
    suggestions = [],
    disabled = false,
    disabledReason,
    replyingToLabel,
    onModelChange,
    insertDraftSeed,
    translationTargetLanguageLabel,
    viewingLanguageLabel,
    smsRelayEnabled = false,
    surfaceTheme,
    onSelectedChannelChange,
    onAddActivityEntry,
    suggestedResponseCount = 0,
    suggestedResponsesCollapsed = false,
    onToggleSuggestedResponses,
}: ConversationComposerProps) {
    const realm = useCrmRealm();
    const canDeliver = realm === "estio";
    const isUnavailable = disabled || !conversation;
    const isRecordingRef = useRef(false);
    const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const composerHasDraft = draft.trim().length > 0;
    const [composerMode, setComposerMode] = useState<"reply" | "note">("reply");
    const isNoteMode = composerMode === "note" && !!onAddActivityEntry;
    const [aiDraftOpen, setAiDraftOpen] = useState(false);
    const [aiInstruction, setAiInstruction] = useState(EMPTY_AI_INSTRUCTION);
    const aiInstructionId = useId();
    const focusReplyOnAiPopoverClose = useRef(false);
    const aiMenuTriggerRef = useRef<HTMLButtonElement>(null);
    const skipAiPopoverRestoreFocus = useRef(false);
    const guidanceFocusRef = useRef<ReplyGuidanceSession | null>(null);
    const [guidanceSession, setGuidanceSession] = useState<ReplyGuidanceSession | null>(null);
    const [manualAiEdit, setManualAiEdit] = useState<{
        source: ComposerAiDraftFeedback;
        text: string;
        dismissed: boolean;
    } | null>(null);
    const [requestingWhatsAppCall, setRequestingWhatsAppCall] = useState(false);
    const [whatsAppCallRequestError, setWhatsAppCallRequestError] = useState<string | null>(null);
    const [whatsAppCallState, setWhatsAppCallState] = useState<WhatsAppCallUiState | null>(null);
    const [scheduleOpen, setScheduleOpen] = useState(false);
    const [scheduleLocal, setScheduleLocal] = useState(() => getDefaultScheduleLocalValue());
    const [scheduleError, setScheduleError] = useState<string | null>(null);
    const [scheduling, setScheduling] = useState(false);
    const [blockedSendReason, setBlockedSendReason] = useState<string | null>(null);
    const {
        selectedChannel,
        selectChannel,
        isWhatsAppDisabled,
        isSmsDisabled,
        isSmsRelayDisabled,
        isEmailDisabled,
        capabilities,
        channelSelectorTitle,
        noAvailableChannelReason,
    } = useConversationComposerChannel({
        conversation,
        checkDelivery: canDeliver || smsRelayEnabled || realm === "substo",
        isUnavailable,
        smsRelayEnabled,
    });
    // Substo keeps the copy workflow. Only an explicit click may request iPhone approval.
    const approvalDeviceId = realm === "substo" && smsRelayEnabled && capabilities.SMS_RELAY.available
        ? capabilities.SMS_RELAY.approvalDeviceId : undefined;
    const aiDraftChannel = canDeliver ? selectedChannel : null;
    const replyContextKey = JSON.stringify([
        realm, conversation?.id, conversation?.contactId, conversation?.locationId, conversation?.replyLanguageOverride,
        aiDraftChannel, isNoteMode, replyingToLabel,
    ]);
    const canGenerateDraft = !!onGenerateDraft && !isUnavailable && !isNoteMode;
    useLayoutEffect(() => {
        setAiDraftOpen(false);
        setAiInstruction(EMPTY_AI_INSTRUCTION);
        guidanceFocusRef.current = null;
        setGuidanceSession(null);
        setManualAiEdit(null);
    }, [replyContextKey, canGenerateDraft, insertDraftSeed?.key]);

    const {
        generatingDraft,
        modelSelection,
        selectedModel,
        handleModelChange,
        availableModels,
        outputLength,
        handleOutputLengthChange,
        selectedReplyLanguage,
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
        agentWorkingLanguage,
        resolvedSendLanguage,
        resolvedDraftLanguageLabel,
        resolvedViewingLanguageLabel,
        replyLanguageSourceHint,
        autoTranslateTargetLabel,
    } = useConversationComposerAiDraft({
        replyContextKey,
        conversation,
        draft,
        isUnavailable: isUnavailable || isNoteMode,
        insertDraftSeed,
        onDraftChange,
        onGenerateDraft,
        selectedChannel: aiDraftChannel,
        onSetReplyLanguageOverride,
        onModelChange,
        translationTargetLanguageLabel,
        viewingLanguageLabel,
    });
    const canManageReplyGuidance = canGenerateDraft && !!conversation?.id && !!conversation.contactId;
    const showReplyGuidance = canManageReplyGuidance && manualAiEdit
        && manualAiEdit.source === latestAiDraftFeedback && manualAiEdit.text === draft
        && !manualAiEdit.dismissed && hasMeaningfulReplyEdit(manualAiEdit.source.aiOutput, draft);
    const guidanceMode = guidanceSession?.replyContextKey === replyContextKey ? guidanceSession.mode : null;
    const openReplyGuidance = (mode: ReplyGuidanceSession["mode"], trigger: HTMLButtonElement | null) => {
        const session = { mode, trigger, replyContextKey };
        guidanceFocusRef.current = session;
        setGuidanceSession(session);
    };
    const closeReplyGuidance = (dismissOffer = false) => {
        if (dismissOffer && guidanceMode === "choose") {
            setManualAiEdit((edit) => edit && { ...edit, dismissed: true });
        }
        setGuidanceSession(null);
    };
    useLayoutEffect(() => {
        if (guidanceMode === "choose" && !showReplyGuidance) {
            guidanceFocusRef.current = null;
            setGuidanceSession(null);
        }
    }, [guidanceMode, showReplyGuidance]);
    const {
        addNoteText,
        setAddNoteText,
        addNoteDate,
        setAddNoteDate,
        addingNote,
        improvingNote,
        handleAddNote,
        handleImproveNote,
    } = useChatWindowActivityNote({
        conversationId: conversation?.id || "",
        contactId: conversation?.contactId,
        onAddActivityEntry,
    });
    const sendUnavailableReason = isUnavailable ? disabledReason : canDeliver ? noAvailableChannelReason || channelSelectorTitle : null;
    const whatsAppVerificationNotice = canDeliver && selectedChannel === "WhatsApp"
        && capabilities.WhatsApp.available
        && capabilities.WhatsApp.status === "unknown"
        ? capabilities.WhatsApp.label
        : null;
    const isSendUnavailable = !canDeliver || isUnavailable || !!noAvailableChannelReason || !!channelSelectorTitle;
    const carrierDeviceId = capabilities.SMS_RELAY.carrierDeviceId;
    const canScheduleChannel = canDeliver && (selectedChannel === "WhatsApp" || (selectedChannel === "SMS_RELAY" && !isSmsRelayDisabled && !carrierDeviceId));
    const {
        previewingTranslation,
        translationPreviewText,
        translationPreviewLanguage,
        translationPreviewDetectedSource,
        hasTranslationPreview,
        clearTranslationPreview,
        handlePreviewTranslation,
    } = useConversationComposerTranslationPreview({
        draft,
        isUnavailable: canDeliver ? isSendUnavailable : isUnavailable,
        selectedChannel,
        selectedReplyLanguage,
        selectedModel,
        autoReplyLanguageValue: REPLY_LANGUAGE_AUTO_VALUE,
        onPreviewTranslatedReply,
    });
    const canUseWriteTranslation = translationWriteEnabled && !!onPreviewTranslatedReply;
    const clearReplyDraft = () => {
        onDraftClear();
        clearAiDraftState();
        setAiDraftOpen(false);
        setAiInstruction(EMPTY_AI_INSTRUCTION);
        setManualAiEdit(null);
    };
    const {
        sending,
        setSending,
        handleSend,
    } = useConversationComposerSend({
        draft,
        isUnavailable: isSendUnavailable,
        isRecording: isRecordingRef,
        selectedChannel,
        selectedReplyLanguage,
        selectedModel,
        autoReplyLanguageValue: REPLY_LANGUAGE_AUTO_VALUE,
        resolvedSendLanguage,
        agentWorkingLanguage,
        canUseWriteTranslation,
        translationPreviewText,
        translationPreviewLanguage,
        translationPreviewDetectedSource,
        onPreviewTranslatedReply,
        onSendMessage: (text, channel, options) => onSendMessage(text, channel, {
            ...options, ...(channel === "SMS_RELAY" && carrierDeviceId ? { carrierDeviceId } : {}),
        }),
        onDraftClear: clearReplyDraft,
        clearTranslationPreview,
    });
    const linkedWhatsApp = realm === "substo" && capabilities.WhatsApp.available && capabilities.WhatsApp.linkedWhatsApp;
    const sendLinkedReply = async () => {
        if (!linkedWhatsApp || isUnavailable || sending || generatingDraft || !draft.trim()) return;
        setSending(true);
        try {
            await onSendMessage(draft.trim(), "WhatsApp");
            clearReplyDraft();
            clearTranslationPreview();
        } catch {
            // Keep the draft if the server refuses the request.
        } finally { setSending(false); }
    };
    const requestSmsApproval = async () => {
        if (!approvalDeviceId || isUnavailable || sending || generatingDraft || !draft.trim()) return;
        setSending(true);
        try {
            await onSendMessage(draft.trim(), "SMS_RELAY", { approvalDeviceId });
            clearReplyDraft();
            clearTranslationPreview();
        } catch {
            // The parent displays the send error. Keep the draft for review.
        } finally {
            setSending(false);
        }
    };
    const copyReply = async (text: string) => {
        if (isUnavailable || !text.trim()) return;
        try {
            await navigator.clipboard.writeText(text);
            toast.success("Copied to clipboard.");
        } catch {
            toast.error("Clipboard unavailable. Select the text and copy it manually.");
        }
    };
    const getBlockedSendReason = () => {
        if (!draft.trim()) return "Write a message before sending.";
        if (isRecordingRef.current) return "Stop recording before sending a text message.";
        if (sendUnavailableReason) return sendUnavailableReason;
        if (isUnavailable) return "Composer unavailable until a contact is selected.";
        return null;
    };
    const handleSendButtonPress = (mode: "original" | "translated") => {
        if (!canDeliver) return;
        const reason = getBlockedSendReason();
        if (reason) {
            setBlockedSendReason(reason);
            return;
        }
        setBlockedSendReason(null);
        stopApplyingAiDraft();
        void handleSend(mode);
    };
    const sendButtonBlocked = isSendUnavailable || isRecordingRef.current || !draft.trim();
    const sendButtonBlockedClassName = sendButtonBlocked ? "opacity-60" : "";
    const {
        fileInputRef,
        isRecording,
        setIsRecording,
        handleMediaPickClick,
        handleMediaSelected,
        handleRecordToggle,
    } = useConversationComposerMedia({
        draft,
        isUnavailable,
        selectedChannel,
        sending,
        setSending,
        onSendMedia: canDeliver && onSendMedia ? (file, caption) => {
            stopApplyingAiDraft();
            return onSendMedia(file, caption);
        } : undefined,
        onDraftClear: clearReplyDraft,
    });
    isRecordingRef.current = isRecording;
    const noteHasDraft = addNoteText.trim().length > 0;
    const textareaValue = isNoteMode ? addNoteText : draft;
    const textareaHasDraft = isNoteMode ? noteHasDraft : composerHasDraft;
    const noteModeShellClassName = "border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-notice-bg)_80%,var(--form-surface))] focus-within:ring-2 focus-within:ring-[color:color-mix(in_srgb,var(--form-notice)_20%,transparent)] focus-within:border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)]";

    useEffect(() => {
        setIsRecording(false);
        setWhatsAppCallRequestError(null);
        setWhatsAppCallState(null);
        clearTranslationPreview();
    }, [clearTranslationPreview, conversation?.id, setIsRecording]);

    useEffect(() => {
        resizeComposerTextarea(composerTextareaRef.current, textareaHasDraft);
    }, [textareaHasDraft, textareaValue]);

    useEffect(() => {
        const handleResize = () => {
            resizeComposerTextarea(composerTextareaRef.current, textareaHasDraft);
        };

        window.addEventListener("resize", handleResize);
        return () => window.removeEventListener("resize", handleResize);
    }, [textareaHasDraft]);

    const willAutoTranslate = canUseWriteTranslation
        && !!onPreviewTranslatedReply
        && !languagesMatch(agentWorkingLanguage, resolvedSendLanguage);

    const smsSegmentInfo = getSmsSegmentInfo(draft);
    const showSmsRelaySegmentInfo = canDeliver && selectedChannel === "SMS_RELAY" && draft.length > 0;
    const smsRelaySegmentLabel = `${smsSegmentInfo.segments || 1} SMS part${(smsSegmentInfo.segments || 1) === 1 ? "" : "s"} · ${smsSegmentInfo.remaining} left`;
    const smsRelaySegmentTone = smsSegmentInfo.encoding === "unicode"
        ? "text-form-notice"
        : smsSegmentInfo.segments > 1
            ? "text-form-muted"
            : "text-form-muted";
    const smsRelaySegmentTitle = smsSegmentInfo.encoding === "unicode"
        ? "Unicode characters, emoji, or smart punctuation reduce SMS capacity to 70 characters for one part and 67 per multipart segment."
        : smsSegmentInfo.segments > 1
            ? "This SMS will be sent as multipart SMS."
            : "SMS segment estimate.";
    const composerContentClassName = getConversationComposerContentClassName();
    const resolvedSurfaceTheme = surfaceTheme || getConversationSurfaceTheme(canDeliver ? selectedChannel : "default");
    const aiActionLabel = composerHasDraft ? "Refine" : "Draft";
    const aiCustomPlaceholder = composerHasDraft
        ? "Example: Keep the date and shorten the opening."
        : "Example: Confirm the appointment time.";
    const aiDraftBusy = sending || scheduling || isRecording;
    const aiQuickActions = composerHasDraft
        ? REFINE_DRAFT_ACTIONS
        : canDeliver ? CREATE_DRAFT_ACTIONS : ["Best next reply", "Short and direct", "Ask a follow-up question", "Arrange a call", "Clarify the quote"];
    const visibleSuggestionBubbles = buildComposerSuggestionBubbles(canDeliver ? suggestions : [], aiQuickActions);
    const showSuggestedResponseToggle = suggestedResponseCount > 0 && !!onToggleSuggestedResponses;
    const scheduleTimingWarning = getScheduleTimingWarning(scheduleLocal);
    const scheduleDeviceTimeZone = getBrowserTimeZone();
    const scheduleSendSummary = formatScheduleLocalSendSummary(scheduleLocal, scheduleDeviceTimeZone);

    const runAiDraftCommand = (instruction?: string) => {
        if (!canGenerateDraft || aiDraftBusy || generatingDraft) return;
        if (aiDraftOpen) focusReplyOnAiPopoverClose.current = true;
        setAiDraftOpen(false);
        setAiInstruction(EMPTY_AI_INSTRUCTION);
        void handleAiDraft(instruction, composerHasDraft ? draft : null);
    };

    const handleScheduleDraft = async () => {
        if (!onScheduleMessage || !canScheduleChannel || !draft.trim() || scheduling) return;
        const scheduledDate = parseDatetimeLocalValue(scheduleLocal);
        if (!scheduledDate) {
            setScheduleError("Choose a valid date and time.");
            return;
        }
        if (scheduledDate.getTime() <= Date.now()) {
            setScheduleError("Choose a future date and time.");
            return;
        }

        stopApplyingAiDraft();
        setScheduling(true);
        setScheduleError(null);
        try {
            const result = await Promise.resolve(onScheduleMessage({
                body: draft.trim(),
                channel: selectedChannel,
                scheduledFor: scheduledDate.toISOString(),
                scheduledTimeZone: scheduleDeviceTimeZone,
                scheduledLocal: scheduleLocal,
            }));
            if (result && result.success === false) {
                setScheduleError(result.error || "Could not schedule message.");
                return;
            }
            setScheduleOpen(false);
            setScheduleLocal(getDefaultScheduleLocalValue());
            clearReplyDraft();
            clearTranslationPreview();
        } catch (error) {
            setScheduleError(error instanceof Error ? error.message : "Could not schedule message.");
        } finally {
            setScheduling(false);
        }
    };

    const handleRequestWhatsAppCall = async () => {
        if (!canDeliver || !conversation || requestingWhatsAppCall) return;
        setRequestingWhatsAppCall(true);
        setWhatsAppCallRequestError(null);
        setWhatsAppCallState({
            phase: "starting",
            label: "Starting WhatsApp call",
            detail: "Checking the bridge and sending a call offer.",
            startedAt: Date.now(),
        });
        try {
            const response = await fetch("/api/admin/conversations/whatsapp-call/start", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    conversationId: conversation.id,
                    contactId: conversation.contactId,
                }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload?.success) {
                throw new Error(payload?.errorMessage || payload?.error || "Failed to start WhatsApp call.");
            }
            setWhatsAppCallState((current) => mapWhatsAppCallPayloadToState(payload, current));
        } catch (error) {
            console.error("Failed to start WhatsApp call:", error);
            const message = error instanceof Error ? error.message : "Failed to start WhatsApp call.";
            setWhatsAppCallRequestError(message);
            setWhatsAppCallState((current) => ({
                phase: "failed",
                label: "WhatsApp call failed",
                detail: message,
                startedAt: current?.startedAt || Date.now(),
                callAttemptId: current?.callAttemptId,
                bridgeCallId: current?.bridgeCallId,
                whatsappCallId: current?.whatsappCallId,
            }));
        } finally {
            setRequestingWhatsAppCall(false);
        }
    };

    const handleSendWhatsAppCallLink = async () => {
        const link = String(whatsAppCallState?.fallbackCallLink || "").trim();
        if (!canDeliver || !link || sending || isUnavailable) return;
        try {
            setSending(true);
            await onSendMessage(`WhatsApp call link: ${link}`, "WhatsApp");
            setWhatsAppCallState((current) => current
                ? {
                    ...current,
                    label: "WhatsApp call link sent",
                    detail: "Direct ringing was not confirmed, so a WhatsApp call link was sent in this chat.",
                }
                : current
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : "Failed to send WhatsApp call link.";
            setWhatsAppCallRequestError(message);
        } finally {
            setSending(false);
        }
    };

    useEffect(() => {
        if (!conversation || !whatsAppCallState?.callAttemptId) return;
        if (TERMINAL_WHATSAPP_CALL_PHASES.has(whatsAppCallState.phase)) return;

        let cancelled = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;

        const poll = async () => {
            try {
                const params = new URLSearchParams({ callAttemptId: String(whatsAppCallState.callAttemptId) });
                const response = await fetch(`/api/admin/conversations/whatsapp-call/status?${params.toString()}`);
                const payload = await response.json().catch(() => ({}));
                if (cancelled) return;
                if (response.ok && payload?.success) {
                    setWhatsAppCallState((current) => {
                        if (!current) return mapWhatsAppCallPayloadToState(payload, whatsAppCallState);
                        const next = mapWhatsAppCallPayloadToState(payload, current);
                        if (
                            next.phase === "offer_sent"
                            && Date.now() - current.startedAt > WHATSAPP_CALL_WAITING_AFTER_MS
                        ) {
                            return {
                                ...next,
                                phase: "waiting",
                label: "Call offer sent, no ringing event yet",
                detail: "The provider returned a WhatsApp call id, but no ringing/answer event has arrived.",
            };
                        }
                        return next;
                    });
                }
            } catch {
                if (!cancelled) {
                    setWhatsAppCallState((current) => current
                        ? {
                            ...current,
                            phase: current.phase === "offer_sent" ? "waiting" : current.phase,
                            detail: "Waiting for call status. The status API did not respond quickly.",
                        }
                        : current
                    );
                }
            } finally {
                if (!cancelled) {
                    timeoutId = setTimeout(poll, 2500);
                }
            }
        };

        timeoutId = setTimeout(poll, 1500);
        return () => {
            cancelled = true;
            if (timeoutId) clearTimeout(timeoutId);
        };
    }, [conversation, whatsAppCallState?.callAttemptId, whatsAppCallState?.phase]);

    useEffect(() => {
        onSelectedChannelChange?.(selectedChannel);
    }, [onSelectedChannelChange, selectedChannel]);

    return (
        <div className={cn("w-full min-w-0 max-w-full overflow-x-hidden pb-[env(safe-area-inset-bottom)]", resolvedSurfaceTheme.composerContainerClassName)}>
            <div className={composerContentClassName}>
                {(onAddActivityEntry || showSuggestedResponseToggle || canGenerateDraft) && (
                    <div className="flex items-center gap-1 px-1 pb-1">
                        {onAddActivityEntry && (
                            <>
                                <Button
                                    type="button"
                                    variant={isNoteMode ? "ghost" : "secondary"}
                                    size="sm"
                                    className="h-7 gap-1.5 px-2 text-xs"
                                    onClick={() => setComposerMode("reply")}
                                >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                    Reply
                                </Button>
                                <Button
                                    type="button"
                                    variant={isNoteMode ? "secondary" : "ghost"}
                                    size="sm"
                                    className={cn(
                                        "h-7 gap-1.5 px-2 text-xs",
                                        isNoteMode && "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice hover:bg-form-notice-bg"
                                    )}
                                    onClick={() => {
                                        setComposerMode("note");
                                        window.requestAnimationFrame(() => composerTextareaRef.current?.focus());
                                    }}
                                >
                                    <NotebookPen className="h-3.5 w-3.5" />
                                    Note
                                </Button>
                            </>
                        )}
                        {showSuggestedResponseToggle && (
                            <Button
                                type="button"
                                variant={suggestedResponsesCollapsed ? "secondary" : "ghost"}
                                size="sm"
                                className={cn(
                                    "h-7 gap-1.5 px-2 text-xs",
                                    suggestedResponsesCollapsed && "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent hover:bg-form-soft"
                                )}
                                onClick={onToggleSuggestedResponses}
                                title={suggestedResponsesCollapsed ? "Open AI suggestions" : "Minimize AI suggestions"}
                            >
                                <Sparkles className="h-3.5 w-3.5" />
                                AI ({suggestedResponseCount})
                            </Button>
                        )}
                        {canGenerateDraft && (
                            <SuggestionBubbles
                                suggestions={visibleSuggestionBubbles}
                                onSelect={(text) => runAiDraftCommand(text === "Best next reply" ? undefined : text)}
                                disabled={generatingDraft || aiDraftBusy}
                                className="ml-auto"
                            />
                        )}
                    </div>
                )}

                {replyingToLabel && !isNoteMode ? (
                    <div className="px-1 pb-1 text-xs text-form-muted">
                        Replying to <span className="font-medium text-form-body">{replyingToLabel}</span>
                    </div>
                ) : null}

                {!canDeliver && !isNoteMode && !isUnavailable && (
                    <p className="px-1 pb-1 text-xs text-form-muted">
                        {linkedWhatsApp ? "Send with your linked WhatsApp account or copy this reply." : approvalDeviceId ? capabilities.SMS_RELAY.label
                            : smsRelayEnabled && capabilities.SMS_RELAY.status === "unavailable"
                                ? capabilities.SMS_RELAY.label : "Copy the reply to share it in another app."}
                    </p>
                )}
                {(isUnavailable || sendUnavailableReason || blockedSendReason) && (
                    <div className="px-1 pb-1 text-xs text-form-notice">
                        {blockedSendReason || sendUnavailableReason || "Composer unavailable until a contact is selected."}
                    </div>
                )}

                {whatsAppCallRequestError && (
                    <div className="px-1 pb-1 text-xs text-form-notice">
                        {whatsAppCallRequestError}
                    </div>
                )}

                {whatsAppCallState && (
                    <div
                        className={cn(
                            "mb-2 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs",
                            whatsAppCallState.phase === "failed"
                                ? "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger"
                                : whatsAppCallState.phase === "accepted" || whatsAppCallState.phase === "ringing"
                                    ? "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text"
                                    : "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent"
                        )}
                    >
                        <div className="mt-0.5 shrink-0">
                            {whatsAppCallState.phase === "starting" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <PhoneOutgoing className="h-3.5 w-3.5" />
                            )}
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="font-medium leading-4">{whatsAppCallState.label}</div>
                            <div className="mt-0.5 leading-4 opacity-85">{whatsAppCallState.detail}</div>
                            {(whatsAppCallState.whatsappCallId || whatsAppCallState.bridgeCallId) && (
                                <div className="mt-1 truncate font-mono text-xs opacity-70">
                                    {whatsAppCallState.whatsappCallId || whatsAppCallState.bridgeCallId}
                                </div>
                            )}
                            {whatsAppCallState.fallbackCallLink && (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 gap-1.5 rounded-md border-current/20 bg-form-surface px-2 text-xs text-current hover:bg-form-soft"
                                        disabled={sending || isUnavailable}
                                        onClick={handleSendWhatsAppCallLink}
                                    >
                                        {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                                        Send call link
                                    </Button>
                                    <a
                                        href={whatsAppCallState.fallbackCallLink}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="rounded-md px-2 py-1 text-xs font-medium underline-offset-2 hover:underline"
                                    >
                                        Open link
                                    </a>
                                </div>
                            )}
                        </div>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 w-6 shrink-0 p-0 text-current opacity-70 hover:opacity-100"
                            onClick={() => setWhatsAppCallState(null)}
                            title="Dismiss call status"
                        >
                            <X className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                )}

                {whatsAppVerificationNotice && !isNoteMode && (
                    <div className="rounded-lg border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg px-3 py-2 text-xs text-form-notice">
                        {whatsAppVerificationNotice}
                    </div>
                )}

                {canDeliver && <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,audio/*"
                    className="hidden"
                    onChange={handleMediaSelected}
                />}

                <div className={cn("relative rounded-xl transition-all min-w-0", isNoteMode ? noteModeShellClassName : resolvedSurfaceTheme.composerShellClassName)}>
                    <Textarea
                        ref={composerTextareaRef}
                        value={textareaValue}
                        onChange={(e) => {
                            if (isNoteMode) setAddNoteText(e.target.value);
                            else {
                                const text = e.target.value;
                                setManualAiEdit((edit) => latestAiDraftFeedback && {
                                    source: latestAiDraftFeedback,
                                    text,
                                    dismissed: edit?.source === latestAiDraftFeedback && edit.dismissed,
                                });
                                handleManualDraftChange(text);
                            }
                        }}
                        placeholder={isNoteMode ? "Add an internal activity note..." : linkedWhatsApp ? "Write a WhatsApp reply..." : canDeliver ? getPlaceholderText(selectedChannel) : "Write a reply to copy..."}
                        rows={DRAFT_COMPOSER_MIN_ROWS}
                        className={cn(
                            "max-h-[188px] min-h-[36px] w-full resize-none overflow-hidden border-0 bg-transparent px-3 py-2.5 text-base focus-visible:ring-0 sm:max-h-[320px] sm:text-sm"
                        )}
                        style={textareaHasDraft ? undefined : { height: `${EMPTY_COMPOSER_HEIGHT_PX}px` }}
                        disabled={isNoteMode ? addingNote || improvingNote : isUnavailable || sending || isRecording}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                                e.preventDefault();
                                if (isNoteMode) {
                                    handleAddNote();
                                } else if (canDeliver) {
                                    handleSendButtonPress("original");
                                }
                            }
                        }}
                    />

                    {!isNoteMode && canUseWriteTranslation && hasTranslationPreview && (
                        <div className="mx-3 mb-2 rounded-md border border-form-line bg-form-soft px-2.5 py-2 text-xs">
                            <div className="mb-1 flex items-center justify-between gap-2 text-xs text-form-muted">
                                <span>
                                    {canDeliver ? "Will send to customer" : "Translation preview"}
                                    {translationPreviewLanguage ? ` (${translationPreviewLanguage})` : ""}
                                </span>
                                <button
                                    type="button"
                                    className="text-form-muted hover:text-form-body"
                                    onClick={clearTranslationPreview}
                                >
                                    Clear
                                </button>
                            </div>
                            <div className="max-h-28 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-form-body">
                                {translationPreviewText}
                            </div>
                        </div>
                    )}

                    {showReplyGuidance && !generatingDraft && !aiDraftBusy && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mx-2 mb-1 h-7 px-2 text-xs text-form-muted hover:text-form-body"
                            onClick={(event) => openReplyGuidance("choose", event.currentTarget)}
                        >
                            Reply guidance
                        </Button>
                    )}

                    {!isNoteMode && latestAiDraftFeedback?.aiOutput && (
                        <div
                            className="mx-2 mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-soft)_70%,var(--form-surface))] px-2 py-1 text-xs text-form-accent"
                            role="status"
                        >
                            <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                                <ShieldCheck className="h-3 w-3 shrink-0" />
                                <span className="truncate">{latestAiDraftFeedback.routeReason || "AI draft"}</span>
                            </span>
                            <span className="text-form-muted">{canDeliver ? "Review before sending" : "Review before copying"}</span>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1 px-2 pb-1.5">
                        {isNoteMode ? (
                            <div className="flex min-w-0 w-full flex-wrap items-center justify-end gap-1.5">
                                <Input
                                    type="datetime-local"
                                    step={300}
                                    value={addNoteDate}
                                    onChange={(event) => setAddNoteDate(event.target.value)}
                                    className="h-7 w-[210px] border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-surface px-2 text-xs"
                                    disabled={addingNote || improvingNote}
                                />
                                {onGenerateDraft && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 gap-1 px-2 text-xs text-form-notice hover:bg-form-notice-bg hover:text-form-notice"
                                        onClick={handleImproveNote}
                                        disabled={improvingNote || addingNote || !noteHasDraft}
                                    >
                                        {improvingNote ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                                        {improvingNote ? "Improving..." : "Improve"}
                                    </Button>
                                )}
                                <Button
                                    type="button"
                                    size="sm"
                                    className="h-7 gap-1 rounded-lg bg-form-ink px-3 text-xs text-form-canvas hover:bg-form-ink/90"
                                    onClick={handleAddNote}
                                    disabled={addingNote || improvingNote || !noteHasDraft}
                                >
                                    {addingNote ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <NotebookPen className="h-3.5 w-3.5" />}
                                    {addingNote ? "Saving..." : "Save Note"}
                                </Button>
                            </div>
                        ) : (
                            <>
                        <div className="flex min-w-0 flex-wrap items-center gap-1">
                            {canDeliver && <>
                            <Select
                                value={selectedChannel}
                                onValueChange={(v: ComposerChannel) => selectChannel(v)}
                                disabled={isUnavailable}
                            >
                                <SelectTrigger
                                    className={cn("h-7 w-[104px] text-xs border-0 px-2 sm:w-auto sm:min-w-[96px]", resolvedSurfaceTheme.composerControlClassName)}
                                    title={channelSelectorTitle}
                                >
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="SMS" className="text-xs" disabled={isSmsDisabled}>SMS</SelectItem>
                                    {smsRelayEnabled && (
                                        <SelectItem value="SMS_RELAY" className="text-xs" disabled={isSmsRelayDisabled}>{carrierDeviceId ? capabilities.SMS_RELAY.label : "Device SMS"}</SelectItem>
                                    )}
                                    <SelectItem value="Email" className="text-xs" disabled={isEmailDisabled}>Email</SelectItem>
                                    <SelectItem value="WhatsApp" className="text-xs" disabled={isWhatsAppDisabled}>WhatsApp</SelectItem>
                                </SelectContent>
                            </Select>
                            </>}
                            {(canDeliver || linkedWhatsApp) && <StoSecureDeliveryIndicator active={Boolean(linkedWhatsApp) || selectedChannel === "WhatsApp"} />}

                            {onGenerateDraft && (
                                <>
                                    <Popover>
                                        <PopoverTrigger asChild>
                                            <Button type="button" variant="ghost" size="icon" aria-label="Draft options"
                                                title="Draft options" className="size-8 text-form-body">
                                                <SlidersHorizontal className="size-4" />
                                            </Button>
                                        </PopoverTrigger>
                                        <PopoverContent align="start" aria-label="Draft options" className="grid w-64 max-w-[calc(100vw-2rem)] gap-2 p-3">
                                            <span className="text-xs font-medium">AI model</span>
                                            <AiModelSelect
                                                value={modelSelection}
                                                onValueChange={handleModelChange}
                                                disabled={isUnavailable}
                                                triggerClassName={cn("h-9 w-full text-sm px-2", resolvedSurfaceTheme.composerControlClassName)}
                                                itemClassName="text-xs"
                                                models={availableModels}
                                            />
                                            <span className="mt-1 text-xs font-medium">Reply length</span>
                                            <Select
                                                value={outputLength}
                                                onValueChange={handleOutputLengthChange}
                                                disabled={isUnavailable}
                                            >
                                                <SelectTrigger
                                                    className={cn("h-9 w-full px-2 text-sm", resolvedSurfaceTheme.composerControlClassName)}
                                                    title="Choose how detailed the AI draft should be"
                                                    aria-label="AI draft output length"
                                                >
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {DRAFT_OUTPUT_LENGTH_OPTIONS.map((option) => (
                                                        <SelectItem
                                                            key={option.value}
                                                            value={option.value}
                                                            className="text-xs"
                                                            title={option.description}
                                                        >
                                                            {option.shortLabel}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <p className="text-xs text-form-muted">
                                                Drafts in {resolvedDraftLanguageLabel}. Viewing messages in {resolvedViewingLanguageLabel}.
                                            </p>
                                            <p className="text-xs text-form-muted">{replyLanguageSourceHint}</p>
                                        </PopoverContent>
                                    </Popover>
                                    <Popover open={replyLanguageOpen} onOpenChange={setReplyLanguageOpen}>
                                        <PopoverTrigger asChild>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                className={cn("h-8 min-w-0 max-w-[160px] gap-1 text-xs border-0 px-1.5", resolvedSurfaceTheme.composerControlClassName)}
                                                disabled={isUnavailable || !onSetReplyLanguageOverride || savingReplyLanguage}
                                            >
                                                <Languages className="size-3.5 shrink-0" />
                                                <span className="sr-only">{canDeliver ? "Send replies in" : "Reply language"}</span>
                                                <span className="truncate">{autoTranslateTargetLabel || selectedReplyLanguageLabel}</span>
                                                {savingReplyLanguage ? (
                                                    <Loader2 className="ml-1 h-3 w-3 animate-spin shrink-0" />
                                                ) : (
                                                    <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-60" />
                                                )}
                                            </Button>
                                        </PopoverTrigger>
                                        <PopoverContent className="w-[240px] p-0" align="start">
                                            <Command>
                                                <CommandInput placeholder="Search language..." />
                                                <CommandList>
                                                    <CommandEmpty>No language found.</CommandEmpty>
                                                    <CommandGroup>
                                                        <CommandItem
                                                            value={`auto ${REPLY_LANGUAGE_AUTO_VALUE}`}
                                                            onSelect={() => handleReplyLanguageSelect(REPLY_LANGUAGE_AUTO_VALUE)}
                                                        >
                                                            <Check className={cn("mr-2 h-3.5 w-3.5", selectedReplyLanguage === REPLY_LANGUAGE_AUTO_VALUE ? "opacity-100" : "opacity-0")} />
                                                            Auto (customer language)
                                                        </CommandItem>
                                                        {REPLY_LANGUAGE_OPTIONS.map((option) => (
                                                            <CommandItem
                                                                key={option.value}
                                                                value={`${option.label} ${option.value}`}
                                                                onSelect={() => handleReplyLanguageSelect(option.value)}
                                                            >
                                                                <Check className={cn("mr-2 h-3.5 w-3.5", selectedReplyLanguage === option.value ? "opacity-100" : "opacity-0")} />
                                                                {option.label}
                                                            </CommandItem>
                                                        ))}
                                                    </CommandGroup>
                                                </CommandList>
                                            </Command>
                                        </PopoverContent>
                                    </Popover>
                                </>
                            )}
                        </div>

                        {(onGenerateDraft || canUseWriteTranslation) && (
                            <div className="flex min-w-0 flex-wrap items-center gap-1">
                                {canUseWriteTranslation && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        type="button"
                                        aria-label="Preview translation"
                                        onClick={() => void handlePreviewTranslation()}
                                        disabled={isUnavailable || previewingTranslation || !draft.trim()}
                                        className={cn("h-7 text-xs font-medium gap-1 px-1.5 sm:px-2", resolvedSurfaceTheme.composerIconButtonClassName)}
                                    >
                                        {previewingTranslation ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                        {previewingTranslation ? "..." : "Preview"}
                                    </Button>
                                )}
                                {canDeliver && onGenerateDraft && <PropertyMessageAssist
                                    disabled={isUnavailable || aiDraftBusy}
                                    generatingDraft={generatingDraft}
                                    onGenerateInstruction={(instruction) => void handleAiDraft(instruction)}
                                />}
                                {onGenerateDraft && <Popover open={aiDraftOpen} onOpenChange={(open) => {
                                    setAiDraftOpen(open);
                                    if (!open) setAiInstruction(EMPTY_AI_INSTRUCTION);
                                }}>
                                    <PopoverTrigger asChild>
                                        <Button
                                            ref={aiMenuTriggerRef}
                                            variant="ghost"
                                            size="sm"
                                            disabled={isUnavailable || generatingDraft || aiDraftBusy}
                                            className="h-7 text-xs font-medium text-form-accent hover:text-form-accent hover:bg-form-soft gap-1 px-1.5 sm:px-2"
                                        >
                                            {generatingDraft ? (
                                                <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                                <Sparkles className="w-3 h-3" />
                                            )}
                                            {generatingDraft ? (composerHasDraft ? "Refining…" : "Drafting…") : aiActionLabel}
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                        className="w-72 max-w-[calc(100vw-1rem)] p-2"
                                        align="start"
                                        aria-labelledby={`${aiInstructionId}-label`}
                                        onCloseAutoFocus={(event) => {
                                            if (skipAiPopoverRestoreFocus.current) {
                                                skipAiPopoverRestoreFocus.current = false;
                                                event.preventDefault();
                                                return;
                                            }
                                            if (!focusReplyOnAiPopoverClose.current) return;
                                            focusReplyOnAiPopoverClose.current = false;
                                            event.preventDefault();
                                            composerTextareaRef.current?.focus();
                                        }}
                                    >
                                        <label id={`${aiInstructionId}-label`} htmlFor={aiInstructionId} className="mb-1.5 block text-xs font-medium text-form-body">
                                            {composerHasDraft ? "Feedback for this reply" : "Instructions for this reply"}
                                        </label>
                                        <div className="flex gap-1.5">
                                            <Textarea
                                                id={aiInstructionId}
                                                value={aiInstruction}
                                                onChange={(event) => setAiInstruction(event.target.value)}
                                                placeholder={aiCustomPlaceholder}
                                                rows={2}
                                                className="min-h-[56px] resize-none text-base sm:text-xs"
                                                disabled={generatingDraft || aiDraftBusy}
                                                onKeyDown={(event) => {
                                                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                                                        event.preventDefault();
                                                        if (aiInstruction.trim()) runAiDraftCommand(aiInstruction);
                                                    }
                                                }}
                                            />
                                            <Button
                                                type="button"
                                                size="sm"
                                                className="h-auto self-stretch px-2 text-xs"
                                                onClick={() => runAiDraftCommand(aiInstruction)}
                                                disabled={generatingDraft || aiDraftBusy || !aiInstruction.trim()}
                                            >
                                                {composerHasDraft ? "Apply" : "Draft"}
                                            </Button>
                                        </div>
                                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                                            {aiQuickActions.map((action) => (
                                                <Button
                                                    key={action}
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-8 justify-start px-2 text-xs text-form-body"
                                                    onClick={() => runAiDraftCommand(action === "Best next reply" ? undefined : action)}
                                                    disabled={generatingDraft || aiDraftBusy}
                                                >
                                                    <Wand2 className="mr-1.5 h-3 w-3 shrink-0 text-form-accent" />
                                                    <span className="truncate">{action}</span>
                                                </Button>
                                            ))}
                                        </div>
                                        {canManageReplyGuidance && (
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="mt-1 h-8 w-full justify-start px-2 text-xs text-form-muted"
                                                onClick={() => {
                                                    skipAiPopoverRestoreFocus.current = true;
                                                    setAiDraftOpen(false);
                                                    setAiInstruction(EMPTY_AI_INSTRUCTION);
                                                    openReplyGuidance("review", aiMenuTriggerRef.current);
                                                }}
                                            >
                                                Contact reply preference
                                            </Button>
                                        )}
                                    </PopoverContent>
                                </Popover>}
                                {canUndoAiDraft && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 gap-1 px-1.5 text-xs text-form-muted hover:bg-form-soft hover:text-form-body"
                                        onClick={() => {
                                            undoAiDraft();
                                            composerTextareaRef.current?.focus();
                                        }}
                                        disabled={isUnavailable || generatingDraft || aiDraftBusy}
                                        title="Restore the draft from before the last AI change"
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                        Undo AI draft
                                    </Button>
                                )}
                                <span role="status" className="sr-only">
                                    {generatingDraft ? (composerHasDraft ? "Refining reply" : "Drafting reply") : ""}
                                </span>
                            </div>
                        )}

                        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                            {canDeliver && <span className="text-xs text-form-muted hidden sm:inline">⌘↵</span>}
                            {canDeliver && selectedChannel === "WhatsApp" && (
                                <>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className={cn(MOBILE_TOOLBAR_ICON_BUTTON_CLASS, resolvedSurfaceTheme.composerIconButtonClassName)}
                                        onClick={() => void handleRequestWhatsAppCall()}
                                        title="Start WhatsApp call"
                                        aria-label="Start WhatsApp call"
                                        disabled={isUnavailable || sending || isRecording || requestingWhatsAppCall}
                                    >
                                        {requestingWhatsAppCall ? (
                                            <Loader2 className={cn(TOOLBAR_ICON_CLASS, "animate-spin")} />
                                        ) : (
                                            <PhoneOutgoing className={TOOLBAR_ICON_CLASS} />
                                        )}
                                    </Button>
                                    {onSendMedia && (
                                        <>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className={cn(MOBILE_TOOLBAR_ICON_BUTTON_CLASS, resolvedSurfaceTheme.composerIconButtonClassName)}
                                                onClick={handleMediaPickClick}
                                                title="Send media"
                                                aria-label="Send media"
                                                disabled={isUnavailable || sending || isRecording}
                                            >
                                                <Paperclip className={TOOLBAR_ICON_CLASS} />
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className={cn(
                                                    MOBILE_TOOLBAR_ICON_BUTTON_CLASS,
                                                    isRecording
                                                        ? "text-form-danger hover:text-form-danger"
                                                        : resolvedSurfaceTheme.composerIconButtonClassName
                                                )}
                                                onClick={handleRecordToggle}
                                                title={isRecording ? "Stop recording and send voice note" : "Record voice note"}
                                                aria-label={isRecording ? "Stop recording and send voice note" : "Record voice note"}
                                                disabled={isUnavailable || sending}
                                            >
                                                {isRecording ? <Square className={TOOLBAR_ICON_CLASS} /> : <Mic className={TOOLBAR_ICON_CLASS} />}
                                            </Button>
                                        </>
                                    )}
                                </>
                            )}
                            {canDeliver && selectedChannel === "SMS" && draft.length > 0 && (
                                <span className="text-xs text-form-muted">{draft.length}</span>
                            )}
                            {showSmsRelaySegmentInfo && (
                                <span
                                    className={cn("text-xs whitespace-nowrap", smsRelaySegmentTone)}
                                    title={smsRelaySegmentTitle}
                                >
                                    {smsRelaySegmentLabel}
                                </span>
                            )}
                            {onScheduleMessage && canScheduleChannel && (
                                <Popover open={scheduleOpen} onOpenChange={(open) => {
                                    setScheduleOpen(open);
                                    if (open) {
                                        setScheduleError(null);
                                        if (!scheduleLocal) setScheduleLocal(getDefaultScheduleLocalValue());
                                    }
                                }}>
                                    <PopoverTrigger asChild>
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            className={cn(
                                                "h-10 min-w-[104px] gap-1.5 rounded-xl px-3 text-xs font-semibold text-form-added-text sm:h-7 sm:w-7 sm:min-w-0 sm:gap-0 sm:rounded-md sm:bg-transparent sm:p-0",
                                                resolvedSurfaceTheme.composerIconButtonClassName
                                            )}
                                            disabled={isSendUnavailable || sending || isRecording || scheduling || !draft.trim()}
                                            title="Schedule message"
                                            aria-label="Schedule message"
                                        >
                                            <CalendarClock className={TOOLBAR_ICON_CLASS} />
                                            <span className="sm:sr-only">Schedule</span>
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-[min(calc(100vw-2rem),320px)] p-3 sm:w-[320px]" align="end">
                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="text-xs font-semibold text-form-ink">Schedule message</div>
                                                <div className="text-xs text-form-muted">{selectedChannel}</div>
                                            </div>
                                            <div className="rounded-md border border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg px-2.5 py-2 text-form-body">
                                                <div className="text-xs font-medium tracking-normal text-form-muted">Will send at</div>
                                                <div className="text-lg font-semibold leading-6 text-form-ink">
                                                    {scheduleSendSummary.time || "Choose a time"}
                                                </div>
                                                <div className="text-xs text-form-body">
                                                    {scheduleSendSummary.date || "Select a future date"}
                                                    <span className="mx-1 text-form-muted">·</span>
                                                    {scheduleSendSummary.timeZoneLabel}
                                                </div>
                                                <div className="mt-1 text-xs text-form-added-text">
                                                    This is the exact send time on this device.
                                                </div>
                                            </div>
                                            <Input
                                                type="datetime-local"
                                                step={300}
                                                value={scheduleLocal}
                                                onChange={(event) => setScheduleLocal(event.target.value)}
                                                className="h-8 text-xs"
                                                disabled={scheduling}
                                            />
                                            <div className="grid grid-cols-3 gap-1.5">
                                                {QUICK_SCHEDULE_DELAYS.map((delay) => (
                                                    <Button
                                                        key={delay.minutes}
                                                        type="button"
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-8 px-2 text-xs"
                                                        onClick={() => {
                                                            setScheduleError(null);
                                                            setScheduleLocal(getScheduleDelayLocalValue(delay.minutes));
                                                        }}
                                                        disabled={scheduling}
                                                    >
                                                        {delay.label}
                                                    </Button>
                                                ))}
                                            </div>
                                            <div className="max-h-32 overflow-y-auto rounded-md border bg-form-soft p-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere] text-form-body">
                                                {draft.trim()
                                                    ? <LinkifiedText text={draft.trim()} linkClassName="text-form-accent" />
                                                    : "No message drafted."}
                                            </div>
                                            {!scheduleError && scheduleTimingWarning && (
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg px-2 py-1 text-xs text-form-notice">
                                                    {scheduleTimingWarning}
                                                </div>
                                            )}
                                            {scheduleError && (
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg px-2 py-1 text-xs text-form-danger">
                                                    {scheduleError}
                                                </div>
                                            )}
                                            <div className="flex justify-end gap-1.5">
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-7 px-2 text-xs"
                                                    onClick={() => setScheduleOpen(false)}
                                                    disabled={scheduling}
                                                >
                                                    Cancel
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    className="h-7 gap-1 px-2 text-xs"
                                                    onClick={() => void handleScheduleDraft()}
                                                    disabled={scheduling || !draft.trim()}
                                                >
                                                    {scheduling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />}
                                                    Schedule
                                                </Button>
                                            </div>
                                        </div>
                                    </PopoverContent>
                                </Popover>
                            )}
                            {!canDeliver ? (
                                <>
                                    {linkedWhatsApp && <Button type="button" size="sm"
                                        disabled={isUnavailable || !composerHasDraft || generatingDraft || sending}
                                        onClick={() => void sendLinkedReply()}>Send WhatsApp</Button>}
                                    {approvalDeviceId && (
                                        <Button type="button" size="sm" variant="outline"
                                            disabled={isUnavailable || !composerHasDraft || generatingDraft || sending}
                                            onClick={() => void requestSmsApproval()}>
                                            Request SMS approval
                                        </Button>
                                    )}
                                    {canUseWriteTranslation && hasTranslationPreview && (
                                        <Button type="button" size="sm" variant="outline" disabled={isUnavailable}
                                            onClick={() => void copyReply(translationPreviewText)}>
                                            Copy translation
                                        </Button>
                                    )}
                                    <Button type="button" size="sm" disabled={isUnavailable || !composerHasDraft || generatingDraft}
                                        onClick={() => void copyReply(draft)}>
                                        Copy reply
                                    </Button>
                                </>
                            ) : canUseWriteTranslation && hasTranslationPreview ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    className={cn(MOBILE_PRIMARY_SEND_BUTTON_CLASS, "transition-all duration-150", resolvedSurfaceTheme.composerPrimaryButtonClassName, sendButtonBlockedClassName)}
                                    onClick={() => handleSendButtonPress("translated")}
                                    disabled={sending}
                                    aria-disabled={isSendUnavailable || isRecording || !draft.trim()}
                                    title="Sends the previewed customer-language version and preserves your working draft."
                                    aria-label={`Send in ${autoTranslateTargetLabel}`}
                                >
                                    {sending ? <Loader2 className={cn(TOOLBAR_ICON_CLASS, "animate-spin")} /> : <Send className={TOOLBAR_ICON_CLASS} />}
                                    <span className="ml-1 text-xs">Send in {autoTranslateTargetLabel}</span>
                                </Button>
                            ) : willAutoTranslate ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    className={cn(
                                        MOBILE_PRIMARY_SEND_BUTTON_CLASS,
                                        "gap-1 transition-all duration-150",
                                        draft.trim() ? resolvedSurfaceTheme.composerPrimaryButtonClassName : resolvedSurfaceTheme.composerPrimaryButtonDisabledClassName,
                                        sendButtonBlockedClassName
                                    )}
                                    onClick={() => handleSendButtonPress("original")}
                                    disabled={sending}
                                    aria-disabled={isSendUnavailable || isRecording || !draft.trim()}
                                    title={`Message will be prepared in ${autoTranslateTargetLabel} before sending`}
                                    aria-label={`Send in ${autoTranslateTargetLabel}`}
                                >
                                    {sending ? <Loader2 className={cn(TOOLBAR_ICON_CLASS, "animate-spin")} /> : <Send className={TOOLBAR_ICON_CLASS} />}
                                    <span className="text-xs">Send in {autoTranslateTargetLabel}</span>
                                </Button>
                            ) : (
                                <Button
                                    type="button"
                                    size="sm"
                                    className={cn(
                                        MOBILE_PRIMARY_SEND_BUTTON_CLASS,
                                        "transition-all duration-150",
                                        draft.trim() ? resolvedSurfaceTheme.composerPrimaryButtonClassName : resolvedSurfaceTheme.composerPrimaryButtonDisabledClassName,
                                        sendButtonBlockedClassName
                                    )}
                                    onClick={() => handleSendButtonPress("original")}
                                    disabled={sending}
                                    aria-disabled={isSendUnavailable || isRecording || !draft.trim()}
                                    title={sendUnavailableReason || undefined}
                                    aria-label="Send message"
                                >
                                    {sending ? <Loader2 className={cn(TOOLBAR_ICON_CLASS, "animate-spin")} /> : <Send className={TOOLBAR_ICON_CLASS} />}
                                </Button>
                            )}
                        </div>
                            </>
                        )}
                    </div>
                </div>
                {!isNoteMode && onGenerateDraft && canDeliver && willAutoTranslate && (
                    <div className="px-1 pt-1 text-xs text-form-muted">
                        Draft in {resolvedDraftLanguageLabel} · Sends in {autoTranslateTargetLabel}
                    </div>
                )}
                {showSmsRelaySegmentInfo && smsSegmentInfo.segments > 1 && (
                    <div className={cn(
                        "px-1 pt-1 text-xs",
                        smsSegmentInfo.encoding === "unicode" ? "text-form-notice" : "text-form-muted"
                    )}>
                        {smsSegmentInfo.encoding === "unicode"
                            ? `Unicode SMS uses ${smsSegmentInfo.segmentLimit} characters per multipart segment. This will send as ${smsSegmentInfo.segments} SMS parts.`
                            : `This will send as ${smsSegmentInfo.segments} SMS parts.`}
                    </div>
                )}
            </div>
            {guidanceMode && (guidanceMode === "review" || showReplyGuidance) && canManageReplyGuidance && conversation && (
                <ConversationReplyGuidance
                    initialMode={guidanceMode}
                    conversationId={conversation.id}
                    contactId={conversation.contactId}
                    onClose={() => closeReplyGuidance()}
                    onUseOnce={() => closeReplyGuidance(true)}
                    onSaved={(message) => {
                        toast.success(message);
                        closeReplyGuidance(true);
                    }}
                    onRestoreFocus={() => {
                        if (!guidanceSession || guidanceFocusRef.current !== guidanceSession) return;
                        guidanceFocusRef.current = null;
                        const { trigger } = guidanceSession;
                        if (trigger?.isConnected) trigger.focus();
                        else if (trigger) composerTextareaRef.current?.focus();
                    }}
                />
            )}
        </div>
    );
}
