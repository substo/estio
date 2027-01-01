import { ChatOwnership } from "./chat-ownership";
import { useCrmRealm } from "../../_components/crm-realm";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { Conversation, Message } from "@/lib/ghl/conversations";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CalendarClock, Loader2, MessageSquare, RefreshCw, FileText, Trash2, Search, AudioLines, ArrowLeft, ListTodo, MoreHorizontal, Languages, Pencil, Send, X } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ActivityLogEntry } from "./activity-log-entry";
import {
    SuggestedResponseQueue,
    getPendingSuggestedResponseCount,
    type SuggestedResponseQueueItem,
} from "./suggested-response-queue";
import { useChatWindowTimelineScroll, type ActivityLogItem } from "./use-chat-window-timeline-scroll";
import { useChatWindowTranscriptSearch } from "./use-chat-window-transcript-search";
import { useChatWindowSelectionBatch } from "./use-chat-window-selection-batch";
import { useChatWindowThreadTranslation } from "./use-chat-window-thread-translation";
import {
    getConversationTimelineContentClassName,
    getConversationTimelineScrollClassName,
    getConversationSurfaceTheme,
    type ConversationSurfaceChannel,
} from "./message-bubble-theme";
import { getConversationChannelInfo } from "./conversation-channel-info";
import { getConversationLifecycleUi } from "@/lib/conversations/conversation-status-ui";
import type { ComposerChannel } from "./use-conversation-composer-translation-preview";
import type { ComposerAiDraftFeedback, DraftChunkHandler, GenerateDraftResult } from "./conversation-draft-generation";
import type { DraftOutputLength } from "@/lib/ai/draft-output-length";
import type { WhatsAppHistorySyncUiState } from "./whatsapp-history-sync-ui";
import {
    isMobileAiSuggestionDefaultCollapsed,
    usePersistentAiSuggestionsCollapsed,
} from "./use-persistent-ai-suggestions-collapsed";

interface ChatWindowProps {
    accountId: string;
    onReviewProposal?: (kind: "viewing" | "requirements") => void;
    conversation: Conversation;
    messages: Message[];
    activityLog?: ActivityLogItem[];
    loading: boolean;
    onInitialPaintReady?: () => void;
    onBack?: () => void;
    onOpenMissionControl?: () => void;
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
    onSendMedia?: (file: File, caption: string) => void | Promise<void>;
    onRefetchMedia?: (messageId: string) => void | Promise<void>;
    onRequestTranscript?: (
        messageId: string,
        attachmentId: string,
        options?: { force?: boolean }
    ) => void | Promise<void>;
    onExtractViewingNotes?: (
        messageId: string,
        attachmentId: string,
        options?: { force?: boolean }
    ) => void | Promise<void>;
    onRetryTranscript?: (messageId: string, attachmentId: string) => void | Promise<void>;
    onBulkTranscribeUnprocessedAudio?: (options?: { window?: "30d" | "all" }) => void | Promise<void>;
    transcriptOnDemandEnabled?: boolean;
    onSync?: () => void;
    whatsAppHistorySync?: WhatsAppHistorySyncUiState;
    onFetchHistory?: () => void;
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
    onTranslateMessage?: (messageId: string, targetLanguage?: string | null) => Promise<{
        success: boolean;
        error?: string;
        messageId?: string;
        cached?: boolean;
        translation?: {
            targetLanguage: string;
            sourceLanguage?: string | null;
            sourceText: string;
            translatedText: string;
            status: "completed" | "failed";
            provider?: string | null;
            model?: string | null;
            updatedAt?: string | null;
        } | null;
    }>;
    onTranslateVisibleThread?: (visibleMessageIds: string[], targetLanguage?: string | null) => Promise<{
        success: boolean;
        error?: string;
        translatedCount?: number;
        failedCount?: number;
    }>;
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
    translationReadEnabled?: boolean;
    translationWriteEnabled?: boolean;
    translationBannerEnabled?: boolean;
    onAddActivityEntry?: (entryText: string, dateIso: string) => Promise<void>;
    onActivityEntryUpdated?: (activityEntry: ActivityLogItem) => void;
    onActivityEntryDeleted?: (activityId: string) => void;
    suggestedResponseQueue?: SuggestedResponseQueueItem[];
    suggestedResponseQueueLoading?: boolean;
    scheduledMessagesRefreshToken?: number;
    onAcceptSuggestedResponse?: (id: string, mode: "insertOnly" | "sendNow") => Promise<void>;
    onRejectSuggestedResponse?: (id: string, reason?: string | null) => Promise<void>;
    composerDraft: string;
    onComposerDraftChange: (draft: string) => void;
    onComposerDraftClear: () => void;
    composerInsertSeed?: { key: string; body: string } | null;
    onResendMessage?: (messageId: string) => void | Promise<void>;
    onSendSmsFallback?: (messageId: string) => void | Promise<void>;
    smsRelayEnabled?: boolean;
}

import { inboundSource } from "./inbound-next-step";
import { ReplyReview, useReviewedReply } from "./reply-review";
import { InboundNextSteps } from "./inbound-next-steps";
import { MessageBubble } from "./message-bubble";
import { MessageImageGroup } from "./message-image-group";
import { groupAdjacentWhatsAppImageMessages } from "./message-image-grouping";

import { ConversationComposer } from "./conversation-composer";
import {
    formatScheduledDate,
    getBrowserTimeZone,
    parseDatetimeLocalValue,
    toScheduledLocalInput,
} from "./scheduled-message-time";
import { LinkifiedText } from "./linkified-text";

type ScheduledMessageItem = {
    id: string;
    conversationId: string;
    contactId: string;
    channel: "WhatsApp" | "SMS_RELAY";
    body: string;
    status: string;
    scheduledFor: string;
    scheduledTimeZone: string | null;
    scheduledLocal: string | null;
    reviewRecommended: boolean;
    reviewReason: string | null;
    lastError: string | null;
};

const TRANSCRIPT_SEARCH_KEYWORDS = [
    "budget",
    "requirements",
    "location",
    "viewing",
    "objection",
    "next action",
    "bedroom",
    "villa",
];

function getInitialSurfaceChannel(conversation: Conversation): ConversationSurfaceChannel {
    const channel = getConversationChannelInfo(conversation).channel;
    if (channel === "WhatsApp" || channel === "Email" || channel === "SMS" || channel === "SMS_RELAY") {
        return channel;
    }
    return "default";
}

export function ChatWindow({
    accountId, onReviewProposal,
    conversation,
    messages,
    activityLog = [],
    loading,
    onInitialPaintReady,
    onBack,
    onOpenMissionControl,
    onSendMessage,
    onSendMedia,
    onRefetchMedia,
    onRequestTranscript,
    onExtractViewingNotes,
    onRetryTranscript,
    onBulkTranscribeUnprocessedAudio,
    transcriptOnDemandEnabled,
    onSync,
    whatsAppHistorySync = { status: "idle", message: "" },
    onGenerateDraft,
    onSetReplyLanguageOverride,
    onTranslateMessage,
    onTranslateVisibleThread,
    onPreviewTranslatedReply,
    translationReadEnabled = false,
    translationWriteEnabled = false,
    translationBannerEnabled = false,
    onFetchHistory,
    onAddActivityEntry,
    onActivityEntryUpdated,
    onActivityEntryDeleted,
    suggestedResponseQueue = [],
    suggestedResponseQueueLoading = false,
    scheduledMessagesRefreshToken = 0,
    onAcceptSuggestedResponse,
    onRejectSuggestedResponse,
    composerDraft,
    onComposerDraftChange,
    onComposerDraftClear,
    composerInsertSeed,
    suggestions = [],
    onResendMessage,
    onSendSmsFallback,
    smsRelayEnabled,
}: ChatWindowProps & { suggestions?: string[] }) {
    const canDeliver = useCrmRealm() === "estio";
    const {
        scrollRef,
        timelineContentRef,
        timelineItems,
        isTimelineReady,
        getEnableMountAnimation,
    } = useChatWindowTimelineScroll({
        conversationId: conversation.id,
        messages,
        activityLog,
        loading,
        onInitialPaintReady,
    });
    const [selectedModel, setSelectedModel] = useState("");
    const [activeSurfaceChannel, setActiveSurfaceChannel] = useState<ConversationSurfaceChannel>(() => getInitialSurfaceChannel(conversation));
    const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessageItem[]>([]);
    const [scheduledMessagesLoading, setScheduledMessagesLoading] = useState(false);
    const [scheduledMessagesOpen, setScheduledMessagesOpen] = useState(false);
    const [editingScheduledId, setEditingScheduledId] = useState<string | null>(null);
    const [editingScheduledBody, setEditingScheduledBody] = useState("");
    const [editingScheduledLocal, setEditingScheduledLocal] = useState("");
    const [suggestedResponsesCollapsed, setSuggestedResponsesCollapsed] = usePersistentAiSuggestionsCollapsed(
        "idx.conversations.suggestedResponsesCollapsed.v1",
        isMobileAiSuggestionDefaultCollapsed()
    );
    const lastTimelineCountLogRef = useRef<string | null>(null);
    const {
        selectionBatch,
        isSummarizingBatch,
        handleAddSelectionToBatch,
        handleRemoveSelectionBatchItem,
        handleClearSelectionBatch,
        handleSummarizeBatch,
    } = useChatWindowSelectionBatch({
        conversationId: conversation.id,
        selectedModel,
    });
    const [bulkTranscriptWindow, setBulkTranscriptWindow] = useState<"30d" | "all">("30d");
    const [isBulkTranscribingAudio, setIsBulkTranscribingAudio] = useState(false);
    const {
        showTranscriptSearch,
        setShowTranscriptSearch,
        transcriptSearchQuery,
        setTranscriptSearchQuery,
        isTranscriptSearching,
        transcriptSearchError,
        transcriptSearchTotal,
        transcriptSearchResults,
        highlightedMessageId,
        messageRefs,
        jumpToMessage,
        handleTranscriptSearch,
    } = useChatWindowTranscriptSearch({ conversationId: conversation.id });
    const canUseTranscriptOnDemand = transcriptOnDemandEnabled !== false;
    const {
        translatingVisibleThread,
        autoTranslatingThread,
        dismissTranslationBanner,
        threadTranslationMode,
        setThreadTranslationMode,
        resolvedTranslationTargetLanguage,
        inboundForeignCandidates,
        resolvedTranslationTargetLanguageLabel,
        shouldShowTranslationBanner,
        handleTranslateVisibleThread,
    } = useChatWindowThreadTranslation({
        conversation,
        messages,
        onTranslateVisibleThread,
        translationReadEnabled,
        translationBannerEnabled,
    });

    useEffect(() => {
        if (process.env.NODE_ENV === "production") return;
        const mountedMessageCount = timelineItems.filter((item) => item.kind === "message").length;
        const mountedActivityCount = timelineItems.length - mountedMessageCount;
        const logKey = [
            conversation.id,
            timelineItems.length,
            mountedMessageCount,
            mountedActivityCount,
            loading ? "loading" : "ready",
            isTimelineReady ? "painted" : "hidden",
        ].join(":");
        if (lastTimelineCountLogRef.current === logKey) return;
        lastTimelineCountLogRef.current = logKey;
        console.debug("[perf:conversations.chat_timeline_mount_count]", {
            conversationId: conversation.id,
            mountedItemCount: timelineItems.length,
            mountedMessageCount,
            mountedActivityCount,
            sourceMessageCount: messages.length,
            sourceActivityCount: activityLog.length,
            loading,
            initialPaintReady: isTimelineReady,
        });
    }, [activityLog.length, conversation.id, isTimelineReady, loading, messages.length, timelineItems]);

    // Reset transient state when conversation changes
    useEffect(() => {
        setIsBulkTranscribingAudio(false);
        setActiveSurfaceChannel(getInitialSurfaceChannel(conversation));
        setSuggestedResponsesCollapsed(typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
        setScheduledMessagesOpen(false);
        setEditingScheduledId(null);
    }, [conversation.id]);

    const loadScheduledMessages = useCallback(async () => {
        if (!canDeliver || !conversation.id) return;
        setScheduledMessagesLoading(true);
        try {
            const params = new URLSearchParams({ conversationId: conversation.id, limit: "30" });
            const response = await fetch(`/api/admin/conversations/scheduled-messages?${params.toString()}`);
            const payload = await response.json().catch(() => ({}));
            if (response.ok && payload?.success && Array.isArray(payload.items)) {
                setScheduledMessages(payload.items);
            }
        } catch (error) {
            console.error("Failed to load scheduled messages:", error);
        } finally {
            setScheduledMessagesLoading(false);
        }
    }, [canDeliver, conversation.id]);

    useEffect(() => {
        void loadScheduledMessages();
    }, [loadScheduledMessages, scheduledMessagesRefreshToken]);

    const handleScheduleMessage = useCallback(async (args: {
        body: string;
        channel: ComposerChannel;
        scheduledFor: string;
        scheduledTimeZone?: string | null;
        scheduledLocal?: string | null;
    }) => {
        const response = await fetch("/api/admin/conversations/scheduled-messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                conversationId: conversation.id,
                contactId: conversation.contactId,
                body: args.body,
                channel: args.channel,
                scheduledFor: args.scheduledFor,
                scheduledTimeZone: args.scheduledTimeZone || null,
                scheduledLocal: args.scheduledLocal || null,
                source: "composer",
            }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.success) {
            return { success: false, error: String(payload?.error || "Could not schedule message.") };
        }
        await loadScheduledMessages();
        return { success: true };
    }, [conversation.contactId, conversation.id, loadScheduledMessages]);

    const handleCancelScheduledMessage = useCallback(async (id: string) => {
        const response = await fetch(`/api/admin/conversations/scheduled-messages/${encodeURIComponent(id)}`, {
            method: "DELETE",
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.success) {
            console.error("Failed to cancel scheduled message:", payload?.error || response.statusText);
            return;
        }
        await loadScheduledMessages();
    }, [loadScheduledMessages]);

    const handleSendScheduledMessageNow = useCallback(async (id: string) => {
        if (!canDeliver) return;
        const response = await fetch(`/api/admin/conversations/scheduled-messages/${encodeURIComponent(id)}`, {
            method: "POST",
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.success) {
            console.error("Failed to send scheduled message:", payload?.error || response.statusText);
            return;
        }
        await loadScheduledMessages();
    }, [canDeliver, loadScheduledMessages]);

    const startEditingScheduledMessage = useCallback((item: ScheduledMessageItem) => {
        setEditingScheduledId(item.id);
        setEditingScheduledBody(item.body);
        setEditingScheduledLocal(toScheduledLocalInput(item.scheduledFor));
    }, []);

    const handleSaveScheduledMessageEdit = useCallback(async () => {
        if (!editingScheduledId) return;
        const scheduledDate = parseDatetimeLocalValue(editingScheduledLocal);
        if (!scheduledDate) return;
        const deviceTimeZone = getBrowserTimeZone();
        const response = await fetch(`/api/admin/conversations/scheduled-messages/${encodeURIComponent(editingScheduledId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                body: editingScheduledBody,
                scheduledFor: scheduledDate.toISOString(),
                scheduledTimeZone: deviceTimeZone,
                scheduledLocal: editingScheduledLocal,
            }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.success) {
            console.error("Failed to update scheduled message:", payload?.error || response.statusText);
            return;
        }
        setEditingScheduledId(null);
        await loadScheduledMessages();
    }, [editingScheduledBody, editingScheduledId, editingScheduledLocal, loadScheduledMessages]);

    const handleBulkTranscribeUnprocessedAudio = useCallback(async (window: "30d" | "all") => {
        if (!onBulkTranscribeUnprocessedAudio || isBulkTranscribingAudio) return;
        setIsBulkTranscribingAudio(true);
        try {
            await Promise.resolve(onBulkTranscribeUnprocessedAudio({ window }));
        } finally {
            setIsBulkTranscribingAudio(false);
        }
    }, [isBulkTranscribingAudio, onBulkTranscribeUnprocessedAudio]);

    const handleTranscriptKeyword = useCallback((keyword: string) => {
        setTranscriptSearchQuery(keyword);
        void handleTranscriptSearch(keyword);
    }, [handleTranscriptSearch]);

    const conversationType = String(conversation.lastMessageType || conversation.type || "").toUpperCase();
    const isWhatsAppConversation = canDeliver && conversationType.includes("WHATSAPP");
    const isEmailConversation = canDeliver && (conversation.type === 'Email' || conversation.lastMessageType === 'TYPE_EMAIL' || conversationType.includes("EMAIL"));
    const conversationChannelInfo = getConversationChannelInfo(conversation);
    const conversationChannelLabel = conversationChannelInfo.name;
    const nextSource = useMemo(() => loading ? null : inboundSource(conversation, messages), [loading, conversation, messages]);
    const channel = canDeliver && activeSurfaceChannel !== "default" ? activeSurfaceChannel : undefined;
    const allowPaste = !loading && !nextSource && conversation.status !== "closed" && !!conversation.contactId
        && !messages.some(message => message.direction === "inbound" && message.body?.trim());
    const latestMessageId = allowPaste ? messages.reduce<Message | null>((latest, message) =>
        !latest || Date.parse(message.dateAdded) > Date.parse(latest.dateAdded) ? message : latest, null)?.id ?? null : null;
    const reviewedReply = useReviewedReply(
        JSON.stringify([accountId, conversation.locationId, conversation.id, conversation.contactId, activeSurfaceChannel]),
        composerDraft, onComposerDraftChange, onComposerDraftClear,
    );
    const conversationLifecycle = getConversationLifecycleUi(conversation.status);
    const surfaceTheme = getConversationSurfaceTheme(canDeliver ? activeSurfaceChannel : "default");
    const pendingSuggestedResponseCount = useMemo(
        () => getPendingSuggestedResponseCount(suggestedResponseQueue),
        [suggestedResponseQueue]
    );
    const activeScheduledMessages = useMemo(
        () => scheduledMessages.filter((item) => !["sent", "canceled"].includes(String(item.status || "").toLowerCase())),
        [scheduledMessages]
    );
    const nextScheduledMessage = activeScheduledMessages[0] || null;
    const groupedTimelineItems = useMemo(
        () => groupAdjacentWhatsAppImageMessages(timelineItems),
        [timelineItems]
    );
    const hasMobileMoreActions = (
        selectionBatch.length > 0
        || (!!isWhatsAppConversation && !!onSync)
        || (!!isWhatsAppConversation && !!canUseTranscriptOnDemand && !!onBulkTranscribeUnprocessedAudio)
        || (!!isEmailConversation && !!onFetchHistory)
    );

    return (
        <div
            data-chat-active-conversation-id={conversation.id}
            data-chat-initial-paint-ready={isTimelineReady ? "true" : "false"}
            data-chat-mounted-timeline-items={timelineItems.length}
            data-chat-mounted-messages={messages.length}
            data-chat-mounted-activity-items={activityLog.length}
            className={cn("h-full min-h-0 flex flex-col min-w-0 overflow-hidden", surfaceTheme.rootClassName)}
        >
            {/* Header */}
            <div className="h-12 border-b flex items-center px-3 sm:h-16 sm:px-6 shrink-0 justify-between bg-form-surface z-10 gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                    {onBack && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            onClick={onBack}
                            title="Back to conversations"
                        >
                            <ArrowLeft className="h-4 w-4 text-form-muted" />
                        </Button>
                    )}
                    <div className="w-0 flex-1 min-w-0 overflow-hidden">
                        <h3 className="block w-full truncate font-bold text-form-ink">{conversation.contactName || "Unknown Contact"}</h3>
                        <div className="flex items-center gap-2 mt-0.5 min-w-0">
                            <span className={cn("flex h-2 w-2 rounded-full shrink-0", conversationLifecycle.dotClassName)} />
                            <p className="text-xs text-form-muted font-medium truncate min-w-0 flex-1">
                                {conversationChannelLabel} • {conversationLifecycle.label}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="flex items-center gap-1 sm:gap-2 shrink-0 min-w-0">
                    <ChatOwnership key={JSON.stringify([accountId, conversation.locationId, conversation.id])} accountId={accountId} conversation={conversation} />
                    {onOpenMissionControl && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            onClick={onOpenMissionControl}
                            title={canDeliver ? "Open AI Coordinator" : "Open conversation details"}
                        >
                            <ListTodo className="h-4 w-4 text-form-muted" />
                        </Button>
                    )}
                    {selectionBatch.length > 0 && (
                        <>
                            <TooltipProvider delayDuration={200}>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-8 gap-1 px-2 text-xs"
                                            onClick={handleSummarizeBatch}
                                            disabled={isSummarizingBatch}
                                            title="Summarize all queued snippets into one CRM log entry"
                                        >
                                            {isSummarizingBatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                                            {isSummarizingBatch ? (
                                                "..."
                                            ) : (
                                                <>
                                                    <span className="sm:hidden">Batch ({selectionBatch.length})</span>
                                                    <span className="hidden sm:inline">Summarize Batch ({selectionBatch.length})</span>
                                                </>
                                            )}
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Summarize all queued snippets</TooltipContent>
                                </Tooltip>
                            </TooltipProvider>

                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 hidden sm:inline-flex"
                                onClick={handleClearSelectionBatch}
                                title="Clear queued summary snippets"
                            >
                                <Trash2 className="h-3.5 w-3.5 text-form-muted" />
                            </Button>
                        </>
                    )}
                    {isWhatsAppConversation && onSync && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className="hidden sm:inline-flex"
                            onClick={onSync}
                            disabled={whatsAppHistorySync.status === "syncing"}
                            title={whatsAppHistorySync.status === "syncing" ? "Syncing WhatsApp history" : "Sync WhatsApp History"}
                            aria-label={whatsAppHistorySync.status === "syncing" ? "Syncing WhatsApp history" : "Sync WhatsApp history"}
                        >
                            <RefreshCw className={cn(
                                "h-4 w-4 text-form-muted",
                                whatsAppHistorySync.status === "syncing" && "animate-spin",
                            )} />
                        </Button>
                    )}
                    {isWhatsAppConversation
                        && canUseTranscriptOnDemand
                        && onBulkTranscribeUnprocessedAudio && (
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 hidden sm:inline-flex"
                                        disabled={isBulkTranscribingAudio}
                                        title="Transcribe unprocessed audio"
                                    >
                                        {isBulkTranscribingAudio ? (
                                            <Loader2 className="h-4 w-4 animate-spin text-form-muted" />
                                        ) : (
                                            <AudioLines className="h-4 w-4 text-form-muted" />
                                        )}
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-48">
                                    <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                                        Backfill Transcripts
                                    </DropdownMenuLabel>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={() => handleBulkTranscribeUnprocessedAudio("30d")} className="text-xs">
                                        Last 30 days
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => handleBulkTranscribeUnprocessedAudio("all")} className="text-xs">
                                        All in conversation
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                    <Button
                        variant={showTranscriptSearch ? "secondary" : "ghost"}
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => setShowTranscriptSearch((prev) => !prev)}
                        title="Search conversation"
                    >
                        <Search className="h-4 w-4 text-form-muted" />
                    </Button>
                    {isEmailConversation && onFetchHistory && (
                        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={onFetchHistory} title="Fetch Gmail History">
                            <RefreshCw className="h-4 w-4 text-form-muted" />
                        </Button>
                    )}

                    {hasMobileMoreActions && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 sm:hidden" title="More actions">
                                    <MoreHorizontal className="h-4 w-4 text-form-muted" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                                {selectionBatch.length > 0 && (
                                    <DropdownMenuItem onClick={handleClearSelectionBatch} className="gap-2">
                                        <Trash2 className="h-4 w-4" />
                                        Clear batch snippets
                                    </DropdownMenuItem>
                                )}
                                {isWhatsAppConversation && onSync && (
                                    <DropdownMenuItem
                                        onClick={onSync}
                                        className="gap-2"
                                        disabled={whatsAppHistorySync.status === "syncing"}
                                    >
                                        <RefreshCw className={cn("h-4 w-4", whatsAppHistorySync.status === "syncing" && "animate-spin")} />
                                        {whatsAppHistorySync.status === "syncing" ? "Syncing WhatsApp…" : "Sync WhatsApp History"}
                                    </DropdownMenuItem>
                                )}
                                {isWhatsAppConversation && canUseTranscriptOnDemand && onBulkTranscribeUnprocessedAudio && (
                                    <>
                                        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                                            Backfill transcripts
                                        </DropdownMenuLabel>
                                        <DropdownMenuItem onClick={() => handleBulkTranscribeUnprocessedAudio("30d")} className="text-xs">
                                            Last 30 days
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleBulkTranscribeUnprocessedAudio("all")} className="text-xs">
                                            All in conversation
                                        </DropdownMenuItem>
                                    </>
                                )}
                                {isEmailConversation && onFetchHistory && (
                                    <DropdownMenuItem onClick={onFetchHistory} className="gap-2">
                                        <RefreshCw className="h-4 w-4" />
                                        Fetch Gmail History
                                    </DropdownMenuItem>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </div>

            {isWhatsAppConversation && whatsAppHistorySync.status !== "idle" && (
                <div
                    role={whatsAppHistorySync.status === "error" ? "alert" : "status"}
                    aria-live="polite"
                    className={cn(
                        "flex shrink-0 items-start gap-2 border-b px-4 py-2 text-xs",
                        whatsAppHistorySync.status === "syncing" && "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent",
                        whatsAppHistorySync.status === "success" && "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text",
                        whatsAppHistorySync.status === "error" && "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger",
                    )}
                >
                    {whatsAppHistorySync.status === "syncing" && <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />}
                    <span>{whatsAppHistorySync.message}</span>
                </div>
            )}

            {showTranscriptSearch && (
                <div className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_80%,var(--form-surface))] px-4 py-3 space-y-3">
                    {showTranscriptSearch && (
                        <div className="rounded-md border border-form-line bg-form-surface p-3 space-y-2">
                            <div className="flex items-center gap-2">
                                <Search className="h-4 w-4 text-form-body" />
                                <p className="text-xs font-semibold text-form-ink">Search</p>
                            </div>
                            <div className="flex items-center gap-2">
                                <Input
                                    value={transcriptSearchQuery}
                                    onChange={(e) => setTranscriptSearchQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                            e.preventDefault();
                                            void handleTranscriptSearch();
                                        }
                                    }}
                                    placeholder="Search messages..."
                                    className="h-8 text-xs"
                                />
                                <Button
                                    type="button"
                                    size="sm"
                                    className="h-8 px-2 text-xs"
                                    onClick={() => void handleTranscriptSearch()}
                                    disabled={isTranscriptSearching}
                                >
                                    {isTranscriptSearching ? "Searching..." : "Search"}
                                </Button>
                            </div>
                            <div className="flex flex-wrap gap-1">
                                {TRANSCRIPT_SEARCH_KEYWORDS.map((keyword) => (
                                    <button
                                        key={keyword}
                                        type="button"
                                        className={cn(
                                            "rounded border px-2 py-0.5 text-xs transition-colors",
                                            transcriptSearchQuery.trim().toLowerCase() === keyword.toLowerCase()
                                                ? surfaceTheme.searchActiveChipClassName
                                                : "border-form-line bg-form-soft text-form-body hover:bg-form-soft"
                                        )}
                                        onClick={() => handleTranscriptKeyword(keyword)}
                                        disabled={isTranscriptSearching}
                                    >
                                        {keyword}
                                    </button>
                                ))}
                            </div>
                            {transcriptSearchError && (
                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg px-2 py-1 text-xs text-form-danger">
                                    {transcriptSearchError}
                                </div>
                            )}
                            {!transcriptSearchError && transcriptSearchQuery.trim() && !isTranscriptSearching && (
                                <div className="text-xs text-form-muted">
                                    {transcriptSearchTotal > 0
                                        ? `Showing ${transcriptSearchResults.length} of ${transcriptSearchTotal} matches.`
                                        : "No matches found for this query."}
                                </div>
                            )}
                            {transcriptSearchResults.length > 0 && (
                                <div className="max-h-52 space-y-1 overflow-y-auto rounded border border-form-line bg-form-soft p-1.5">
                                    {transcriptSearchResults.map((match) => (
                                        <button
                                            key={`${match.transcriptId}:${match.messageId}`}
                                            type="button"
                                            onClick={() => jumpToMessage(match.messageId)}
                                            className={cn("w-full rounded border border-transparent bg-form-surface px-2 py-1.5 text-left text-xs", surfaceTheme.searchResultHoverClassName)}
                                        >
                                            <div className="flex items-center gap-2 text-xs text-form-muted">
                                                <span><StudioTime value={match.messageDate} /></span>
                                                <span className="uppercase">{match.direction}</span>
                                                {match.source === "transcript" && <span className="text-form-accent">transcript</span>}
                                            </div>
                                            <p className="mt-0.5 text-form-body line-clamp-2">{match.snippet || "(empty snippet)"}</p>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {shouldShowTranslationBanner && (
                <div className="border-b bg-[color:color-mix(in_srgb,var(--form-notice-bg)_70%,var(--form-surface))] px-3 py-1.5 sm:px-4 sm:py-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-form-notice sm:hidden">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                            <Languages className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">Translate thread?</span>
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                            <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => void handleTranslateVisibleThread()}
                                disabled={translatingVisibleThread}
                            >
                                {translatingVisibleThread ? "Translating..." : "Translate"}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={dismissTranslationBanner}
                            >
                                Hide
                            </Button>
                        </div>
                    </div>
                    <div className="hidden flex-wrap items-center gap-2 text-xs text-form-notice sm:flex">
                        <Languages className="h-3.5 w-3.5" />
                        <span className="font-medium">Some inbound messages appear to be in another language.</span>
                        <Button
                            type="button"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => void handleTranslateVisibleThread()}
                            disabled={translatingVisibleThread}
                        >
                            {translatingVisibleThread ? "Translating..." : "Translate visible thread"}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={dismissTranslationBanner}
                        >
                            Not now
                        </Button>
                    </div>
                </div>
            )}

            {translationReadEnabled && inboundForeignCandidates.length >= 2 && (
                <div className="border-b bg-form-soft px-3 py-1.5 sm:px-4 sm:py-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-form-body sm:hidden">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                            <Languages className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                                {threadTranslationMode === "translated"
                                    ? `Viewing ${resolvedTranslationTargetLanguageLabel}`
                                    : "Viewing original"}
                            </span>
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                            {(translatingVisibleThread || autoTranslatingThread) && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-form-muted" />
                            )}
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-7 w-7"
                                        aria-label="Change message language view"
                                    >
                                        <MoreHorizontal className="h-4 w-4" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-44">
                                    <DropdownMenuLabel>Message view</DropdownMenuLabel>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={() => setThreadTranslationMode("translated")}>
                                        Show translation
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => setThreadTranslationMode("original")}>
                                        Show original
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    </div>
                    <div className="hidden flex-wrap items-center gap-2 text-xs text-form-body sm:flex">
                        <Languages className="h-3.5 w-3.5" />
                        <span className="font-medium">
                            {threadTranslationMode === "translated"
                                ? `View messages in: ${resolvedTranslationTargetLanguageLabel}.`
                                : "Viewing original customer text."}
                        </span>
                        {(translatingVisibleThread || autoTranslatingThread) && (
                            <span className="inline-flex items-center gap-1 text-form-muted">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Preparing translation
                            </span>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            variant={threadTranslationMode === "translated" ? "secondary" : "ghost"}
                            className="h-7 px-2 text-xs"
                            onClick={() => setThreadTranslationMode("translated")}
                        >
                            Show translation
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={threadTranslationMode === "original" ? "secondary" : "ghost"}
                            className="h-7 px-2 text-xs"
                            onClick={() => setThreadTranslationMode("original")}
                        >
                            Show original
                        </Button>
                    </div>
                </div>
            )}

            {/* Messages Area */}
            <div
                ref={scrollRef}
                className={cn(
                    "flex-1 min-h-0 overflow-y-auto overflow-x-hidden",
                    getConversationTimelineScrollClassName(),
                    surfaceTheme.timelineClassName
                )}
            >
                <div
                    ref={timelineContentRef}
                    className={cn(
                        getConversationTimelineContentClassName(),
                        !loading && timelineItems.length > 0 && !isTimelineReady && "opacity-0"
                    )}
                >
                    {loading && (
                        <div className="flex justify-center p-8">
                            <Loader2 className={cn("h-8 w-8 animate-spin", surfaceTheme.loadingIconClassName)} />
                        </div>
                    )}

                    {!loading && messages.length === 0 && (
                        <div className="flex flex-col items-center justify-center h-full text-center text-form-muted space-y-4">
                            <div className="h-12 w-12 rounded-full bg-form-soft flex items-center justify-center">
                                <MessageSquare className="h-6 w-6 text-form-canvas" />
                            </div>
                            <p>No messages yet. Start the conversation!</p>
                        </div>
                    )}

                    {groupedTimelineItems.map((item) => {
                        if (item.kind === 'activity') {
                            return (
                                <div key={`activity-${item.activity.id}`} className="min-w-0 max-w-full overflow-x-hidden">
                                    <ActivityLogEntry
                                        item={item.activity}
                                        contactName={conversation.contactName}
                                        surfaceTheme={surfaceTheme}
                                        onActivityUpdated={onActivityEntryUpdated as ComponentProps<typeof ActivityLogEntry>["onActivityUpdated"]}
                                        onActivityDeleted={onActivityEntryDeleted}
                                    />
                                </div>
                            );
                        }
                        if (item.kind === "image-group") {
                            const latestMessage = item.group.messages[item.group.messages.length - 1];
                            const enableMountAnimation = getEnableMountAnimation(latestMessage.id);
                            return (
                                <div
                                    key={item.group.id}
                                    ref={(node) => {
                                        for (const message of item.group.messages) {
                                            messageRefs.current[message.id] = node;
                                        }
                                    }}
                                    className={cn(
                                        "rounded-xl transition-colors min-w-0 max-w-full overflow-x-hidden",
                                        item.group.messages.some((message) => highlightedMessageId === message.id) && surfaceTheme.highlightedMessageClassName,
                                        enableMountAnimation && "animate-in fade-in slide-in-from-bottom-2 duration-300"
                                    )}
                                >
                                    <MessageImageGroup
                                        group={item.group}
                                        contactName={conversation.contactName}
                                    />
                                </div>
                            );
                        }
                        const m = item.message!;
                        const enableMountAnimation = getEnableMountAnimation(m.id);
                        return (
                            <div
                                key={m.id}
                                ref={(node) => {
                                    messageRefs.current[m.id] = node;
                                }}
                                className={cn(
                                    "rounded-xl transition-colors min-w-0 max-w-full overflow-x-hidden",
                                    highlightedMessageId === m.id && surfaceTheme.highlightedMessageClassName
                                )}
                            >
                                <MessageBubble
                                    message={m}
                                    locationId={conversation.locationId}
                                    contactPhone={conversation.contactPhone}
                                    contactEmail={conversation.contactEmail}
                                    contactName={conversation.contactName}
                                    onRefetchMedia={canDeliver ? onRefetchMedia : undefined}
                                    onRequestTranscript={canDeliver ? onRequestTranscript : undefined}
                                    onExtractViewingNotes={canDeliver ? onExtractViewingNotes : undefined}
                                    onRetryTranscript={canDeliver ? onRetryTranscript : undefined}
                                    aiModel={selectedModel}
                                    selectionBatch={selectionBatch}
                                    onAddSelectionToBatch={handleAddSelectionToBatch}
                                    onRemoveSelectionBatchItem={handleRemoveSelectionBatchItem}
                                    onClearSelectionBatch={handleClearSelectionBatch}
                                    enableMountAnimation={enableMountAnimation}
                                    onResendMessage={canDeliver ? onResendMessage : undefined}
                                    onSendSmsFallback={canDeliver ? onSendSmsFallback : undefined}
                                    smsRelayEnabled={canDeliver && smsRelayEnabled}
                                    translationReadEnabled={translationReadEnabled}
                                    threadTranslationMode={threadTranslationMode}
                                    preferredDisplayLanguage={resolvedTranslationTargetLanguage}
                                    onTranslateMessage={onTranslateMessage}
                                />
                                {nextSource && nextSource.id === m.id && (
                                    <InboundNextSteps
                                        onReviewProposal={canDeliver ? onReviewProposal : undefined}
                                        messages={messages} conversation={conversation} accountId={accountId}
                                        key={JSON.stringify([accountId, conversation.locationId, conversation.id, conversation.contactId, m.id, activeSurfaceChannel])}
                                        conversationId={conversation.id}
                                        contactId={conversation.contactId}
                                        body={nextSource.body}
                                        channel={channel}
                                        useDraft={reviewedReply.insert}
                                        requestDraft={onGenerateDraft ? async () => {
                                            const result = await onGenerateDraft(
                                                undefined, selectedModel || undefined, undefined, null,
                                                canDeliver && activeSurfaceChannel !== "default" ? activeSurfaceChannel : null
                                            );
                                            return result?.truncated || result?.blockedReason ? null : result?.draft ?? null;
                                        } : undefined}
                                    />
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

            {allowPaste && <div className="flex flex-wrap justify-center px-2 py-1">
                <ReplyReview paste
                    key={JSON.stringify([accountId, conversation.locationId, conversation.id, conversation.contactId, latestMessageId, activeSurfaceChannel])}
                    target={{ accountId, locationId: conversation.locationId, conversationId: conversation.id, contactId: conversation.contactId, latestMessageId, channel }}
                    useDraft={reviewedReply.insert}
                />
            </div>}
            <SuggestedResponseQueue
                items={suggestedResponseQueue}
                loading={suggestedResponseQueueLoading}
                onAccept={async (id, mode) => {
                    if (!onAcceptSuggestedResponse || (!canDeliver && mode !== "insertOnly")) return;
                    await onAcceptSuggestedResponse(id, mode);
                }}
                onReject={async (id, reason) => {
                    if (!onRejectSuggestedResponse) return;
                    await onRejectSuggestedResponse(id, reason);
                }}
                surfaceTheme={surfaceTheme}
                collapsed={suggestedResponsesCollapsed}
                onCollapsedChange={setSuggestedResponsesCollapsed}
            />

            {canDeliver && activeScheduledMessages.length > 0 && (
                <div className="border-t border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-soft)_70%,var(--form-surface))] px-3 py-2">
                    <button
                        type="button"
                        className="flex w-full min-w-0 items-center justify-between gap-2 text-left"
                        onClick={() => setScheduledMessagesOpen((open) => !open)}
                    >
                        <span className="flex min-w-0 items-center gap-2">
                            <CalendarClock className="h-4 w-4 shrink-0 text-form-accent" />
                            <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-form-accent">
                                    {activeScheduledMessages.length} scheduled
                                    {nextScheduledMessage ? ` · ${formatScheduledDate(nextScheduledMessage.scheduledFor, nextScheduledMessage.scheduledTimeZone)}` : ""}
                                </span>
                                {nextScheduledMessage && (
                                    <span className="block truncate text-xs text-form-accent">
                                        {nextScheduledMessage.body}
                                    </span>
                                )}
                            </span>
                        </span>
                        <span className="shrink-0 text-xs font-medium text-form-accent">
                            {scheduledMessagesOpen ? "Hide" : "Review"}
                        </span>
                    </button>

                    {scheduledMessagesOpen && (
                        <div className="mt-2 max-h-72 space-y-2 overflow-y-auto rounded-md bg-form-soft p-2">
                            {scheduledMessagesLoading ? (
                                <div className="flex items-center gap-2 px-2 py-3 text-xs text-form-muted">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    Loading scheduled messages...
                                </div>
                            ) : (
                                activeScheduledMessages.map((item) => {
                                    const isEditing = editingScheduledId === item.id;
                                    return (
                                        <div key={item.id} className="rounded-md border border-form-line p-2 text-xs">
                                            <div className="mb-1 flex items-center justify-between gap-2 text-xs text-form-muted">
                                                <span>
                                                    {item.channel} · {formatScheduledDate(item.scheduledFor, item.scheduledTimeZone)}
                                                    {item.scheduledTimeZone ? ` · ${item.scheduledTimeZone}` : ""}
                                                </span>
                                                <span className={cn(
                                                    "rounded px-1.5 py-0.5 font-medium",
                                                    item.reviewRecommended
                                                        ? "bg-form-notice-bg text-form-notice"
                                                        : "bg-form-soft text-form-body"
                                                )}>
                                                    {item.reviewRecommended ? "Review" : item.status}
                                                </span>
                                            </div>
                                            {isEditing ? (
                                                <div className="space-y-2">
                                                    <Input
                                                        type="datetime-local"
                                                        step={300}
                                                        value={editingScheduledLocal}
                                                        onChange={(event) => setEditingScheduledLocal(event.target.value)}
                                                        className="h-8 text-xs"
                                                    />
                                                    <Textarea
                                                        value={editingScheduledBody}
                                                        onChange={(event) => setEditingScheduledBody(event.target.value)}
                                                        rows={3}
                                                        className="min-h-[76px] resize-none text-xs"
                                                    />
                                                    <div className="flex justify-end gap-1.5">
                                                        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEditingScheduledId(null)}>
                                                            Cancel
                                                        </Button>
                                                        <Button type="button" size="sm" className="h-7 px-2 text-xs" onClick={() => void handleSaveScheduledMessageEdit()}>
                                                            Save
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <>
                                                    <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-form-ink">
                                                        <LinkifiedText text={item.body} linkClassName="text-form-accent" />
                                                    </p>
                                                    {item.lastError && (
                                                        <div className="mt-1 rounded border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg px-2 py-1 text-xs text-form-danger">
                                                            {item.lastError}
                                                        </div>
                                                    )}
                                                    <div className="mt-2 flex justify-end gap-1.5">
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-7 gap-1 px-2 text-xs"
                                                            onClick={() => startEditingScheduledMessage(item)}
                                                        >
                                                            <Pencil className="h-3.5 w-3.5" />
                                                            Edit
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-7 gap-1 px-2 text-xs"
                                                            onClick={() => void handleSendScheduledMessageNow(item.id)}
                                                        >
                                                            <Send className="h-3.5 w-3.5" />
                                                            Send now
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-7 gap-1 px-2 text-xs text-form-danger hover:bg-form-removed-bg hover:text-form-danger"
                                                            onClick={() => void handleCancelScheduledMessage(item.id)}
                                                        >
                                                            <X className="h-3.5 w-3.5" />
                                                            Cancel
                                                        </Button>
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    )}
                </div>
            )}

            {reviewedReply.undo}
            <ConversationComposer
                key={conversation.id}
                conversation={conversation}
                draft={composerDraft}
                onDraftChange={onComposerDraftChange}
                onDraftClear={onComposerDraftClear}
                onSendMessage={onSendMessage}
                onScheduleMessage={canDeliver ? handleScheduleMessage : undefined}
                onSendMedia={canDeliver ? onSendMedia : undefined}
                onGenerateDraft={onGenerateDraft}
                onSetReplyLanguageOverride={onSetReplyLanguageOverride}
                onPreviewTranslatedReply={onPreviewTranslatedReply}
                translationWriteEnabled={translationWriteEnabled}
                suggestions={suggestions}
                onModelChange={setSelectedModel}
                insertDraftSeed={composerInsertSeed}
                viewingLanguageLabel={resolvedTranslationTargetLanguage}
                smsRelayEnabled={smsRelayEnabled}
                surfaceTheme={surfaceTheme}
                onSelectedChannelChange={(channel) => setActiveSurfaceChannel(channel)}
                onAddActivityEntry={onAddActivityEntry}
                suggestedResponseCount={pendingSuggestedResponseCount}
                suggestedResponsesCollapsed={suggestedResponsesCollapsed}
                onToggleSuggestedResponses={() => setSuggestedResponsesCollapsed((collapsed) => !collapsed)}
            />
        </div>
    );
}
