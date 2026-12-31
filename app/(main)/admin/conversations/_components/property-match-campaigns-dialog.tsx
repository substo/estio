'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, Database, Link2, List, Loader2, Megaphone, Pencil, Plus, Search, Send, StopCircle, Trash2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { AiModelSelect } from "@/components/ai/ai-model-select";
import { useAiModelCatalog } from "@/components/ai/use-ai-model-catalog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
    createPropertyMatchCampaignAction,
    createPropertyMatchCampaignFromSourceAction,
    deletePropertyMatchCampaignAction,
    generatePropertyMatchCandidateDraftAction,
    getPropertyMatchCampaignModelPreferenceAction,
    getPropertyMatchCampaignDetailAction,
    listPropertyMatchCampaignsAction,
    retryPropertyMatchCampaignAiErrorsAction,
    reviewPropertyMatchCandidateAction,
    savePropertyMatchCandidateDraftAction,
    savePropertyMatchCampaignModelPreferenceAction,
    searchPropertyMatchCampaignPropertiesAction,
    sendPropertyMatchCandidateAction,
    updatePropertyMatchCampaignAction,
    updatePropertyMatchCampaignProcessingConfigAction,
} from "../actions";

type PropertyResult = {
    id: string;
    title: string;
    reference?: string | null;
    goal?: string | null;
    type?: string | null;
    price?: number | null;
    bedrooms?: number | null;
    city?: string | null;
    propertyLocation?: string | null;
};

type Campaign = {
    id: string;
    title: string;
    status: string;
    property?: { title?: string | null; reference?: string | null } | null;
    totalCandidates: number;
    processedCandidates: number;
    yesCount: number;
    maybeCount: number;
    noCount: number;
    approvedCount: number;
    sentCount: number;
    queueCounts?: QueueCounts | null;
    priorityNote?: string | null;
    scoringModel?: string | null;
    fallbackPolicy?: "same_provider" | "allow_paid" | null;
    collectionStatus?: string | null;
    processingStartedAt?: string | null;
    processingFinishedAt?: string | null;
    lastError?: string | null;
};

type QueueCounts = {
    allCount: number;
    pendingAiCount: number;
    queuedAiCount?: number;
    processingAiCount?: number;
    reviewCount: number;
    approvedCount: number;
    sentCount: number;
    skippedCount: number;
    rejectedCount: number;
    needsProfileVerificationCount: number;
    aiErrorCount: number;
    notMatchCount: number;
    alreadySharedCount: number;
};

type Candidate = {
    id: string;
    contactId: string;
    conversationId?: string | null;
    aiVerdict: "yes" | "maybe" | "no";
    aiReviewStatus?: string | null;
    aiReviewAttempts?: number;
    reviewerStatus: string;
    confidence?: number | null;
    matchSummary?: string | null;
    reasoning?: string | null;
    evidence?: {
        structured?: {
            dimensions?: Array<{
                key?: string;
                label?: string;
                propertyValue?: string | number | null;
                requirementValue?: string | number | null;
                status?: "yes" | "maybe" | "no" | "unknown";
                reason?: string;
            }>;
            overallScore?: number;
            disqualifiers?: string[];
            hardMismatches?: string[];
        };
        aiRun?: {
            modelRequested?: string | null;
            modelUsed?: string | null;
            provider?: string | null;
            scoredAt?: string | null;
        };
        decisionContext?: {
            contactSummary?: string | null;
            propertySummary?: string | null;
            [key: string]: unknown;
        } | null;
    } | null;
    preferredChannel?: "SMS" | "Email" | "WhatsApp" | "SMS_RELAY" | string | null;
    draftBody?: string;
    reviewedAt?: string | null;
    sentAt?: string | null;
    rejectedReason?: string | null;
    lastError?: string | null;
    contact?: {
        createdAt?: string | null;
        updatedAt?: string | null;
        name?: string | null;
        phone?: string | null;
        email?: string | null;
        contactType?: string | null;
        leadGoal?: string | null;
        profileVerificationStatus?: string | null;
        requirementStatus?: string | null;
        requirementBedrooms?: string | null;
        requirementMaxPrice?: string | null;
        requirementPropertyTypes?: string[];
        requirementPropertyLocations?: string[];
        requirementSummary?: string | null;
    } | null;
    conversation?: {
        id: string;
        ghlConversationId?: string | null;
        lastMessageAt?: string | null;
        updatedAt?: string | null;
    } | null;
};

type CampaignDetail = {
    campaign: Campaign;
    candidates: Candidate[];
    queue: Queue;
};

type Queue = "review" | "approved" | "sent" | "skipped" | "rejected" | "needs_profile_verification" | "ai_error" | "not_match" | "already_shared" | "all";
type FallbackPolicy = "same_provider" | "allow_paid";
type CampaignCreationSource = "database" | "website";
type MobileCampaignView = "campaigns" | "campaign" | "review";
type CampaignDetailMode = "overview" | "review";
type BatchProgress = {
    campaignId: string;
    phase: "collecting" | "analyzing" | "stopped" | "done" | "failed";
    collected: number;
    analyzed: number;
    failed: number;
    lastProcessed: number;
    lastCollected: number;
    startedAt: number;
    lastUpdatedAt: number;
    pollCount: number;
    observedProcessedCandidates: number;
    observedTotalCandidates: number;
    message: string;
};

const QUEUE_OPTIONS: Array<{ value: Queue; label: string; countKey: keyof QueueCounts }> = [
    { value: "review", label: "Prospects", countKey: "reviewCount" },
    { value: "approved", label: "Approved", countKey: "approvedCount" },
    { value: "sent", label: "Sent", countKey: "sentCount" },
    { value: "skipped", label: "Skipped", countKey: "skippedCount" },
    { value: "rejected", label: "Rejected", countKey: "rejectedCount" },
    { value: "needs_profile_verification", label: "Missing info", countKey: "needsProfileVerificationCount" },
    { value: "ai_error", label: "AI errors", countKey: "aiErrorCount" },
    { value: "not_match", label: "Not suitable", countKey: "notMatchCount" },
    { value: "already_shared", label: "Already shared", countKey: "alreadySharedCount" },
    { value: "all", label: "All", countKey: "allCount" },
];

const PROPERTY_SEARCH_LIMIT = 12;
const PROPERTY_SEARCH_DEBOUNCE_MS = 350;
const LIVE_BATCH_POLL_MS = 1500;

function formatMoney(value?: number | null) {
    return Number.isFinite(Number(value)) ? `€${Number(value).toLocaleString()}` : "No price";
}

function plainStatus(value?: string | null) {
    const text = (value || "").replace(/[_-]+/g, " ").trim().toLowerCase();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

function confidenceLabel(value?: number | null) {
    if (!Number.isFinite(Number(value))) return "";
    return `${Math.round(Number(value) * 100)}%`;
}

function campaignLabel(campaign?: Campaign | null) {
    return campaign?.title || campaign?.property?.title || "Untitled campaign";
}

function isIncludedSubscriptionModel(modelValue?: string | null) {
    return String(modelValue || "").startsWith("chatgpt_subscription:");
}

function campaignModelFriendlyLabel(model: { value: string; label: string }) {
    const modelName = model.label
        .replace(/^ChatGPT Subscription\s*/i, "ChatGPT · ")
        .trim();
    return isIncludedSubscriptionModel(model.value)
        ? `Included with subscription — ${modelName}`
        : `Pay per use — ${modelName}`;
}

function candidateRequirementLine(candidate: Candidate) {
    return [
        candidate.contact?.requirementStatus,
        candidate.contact?.requirementBedrooms,
        candidate.contact?.requirementMaxPrice,
        candidate.contact?.requirementPropertyLocations?.join(", "),
    ].filter(Boolean).join(" · ");
}

function candidateStructuredDimensions(candidate: Candidate) {
    return (candidate.evidence?.structured?.dimensions || [])
        .filter((dimension) => dimension?.label && ["goal", "location", "price", "bedrooms", "type", "size", "features", "condition", "sparse", "status"].includes(String(dimension.key || "")))
        .slice(0, 9);
}

function dimensionStatusClass(status?: string) {
    if (status === "yes") return "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text";
    if (status === "no") return "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger";
    if (status === "maybe") return "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice";
    return "border-form-line bg-form-surface text-form-body";
}

function formatDimensionValue(value: unknown) {
    if (value == null || value === "") return "Any";
    return String(value);
}

function candidateNeedsProfileVerification(candidate: Candidate) {
    const summary = String(candidate.matchSummary || "").toLowerCase();
    const reasoning = String(candidate.reasoning || "").toLowerCase();
    return summary.includes("needs profile verification") || reasoning.includes("not globally verified");
}

function campaignQueueCounts(campaign?: Campaign | null): QueueCounts {
    return {
        allCount: campaign?.queueCounts?.allCount ?? campaign?.totalCandidates ?? 0,
        pendingAiCount: campaign?.queueCounts?.pendingAiCount ?? Math.max(0, Number(campaign?.totalCandidates || 0) - Number(campaign?.processedCandidates || 0)),
        queuedAiCount: campaign?.queueCounts?.queuedAiCount ?? campaign?.queueCounts?.pendingAiCount ?? Math.max(0, Number(campaign?.totalCandidates || 0) - Number(campaign?.processedCandidates || 0)),
        processingAiCount: campaign?.queueCounts?.processingAiCount ?? 0,
        reviewCount: campaign?.queueCounts?.reviewCount ?? Math.max(0, Number(campaign?.yesCount || 0) + Number(campaign?.maybeCount || 0) - Number(campaign?.approvedCount || 0) - Number(campaign?.sentCount || 0)),
        approvedCount: campaign?.queueCounts?.approvedCount ?? campaign?.approvedCount ?? 0,
        sentCount: campaign?.queueCounts?.sentCount ?? campaign?.sentCount ?? 0,
        skippedCount: campaign?.queueCounts?.skippedCount ?? 0,
        rejectedCount: campaign?.queueCounts?.rejectedCount ?? 0,
        needsProfileVerificationCount: campaign?.queueCounts?.needsProfileVerificationCount ?? 0,
        aiErrorCount: campaign?.queueCounts?.aiErrorCount ?? 0,
        notMatchCount: campaign?.queueCounts?.notMatchCount ?? campaign?.noCount ?? 0,
        alreadySharedCount: campaign?.queueCounts?.alreadySharedCount ?? 0,
    };
}

function campaignIsStopped(campaign?: Campaign | null) {
    return campaign?.status === "canceled" || campaign?.collectionStatus === "canceled";
}

function campaignCanStop(campaign?: Campaign | null) {
    if (!campaign || campaignIsStopped(campaign)) return false;
    return campaign.status === "processing" || campaign.collectionStatus === "processing" || campaignQueueCounts(campaign).pendingAiCount > 0;
}

function queueEmptyLabel(queue: Queue) {
    if (queue === "review") return "No contacts need review.";
    if (queue === "approved") return "No approved drafts waiting to send.";
    if (queue === "sent") return "No sent contacts yet.";
    if (queue === "skipped") return "No skipped contacts yet.";
    if (queue === "rejected") return "No rejected contacts yet.";
    if (queue === "needs_profile_verification") return "No contacts are waiting on profile or requirement info.";
    if (queue === "ai_error") return "No AI reviews need retrying.";
    if (queue === "not_match") return "No contacts were marked as not a match.";
    if (queue === "already_shared") return "No contacts already had this property shared.";
    return "No candidates in this campaign.";
}

function reviewedCandidateShouldStayVisible(queue: Queue) {
    return queue === "all";
}

function formatDecisionDate(value?: string | null) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function progressPercent(campaign?: Campaign | null) {
    const total = Math.max(0, Number(campaign?.totalCandidates || 0));
    if (!total) return 0;
    const processed = Math.max(0, Math.min(total, Number(campaign?.processedCandidates || 0)));
    return Math.round((processed / total) * 100);
}

function formatElapsedTime(startedAt?: number | null, now = Date.now()) {
    if (!startedAt) return "0s";
    const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    if (minutes <= 0) return `${remainder}s`;
    return `${minutes}m ${remainder.toString().padStart(2, "0")}s`;
}

function campaignProcessingStage(campaign?: Campaign | null, progress?: BatchProgress | null) {
    const counts = campaignQueueCounts(campaign);
    if (progress?.phase === "failed") return "Failed";
    if (progress?.phase === "stopped" || campaignIsStopped(campaign)) return "Stopped";
    if (progress?.phase === "done") return "Complete";
    if (campaign?.collectionStatus === "processing") return "Checking contacts for this property";
    if (Number(counts.processingAiCount || 0) > 0) return `Scoring ${counts.processingAiCount} possible prospect${counts.processingAiCount === 1 ? "" : "s"}`;
    if (progress?.phase === "analyzing" && Number(counts.pendingAiCount || 0) > 0) {
        return `${counts.pendingAiCount} contact${counts.pendingAiCount === 1 ? "" : "s"} queued safely`;
    }
    if (Number(counts.pendingAiCount || 0) > 0) return "Preparing possible prospects to score";
    if (campaign?.status === "processing") return "Updating prospect results";
    return "Ready";
}

export function PropertyMatchCampaignsDialog({
    open,
    onOpenChange,
    onOpenConversation,
    initialCampaignId,
    initialCandidateId,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onOpenConversation?: (conversationId: string) => void;
    initialCampaignId?: string | null;
    initialCandidateId?: string | null;
}) {
    const [campaigns, setCampaigns] = useState<Campaign[]>([]);
    const [campaignsLoading, setCampaignsLoading] = useState(false);
    const [campaignSearch, setCampaignSearch] = useState("");
    const [createCampaignOpen, setCreateCampaignOpen] = useState(false);
    const [campaignCreationSource, setCampaignCreationSource] = useState<CampaignCreationSource>("database");
    const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
    const [detail, setDetail] = useState<CampaignDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [queue, setQueue] = useState<Queue>("review");
    const [propertyQuery, setPropertyQuery] = useState("");
    const [properties, setProperties] = useState<PropertyResult[]>([]);
    const [propertySearchLoading, setPropertySearchLoading] = useState(false);
    const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);
    const [propertyUrl, setPropertyUrl] = useState("");
    const [propertyText, setPropertyText] = useState("");
    const [priorityNote, setPriorityNote] = useState("");
    const [campaignFallbackPolicy, setCampaignFallbackPolicy] = useState<FallbackPolicy>("same_provider");
    const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
    const [editTitle, setEditTitle] = useState("");
    const [editPriorityNote, setEditPriorityNote] = useState("");
    const [campaignToDelete, setCampaignToDelete] = useState<Campaign | null>(null);
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [busyCandidateId, setBusyCandidateId] = useState<string | null>(null);
    const [processingCampaignId, setProcessingCampaignId] = useState<string | null>(null);
    const [cancelingCampaignId, setCancelingCampaignId] = useState<string | null>(null);
    const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
    const [progressNow, setProgressNow] = useState(() => Date.now());
    const [error, setError] = useState("");
    const [mobileView, setMobileView] = useState<MobileCampaignView>("campaigns");
    const [detailMode, setDetailMode] = useState<CampaignDetailMode>("overview");
    const [focusedCandidateIndex, setFocusedCandidateIndex] = useState(0);
    const [isPending, startTransition] = useTransition();
    const propertySearchRequestIdRef = useRef(0);
    const campaignSearchRequestIdRef = useRef(0);
    const detailRequestIdRef = useRef(0);
    const campaignPrefetchStartedRef = useRef(false);
    const lastCampaignLoadAtRef = useRef(0);
    const campaignSearchRef = useRef("");
    const processingRunRef = useRef(0);
    const { models: availableModels, resolveModelForKind, loading: modelCatalogLoading } = useAiModelCatalog();
    const defaultCampaignModel = resolveModelForKind("general");
    // Use the signed-in member's saved preference. Never inherit another login's browser choice.
    const [selectedCampaignModel, handleCampaignModelChange] = useState("");
    const [loadingPreference, setLoadingPreference] = useState(true);
    const modelValues = useMemo(() => new Set(availableModels.map((model) => model.value)), [availableModels]);
    const campaignModelOptions = useMemo(
        () => availableModels.map((model) => ({
            ...model,
            label: campaignModelFriendlyLabel(model),
        })),
        [availableModels],
    );

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoadingPreference(true);
        getPropertyMatchCampaignModelPreferenceAction()
            .then((result) => {
                if (cancelled) return;
                handleCampaignModelChange(String(result?.model || "").trim());
                setCampaignFallbackPolicy(result?.fallbackPolicy === "allow_paid" ? "allow_paid" : "same_provider");
            })
            .catch(() => {
                if (cancelled) return;
                handleCampaignModelChange("");
                setCampaignFallbackPolicy("same_provider");
                setError("Could not load your AI choice. Check the model before starting a campaign.");
            })
            .finally(() => { if (!cancelled) setLoadingPreference(false); });
        return () => { cancelled = true; };
    }, [open]);

    const selectedProperty = useMemo(
        () => properties.find((property) => property.id === selectedPropertyId) || null,
        [properties, selectedPropertyId],
    );

    useEffect(() => {
        campaignSearchRef.current = campaignSearch;
    }, [campaignSearch]);

    const refreshCampaigns = useCallback(async (queryOverride?: string) => {
        const query = queryOverride ?? campaignSearchRef.current;
        const requestId = campaignSearchRequestIdRef.current + 1;
        campaignSearchRequestIdRef.current = requestId;
        const rows = await listPropertyMatchCampaignsAction(query);
        if (campaignSearchRequestIdRef.current !== requestId) return [] as Campaign[];
        const campaignRows = rows as Campaign[];
        setCampaigns(campaignRows);
        lastCampaignLoadAtRef.current = Date.now();
        return campaignRows;
    }, []);

    const persistCampaignAiPreference = useCallback((model: string, fallbackPolicy: FallbackPolicy) => {
        void savePropertyMatchCampaignModelPreferenceAction(model, fallbackPolicy).catch((error) => {
            console.error("Failed to save property campaign AI preference", error);
        });
    }, []);

    const persistActiveCampaignAiConfig = useCallback((
        campaignId: string | null,
        model: string,
        fallbackPolicy: FallbackPolicy,
    ) => {
        if (!campaignId || !model) return;
        void updatePropertyMatchCampaignProcessingConfigAction(campaignId, {
            scoringModel: model,
            fallbackPolicy,
        }).then(() => refreshCampaigns()).catch((error) => {
            console.error("Failed to update campaign AI settings", error);
        });
    }, [refreshCampaigns]);

    const handlePersistentCampaignModelChange = useCallback((model: string, fallbackPolicyOverride?: FallbackPolicy) => {
        const fallbackPolicy = fallbackPolicyOverride || campaignFallbackPolicy;
        handleCampaignModelChange(model);
        persistCampaignAiPreference(model, fallbackPolicy);
        persistActiveCampaignAiConfig(selectedCampaignId, model, fallbackPolicy);
    }, [campaignFallbackPolicy, handleCampaignModelChange, persistActiveCampaignAiConfig, persistCampaignAiPreference, selectedCampaignId]);

    const handleDefaultCampaignModelChange = useCallback((model: string) => {
        handleCampaignModelChange(model);
        persistCampaignAiPreference(model, campaignFallbackPolicy);
    }, [campaignFallbackPolicy, handleCampaignModelChange, persistCampaignAiPreference]);

    const handleFallbackPolicyChange = useCallback((fallbackPolicy: FallbackPolicy, modelOverride?: string | null) => {
        setCampaignFallbackPolicy(fallbackPolicy);
        const model = modelOverride || selectedCampaignModel || defaultCampaignModel;
        persistCampaignAiPreference(model, fallbackPolicy);
        persistActiveCampaignAiConfig(selectedCampaignId, model, fallbackPolicy);
    }, [defaultCampaignModel, persistActiveCampaignAiConfig, persistCampaignAiPreference, selectedCampaignId, selectedCampaignModel]);

    const handleDefaultFallbackPolicyChange = useCallback((fallbackPolicy: FallbackPolicy) => {
        setCampaignFallbackPolicy(fallbackPolicy);
        persistCampaignAiPreference(selectedCampaignModel || defaultCampaignModel, fallbackPolicy);
    }, [defaultCampaignModel, persistCampaignAiPreference, selectedCampaignModel]);

    const loadCampaigns = useCallback((queryOverride?: string) => {
        const requestedQuery = (queryOverride ?? campaignSearchRef.current).trim();
        setCampaignsLoading(true);
        startTransition(async () => {
            try {
                const rows = await refreshCampaigns(queryOverride);
                if (requestedQuery !== campaignSearchRef.current.trim()) return;
                setSelectedCampaignId((current) => {
                    if (current && rows.some((campaign) => campaign.id === current)) return current;
                    return rows[0]?.id || null;
                });
            } catch (error) {
                console.error("Failed to load property campaigns", error);
                setError("Could not load campaigns.");
            } finally {
                if (requestedQuery === campaignSearchRef.current.trim()) {
                    setCampaignsLoading(false);
                }
            }
        });
    }, [refreshCampaigns]);

    useEffect(() => {
        if (open || campaignPrefetchStartedRef.current) return;
        campaignPrefetchStartedRef.current = true;
        const timeout = window.setTimeout(() => {
            loadCampaigns("");
        }, 750);
        return () => window.clearTimeout(timeout);
    }, [loadCampaigns, open]);

    const applyCampaignDetail = useCallback((res: {
        campaign: unknown;
        candidates: unknown[];
        queue: Queue;
    }) => {
        const campaign = res.campaign as Campaign;
        setDetail({
            campaign,
            candidates: res.candidates as Candidate[],
            queue: res.queue,
        });
        setCampaigns((current) => current.map((item) => (
            item.id === campaign.id ? { ...item, ...campaign } : item
        )));
        setFocusedCandidateIndex(0);
        setDrafts((current) => {
            const next = { ...current };
            for (const candidate of res.candidates as Candidate[]) {
                if (candidate.draftBody && (!next[candidate.id] || !next[candidate.id].trim())) {
                    next[candidate.id] = candidate.draftBody;
                }
            }
            return next;
        });
    }, []);

    const refreshDetail = useCallback(async (campaignId: string, nextQueue = queue) => {
        const requestId = detailRequestIdRef.current + 1;
        detailRequestIdRef.current = requestId;
        setDetailLoading(true);
        try {
            const res = await getPropertyMatchCampaignDetailAction(campaignId, nextQueue);
            if (detailRequestIdRef.current !== requestId) return null;
            if (!res.success) {
                setError(res.error || "Could not load campaign.");
                return null;
            }
            setError("");
            applyCampaignDetail({
                campaign: res.campaign,
                candidates: res.candidates as unknown[],
                queue: nextQueue,
            });
            return { campaign: res.campaign as Campaign, candidates: res.candidates as Candidate[] };
        } finally {
            if (detailRequestIdRef.current === requestId) {
                setDetailLoading(false);
            }
        }
    }, [applyCampaignDetail, queue]);

    useEffect(() => {
        if (!open || !initialCampaignId) return;
        setSelectedCampaignId(initialCampaignId);
        setQueue("all");
        setDetailMode("review");
        setMobileView("review");
        setFocusedCandidateIndex(0);
        void refreshDetail(initialCampaignId, "all");
    }, [initialCampaignId, open, refreshDetail]);

    useEffect(() => {
        if (!open || !initialCandidateId || !detail || detail.campaign.id !== initialCampaignId) return;
        const candidateIndex = detail.candidates.findIndex((candidate) => candidate.id === initialCandidateId);
        if (candidateIndex >= 0) setFocusedCandidateIndex(candidateIndex);
    }, [detail, initialCampaignId, initialCandidateId, open]);

    const loadDetail = useCallback((campaignId: string, nextQueue = queue) => {
        startTransition(() => {
            void refreshDetail(campaignId, nextQueue);
        });
    }, [queue, refreshDetail]);

    const loadPropertyOptions = useCallback(async (query: string, limit = PROPERTY_SEARCH_LIMIT) => {
        const trimmed = query.trim();
        if (trimmed.length === 1) {
            propertySearchRequestIdRef.current += 1;
            setProperties([]);
            setSelectedPropertyId(null);
            setPropertySearchLoading(false);
            return;
        }
        const requestId = propertySearchRequestIdRef.current + 1;
        propertySearchRequestIdRef.current = requestId;
        setPropertySearchLoading(true);
        const rows = await searchPropertyMatchCampaignPropertiesAction(trimmed, limit);
        if (propertySearchRequestIdRef.current !== requestId) return;
        setProperties(rows as PropertyResult[]);
        setSelectedPropertyId((current) => {
            if (current && rows.some((property) => property.id === current)) return current;
            return null;
        });
        setPropertySearchLoading(false);
    }, []);

    const clearPropertyPicker = useCallback(() => {
        propertySearchRequestIdRef.current += 1;
        setPropertyQuery("");
        setProperties([]);
        setPropertySearchLoading(false);
        setSelectedPropertyId(null);
    }, []);

    useEffect(() => {
        if (!open) return;
        setMobileView("campaigns");
        clearPropertyPicker();
        if (!lastCampaignLoadAtRef.current || Date.now() - lastCampaignLoadAtRef.current > 30_000) {
            loadCampaigns("");
        }
    }, [clearPropertyPicker, loadCampaigns, open]);

    useEffect(() => {
        if (!open) return;
        const trimmed = campaignSearch.trim();
        if (!trimmed) return;
        const timeout = window.setTimeout(() => {
            loadCampaigns(trimmed);
        }, 250);
        return () => window.clearTimeout(timeout);
    }, [campaignSearch, loadCampaigns, open]);

    useEffect(() => {
        if (!open || !selectedCampaignId) return;
        loadDetail(selectedCampaignId, queue);
    }, [loadDetail, open, queue, selectedCampaignId]);

    useEffect(() => {
        if (!open || !selectedCampaignId || processingCampaignId === selectedCampaignId) return;
        const campaign = campaigns.find((item) => item.id === selectedCampaignId);
        if (!campaignCanStop(campaign)) return;
        const startedAt = campaign?.processingStartedAt
            ? new Date(campaign.processingStartedAt).getTime()
            : Date.now();
        setProcessingCampaignId(selectedCampaignId);
        setProgressNow(Date.now());
        setBatchProgress({
            campaignId: selectedCampaignId,
            phase: campaign?.collectionStatus === "processing" ? "collecting" : "analyzing",
            collected: 0,
            analyzed: 0,
            failed: 0,
            lastCollected: 0,
            lastProcessed: 0,
            startedAt: Number.isFinite(startedAt) ? startedAt : Date.now(),
            lastUpdatedAt: Date.now(),
            pollCount: 0,
            observedProcessedCandidates: Number(campaign?.processedCandidates || 0),
            observedTotalCandidates: Number(campaign?.totalCandidates || 0),
            message: "Following background progress...",
        });
    }, [campaigns, open, processingCampaignId, selectedCampaignId]);

    useEffect(() => {
        if (!open || !processingCampaignId) return;
        let tickCount = 0;
        const tick = async () => {
            try {
                const response = await fetch(
                    `/api/admin/conversations/property-match-campaigns/${encodeURIComponent(processingCampaignId)}/processing`,
                    { cache: "no-store" },
                );
                const result = await response.json().catch(() => ({}));
                if (!response.ok || !result?.success || !result?.campaign) {
                    throw new Error(result?.error || "Could not refresh campaign progress.");
                }
                const campaign = result.campaign as Campaign;
                const counts = campaignQueueCounts(campaign);
                tickCount += 1;
                setCampaigns((current) => {
                    const exists = current.some((item) => item.id === campaign.id);
                    return exists
                        ? current.map((item) => item.id === campaign.id ? { ...item, ...campaign } : item)
                        : [campaign, ...current];
                });
                setProgressNow(Date.now());
                setBatchProgress((current) => {
                    if (!current || current.campaignId !== processingCampaignId) return current;
                    const processedCandidates = Number(campaign.processedCandidates || 0);
                    const totalCandidates = Number(campaign.totalCandidates || 0);
                    const stepProcessed = Math.max(0, processedCandidates - current.observedProcessedCandidates);
                    const stepCollected = Math.max(0, totalCandidates - current.observedTotalCandidates);
                    const stopped = campaignIsStopped(campaign);
                    const done = !stopped
                        && campaign.status !== "processing"
                        && campaign.collectionStatus !== "processing"
                        && counts.pendingAiCount === 0;
                    const phase: BatchProgress["phase"] = stopped
                        ? "stopped"
                        : done
                            ? "done"
                            : campaign.collectionStatus === "processing"
                                ? "collecting"
                                : "analyzing";
                    return {
                        ...current,
                        phase,
                        collected: current.collected + stepCollected,
                        analyzed: current.analyzed + stepProcessed,
                        lastCollected: stepCollected,
                        lastProcessed: stepProcessed,
                        observedProcessedCandidates: processedCandidates,
                        observedTotalCandidates: totalCandidates,
                        lastUpdatedAt: Date.now(),
                        pollCount: current.pollCount + 1,
                        message: stopped
                            ? "Processing stopped."
                            : done
                                ? "Analysis complete."
                                : "Running in the background. Results update as each contact finishes.",
                    };
                });
                const terminal = campaignIsStopped(campaign)
                    || (
                        campaign.status !== "processing"
                        && campaign.collectionStatus !== "processing"
                        && counts.pendingAiCount === 0
                    );
                if (terminal) {
                    setProcessingCampaignId((current) => current === processingCampaignId ? null : current);
                    await refreshDetail(processingCampaignId, queue);
                } else if (detailMode === "review" && tickCount % 2 === 0) {
                    await refreshDetail(processingCampaignId, queue);
                }
            } catch (error) {
                console.error("Failed to refresh campaign progress", error);
            }
        };
        const interval = window.setInterval(() => {
            void tick();
        }, LIVE_BATCH_POLL_MS);
        void tick();
        return () => window.clearInterval(interval);
    }, [detailMode, open, processingCampaignId, queue, refreshDetail]);

    useEffect(() => {
        if (!open || !processingCampaignId) return;
        const interval = window.setInterval(() => setProgressNow(Date.now()), 1000);
        return () => window.clearInterval(interval);
    }, [open, processingCampaignId]);

    useEffect(() => {
        if (!open || !createCampaignOpen || campaignCreationSource !== "database") return;
        const trimmed = propertyQuery.trim();
        if (trimmed.length === 1) {
            propertySearchRequestIdRef.current += 1;
            setPropertySearchLoading(false);
            setProperties([]);
            setSelectedPropertyId(null);
            return;
        }
        const timeout = window.setTimeout(() => {
            void loadPropertyOptions(trimmed, PROPERTY_SEARCH_LIMIT);
        }, PROPERTY_SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timeout);
    }, [campaignCreationSource, createCampaignOpen, loadPropertyOptions, open, propertyQuery]);

    const searchProperties = () => {
        void loadPropertyOptions(propertyQuery, PROPERTY_SEARCH_LIMIT);
    };

    const runCampaignBatchLive = useCallback(async (campaignId: string, _nextQueue = queue) => {
        const runId = processingRunRef.current + 1;
        processingRunRef.current = runId;
        const startedAt = Date.now();
        const initialCampaign = campaigns.find((item) => item.id === campaignId)
            ?? (detail?.campaign.id === campaignId ? detail.campaign : undefined);
        const initialPending = campaignQueueCounts(initialCampaign).pendingAiCount;
        setProcessingCampaignId(campaignId);
        setProgressNow(startedAt);
        setBatchProgress({
            campaignId,
            phase: initialPending > 0 ? "analyzing" : "collecting",
            collected: 0,
            analyzed: 0,
            failed: 0,
            lastCollected: 0,
            lastProcessed: 0,
            startedAt,
            lastUpdatedAt: startedAt,
            pollCount: 0,
            observedProcessedCandidates: Number(initialCampaign?.processedCandidates || 0),
            observedTotalCandidates: Number(initialCampaign?.totalCandidates || 0),
            message: "Starting background review...",
        });
        setError("");
        try {
            const campaign = initialCampaign;
            const response = await fetch(
                `/api/admin/conversations/property-match-campaigns/${encodeURIComponent(campaignId)}/processing`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        model: campaign?.scoringModel || selectedCampaignModel || defaultCampaignModel || null,
                        fallbackPolicy: campaign?.fallbackPolicy === "allow_paid"
                            ? "allow_paid"
                            : campaign?.fallbackPolicy === "same_provider"
                                ? "same_provider"
                                : campaignFallbackPolicy,
                    }),
                },
            );
            const result = await response.json().catch(() => ({}));
            if (processingRunRef.current !== runId) return;
            if (!response.ok || !result?.success) {
                throw new Error(result?.error || "Could not start background processing.");
            }
            if (result.campaign) {
                setCampaigns((current) => current.map((item) => (
                    item.id === campaignId ? { ...item, ...result.campaign } : item
                )));
            }
            setBatchProgress((current) => current?.campaignId === campaignId ? {
                ...current,
                phase: "analyzing",
                message: "Running in the background. You can close this window.",
            } : current);
        } catch (error) {
            const message = error instanceof Error ? error.message : "Could not start background processing.";
            setError(message);
            setProcessingCampaignId(null);
            setBatchProgress((current) => current?.campaignId === campaignId ? {
                ...current,
                phase: "failed",
                message,
            } : current);
        }
    }, [campaignFallbackPolicy, campaigns, defaultCampaignModel, detail, queue, selectedCampaignModel]);

    const createCampaignFromProperty = () => {
        if (!selectedPropertyId) return;
        setError("");
        startTransition(async () => {
            const res = await createPropertyMatchCampaignAction({
                propertyId: selectedPropertyId,
                priorityNote,
                scoringModel: selectedCampaignModel || defaultCampaignModel || null,
                fallbackPolicy: campaignFallbackPolicy,
            });
            if (!res.success) {
                setError(res.error || "Could not create campaign.");
                return;
            }
            setSelectedCampaignId(res.campaignId);
            setMobileView("campaign");
            setDetailMode("overview");
            setCreateCampaignOpen(false);
            setCampaignSearch("");
            campaignSearchRef.current = "";
            setPriorityNote("");
            clearPropertyPicker();
            await refreshCampaigns("");
            await runCampaignBatchLive(res.campaignId, "review");
        });
    };

    const createCampaignFromSource = () => {
        if (!propertyUrl.trim() && !propertyText.trim()) return;
        setError("");
        startTransition(async () => {
            const res = await createPropertyMatchCampaignFromSourceAction({
                propertyUrl,
                propertyText,
                priorityNote,
                scoringModel: selectedCampaignModel || defaultCampaignModel || null,
                fallbackPolicy: campaignFallbackPolicy,
            });
            if (!res.success) {
                setError(res.error || "Could not create campaign.");
                return;
            }
            setSelectedCampaignId(res.campaignId);
            setMobileView("campaign");
            setDetailMode("overview");
            setCreateCampaignOpen(false);
            setCampaignSearch("");
            campaignSearchRef.current = "";
            setPriorityNote("");
            setPropertyUrl("");
            setPropertyText("");
            await refreshCampaigns("");
            await runCampaignBatchLive(res.campaignId, "review");
        });
    };

    const processMore = () => {
        if (!selectedCampaignId) return;
        void runCampaignBatchLive(selectedCampaignId, queue);
    };

    const retryAiErrors = () => {
        if (!selectedCampaignId) return;
        const campaignId = selectedCampaignId;
        setError("");
        startTransition(async () => {
            const res = await retryPropertyMatchCampaignAiErrorsAction(campaignId);
            if (!res.success) {
                setError(res.error || "Could not retry AI errors.");
                return;
            }
            await refreshCampaigns();
            await refreshDetail(campaignId, queue);
            if (res.retried > 0) void runCampaignBatchLive(campaignId, queue);
        });
    };

    const stopProcessing = () => {
        if (!selectedCampaignId) return;
        setError("");
        const campaignId = selectedCampaignId;
        processingRunRef.current += 1;
        setCancelingCampaignId(campaignId);
        startTransition(async () => {
            try {
                const response = await fetch(
                    `/api/admin/conversations/property-match-campaigns/${encodeURIComponent(campaignId)}/processing`,
                    { method: "DELETE" },
                );
                const res = await response.json().catch(() => ({}));
                if (!response.ok || !res.success) setError(res.error || "Could not stop processing.");
                setBatchProgress((current) => current?.campaignId === campaignId ? {
                    ...current,
                    phase: "stopped",
                    message: "Processing stopped.",
                } : current);
                setProcessingCampaignId((current) => (current === campaignId ? null : current));
                await refreshCampaigns();
                await refreshDetail(campaignId, queue);
            } finally {
                setCancelingCampaignId(null);
            }
        });
    };

    const startEditCampaign = (campaign: Campaign) => {
        setSelectedCampaignId(campaign.id);
        setMobileView("campaigns");
        setEditingCampaignId(campaign.id);
        setEditTitle(campaignLabel(campaign));
        setEditPriorityNote(campaign.priorityNote || "");
        setError("");
    };

    const saveCampaignEdit = () => {
        if (!editingCampaignId) return;
        setError("");
        startTransition(async () => {
            const res = await updatePropertyMatchCampaignAction(editingCampaignId, {
                title: editTitle,
                priorityNote: editPriorityNote,
            });
            if (!res.success) {
                setError(res.error || "Could not update campaign.");
                return;
            }
            setEditingCampaignId(null);
            await refreshCampaigns();
            if (selectedCampaignId) loadDetail(selectedCampaignId, queue);
        });
    };

    const requestDeleteCampaign = (campaign: Campaign) => {
        setCampaignToDelete(campaign);
        setError("");
    };

    const confirmDeleteCampaign = () => {
        if (!campaignToDelete) return;
        const campaign = campaignToDelete;
        setError("");
        startTransition(async () => {
            const res = await deletePropertyMatchCampaignAction(campaign.id);
            if (!res.success) {
                setError(res.error || "Could not delete campaign.");
                return;
            }
            const rows = await refreshCampaigns();
            const nextSelected = selectedCampaignId === campaign.id ? (rows[0]?.id || null) : selectedCampaignId;
            setSelectedCampaignId(nextSelected);
            if (!nextSelected) setMobileView("campaigns");
            setEditingCampaignId(null);
            setCampaignToDelete(null);
            if (nextSelected) loadDetail(nextSelected, queue);
            else setDetail(null);
        });
    };

    const selectCampaign = (campaignId: string) => {
        setSelectedCampaignId(campaignId);
        setMobileView("campaign");
        setDetailMode("overview");
    };

    const setQueueAndReload = (nextQueue: Queue) => {
        if (nextQueue === queue && selectedCampaignId) {
            loadDetail(selectedCampaignId, nextQueue);
        }
        setQueue(nextQueue);
        setFocusedCandidateIndex(0);
    };

    const generateDraft = (candidate: Candidate) => {
        setBusyCandidateId(candidate.id);
        startTransition(async () => {
            const res = await generatePropertyMatchCandidateDraftAction(candidate.id);
            if (!res.success) setError(res.error || "Draft generation failed.");
            if (res.success) {
                setError("");
                setDrafts((current) => ({ ...current, [candidate.id]: res.draft }));
                setDetail((current) => current ? {
                    ...current,
                    candidates: current.candidates.map((item) => (
                        item.id === candidate.id ? { ...item, draftBody: res.draft } : item
                    )),
                } : current);
            }
            setBusyCandidateId(null);
            if (selectedCampaignId) loadDetail(selectedCampaignId, queue);
        });
    };

    const refreshCampaignCountsInBackground = (campaignId: string) => {
        void refreshCampaigns().then((rows) => {
            const updatedCampaign = rows.find((campaign) => campaign.id === campaignId);
            if (!updatedCampaign) return;
            setDetail((current) => (
                current?.campaign.id === campaignId
                    ? { ...current, campaign: updatedCampaign }
                    : current
            ));
        });
    };

    const reviewCandidateWithoutSending = (
        candidate: Candidate,
        reviewerStatus: "skipped" | "rejected",
        reason: string,
        errorMessage: string,
    ) => {
        const campaignId = selectedCampaignId;
        setBusyCandidateId(candidate.id);
        startTransition(async () => {
            const res = await reviewPropertyMatchCandidateAction(candidate.id, reviewerStatus, reason);
            if (!res.success) {
                setError(res.error || errorMessage);
                setBusyCandidateId(null);
                return;
            }
            setError("");
            setDetail((current) => current ? {
                ...current,
                candidates: reviewedCandidateShouldStayVisible(queue)
                    ? current.candidates.map((item) => (
                        item.id === candidate.id
                            ? {
                                ...item,
                                reviewerStatus,
                                reviewedAt: new Date().toISOString(),
                                rejectedReason: reason,
                                lastError: null,
                            }
                            : item
                    ))
                    : current.candidates.filter((item) => item.id !== candidate.id),
            } : current);
            setBusyCandidateId(null);
            if (campaignId) refreshCampaignCountsInBackground(campaignId);
        });
    };

    const skipCandidate = (candidate: Candidate) => {
        reviewCandidateWithoutSending(
            candidate,
            "skipped",
            "Skipped for now during campaign review",
            "Could not skip contact.",
        );
    };

    const rejectCandidate = (candidate: Candidate) => {
        reviewCandidateWithoutSending(
            candidate,
            "rejected",
            "Rejected as not a suitable match during campaign review",
            "Could not reject contact.",
        );
    };

    const saveDraft = (candidate: Candidate) => {
        const draftBody = drafts[candidate.id] || "";
        setBusyCandidateId(candidate.id);
        startTransition(async () => {
            const res = await savePropertyMatchCandidateDraftAction(candidate.id, draftBody);
            if (!res.success) setError(res.error || "Could not save draft.");
            if (res.success) {
                setError("");
                setDrafts((current) => ({ ...current, [candidate.id]: draftBody }));
                setDetail((current) => current ? {
                    ...current,
                    candidates: current.candidates.map((item) => (
                        item.id === candidate.id
                            ? {
                                ...item,
                                draftBody,
                                reviewerStatus: "approved",
                                reviewedAt: new Date().toISOString(),
                                lastError: null,
                            }
                            : item
                    )),
                } : current);
                void refreshCampaigns();
            }
            setBusyCandidateId(null);
        });
    };

    const sendCandidate = (candidate: Candidate) => {
        setBusyCandidateId(candidate.id);
        startTransition(async () => {
            const res = await sendPropertyMatchCandidateAction(
                candidate.id,
                drafts[candidate.id] || candidate.draftBody || "",
                candidate.preferredChannel as any,
            );
            if (!res.success) setError((res as any).error || "Message send failed.");
            setBusyCandidateId(null);
            if (selectedCampaignId) {
                await refreshCampaigns();
                loadDetail(selectedCampaignId, queue);
            }
        });
    };

    const openCandidateConversation = (candidate: Candidate) => {
        if (!candidate.conversationId) return;
        if (onOpenConversation) {
            onOpenConversation(candidate.conversationId);
            return;
        }
        window.location.href = `/admin/conversations?id=${encodeURIComponent(candidate.conversationId)}`;
    };

    const activeCampaignDetail = detail?.campaign.id === selectedCampaignId ? detail : null;
    const activeCampaign = campaigns.find((campaign) => campaign.id === selectedCampaignId)
        || activeCampaignDetail?.campaign
        || null;
    const activeDetail = activeCampaignDetail?.queue === queue ? activeCampaignDetail : null;
    const activeCountsAreExact = Boolean(activeCampaignDetail?.campaign.queueCounts);
    const activeCampaignIsProcessing = processingCampaignId === activeCampaign?.id || campaignCanStop(activeCampaign);
    const activeCampaignIsCanceling = cancelingCampaignId === activeCampaign?.id;
    const activeCampaignIsStopped = campaignIsStopped(activeCampaign);
    const activeCampaignIsBatchBusy = processingCampaignId === activeCampaign?.id;
    const activeBatchProgress = batchProgress?.campaignId === activeCampaign?.id ? batchProgress : null;
    const activeQueueCounts = campaignQueueCounts(activeCampaign);
    const activeCampaignModel = activeCampaign?.scoringModel || selectedCampaignModel || defaultCampaignModel;
    const defaultCampaignUsesSubscription = isIncludedSubscriptionModel(selectedCampaignModel || defaultCampaignModel);
    const activeCampaignUsesSubscription = isIncludedSubscriptionModel(activeCampaignModel);
    const missingDefaultModel = !modelValues.has(selectedCampaignModel || defaultCampaignModel);
    const missingActiveModel = !modelValues.has(activeCampaignModel);
    const activeFallbackPolicy: FallbackPolicy = activeCampaign?.fallbackPolicy === "allow_paid"
        ? "allow_paid"
        : activeCampaign?.fallbackPolicy === "same_provider"
            ? "same_provider"
            : campaignFallbackPolicy;
    const activeProgressPercent = progressPercent(activeCampaign);
    const activeProcessingStage = campaignProcessingStage(activeCampaign, activeBatchProgress);
    const activeElapsedTime = formatElapsedTime(activeBatchProgress?.startedAt, progressNow);
    const activeVisibleProcessingCount = Number(activeQueueCounts.processingAiCount || 0);
    const activeVisibleWaitingCount = activeQueueCounts.queuedAiCount == null
        ? Math.max(0, activeQueueCounts.pendingAiCount - activeVisibleProcessingCount)
        : Number(activeQueueCounts.queuedAiCount);
    const activeCandidates = activeDetail?.candidates || [];
    const normalizedFocusedCandidateIndex = activeCandidates.length
        ? Math.min(Math.max(focusedCandidateIndex, 0), activeCandidates.length - 1)
        : 0;
    const visibleCandidates = detailMode === "review" && activeCandidates.length > 0
        ? [activeCandidates[normalizedFocusedCandidateIndex]]
        : activeCandidates;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[min(92dvh,820px)] sm:w-[calc(100vw-2rem)] sm:max-w-6xl sm:rounded-lg">
                <DialogHeader className="border-b px-3 pb-2 pt-[calc(0.55rem+env(safe-area-inset-top))] sm:px-4 sm:pt-3">
                    <DialogTitle className="sr-only">Property campaigns</DialogTitle>
                    <div className={`grid gap-2 pr-8 ${activeCampaign ? "grid-cols-3" : "grid-cols-1"}`}>
                        <Button
                            type="button"
                            size="sm"
                            variant={mobileView === "campaigns" ? "default" : "outline"}
                            className="h-9 min-w-0 px-2 text-xs"
                            onClick={() => {
                                setMobileView("campaigns");
                                setDetailMode("overview");
                            }}
                        >
                            <List className="mr-1.5 h-3.5 w-3.5" />
                            Campaigns
                        </Button>
                        {activeCampaign ? (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={mobileView === "campaign" ? "default" : "outline"}
                                    className="h-9 min-w-0 px-2 text-xs"
                                    onClick={() => {
                                        setMobileView("campaign");
                                        setDetailMode("overview");
                                    }}
                                >
                                    <Megaphone className="mr-1.5 h-3.5 w-3.5" />
                                    Campaign
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={mobileView === "review" ? "default" : "outline"}
                                    className="h-9 min-w-0 px-2 text-xs"
                                    onClick={() => {
                                        setMobileView("review");
                                        setDetailMode("review");
                                        if (queue === "review" && selectedCampaignId) {
                                            loadDetail(selectedCampaignId, "review");
                                        } else {
                                            setQueue("review");
                                        }
                                        setFocusedCandidateIndex(0);
                                    }}
                                >
                                    <Users className="mr-1.5 h-3.5 w-3.5" />
                                    Review
                                </Button>
                            </>
                        ) : null}
                    </div>
                    <div className="hidden items-center gap-2 pr-8 md:flex">
                        <div className="flex min-w-0 items-center gap-2 text-base font-semibold">
                            <Megaphone className="h-4 w-4 shrink-0" />
                            <span className="truncate">Property campaigns</span>
                        </div>
                    </div>
                </DialogHeader>

                <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[360px_minmax(0,1fr)]">
                    <aside className={`${mobileView === "campaigns" ? "flex" : "hidden"} min-h-0 flex-col gap-2 overflow-hidden border-r bg-[color:color-mix(in_srgb,var(--form-soft)_70%,var(--form-surface))] p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:flex`}>
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <div className="text-sm font-semibold text-form-ink">Campaigns</div>
                                <div className="text-xs text-form-muted">{campaigns.length} shown</div>
                            </div>
                            <Button
                                type="button"
                                size="sm"
                                className="h-8 text-xs"
                                onClick={() => setCreateCampaignOpen((current) => !current)}
                            >
                                {createCampaignOpen ? <X className="mr-1.5 h-3.5 w-3.5" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
                                {createCampaignOpen ? "Close" : "New campaign"}
                            </Button>
                        </div>

                        <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-form-muted" />
                            <input
                                value={campaignSearch}
                                onChange={(event) => {
                                    const value = event.target.value;
                                    setCampaignSearch(value);
                                    if (!value.trim()) loadCampaigns("");
                                }}
                                className="h-9 w-full rounded-md border bg-form-surface pl-8 pr-12 text-xs"
                                placeholder="Find by campaign, property, ref or area"
                                aria-label="Search property campaigns"
                            />
                            {campaignSearch ? (
                                <>
                                    {campaignsLoading ? <Loader2 className="absolute right-8 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-form-muted" /> : null}
                                    <button
                                        type="button"
                                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-form-muted hover:bg-form-soft hover:text-form-body"
                                        onClick={() => {
                                            setCampaignSearch("");
                                            loadCampaigns("");
                                        }}
                                        aria-label="Clear campaign search"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </>
                            ) : campaignsLoading ? (
                                <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-form-muted" />
                            ) : null}
                        </div>

                        {createCampaignOpen ? (
                            <div className="max-h-[65%] shrink-0 overflow-y-auto rounded-[var(--form-radius-block)] bg-form-soft p-3">
                                <SegmentedControl
                                    label="Campaign source"
                                    value={campaignCreationSource}
                                    onChange={setCampaignCreationSource}
                                    options={[
                                        { value: "database", label: <><Database className="mr-1.5 h-3.5 w-3.5" />Database property</> },
                                        { value: "website", label: <><Link2 className="mr-1.5 h-3.5 w-3.5" />URL or text</> },
                                    ]}
                                />

                                {campaignCreationSource === "database" ? (
                                    <>
                                        <div className="mt-2 flex gap-1">
                                            <input
                                                value={propertyQuery}
                                                onChange={(event) => setPropertyQuery(event.target.value)}
                                                onKeyDown={(event) => {
                                                    if (event.key === "Enter") searchProperties();
                                                }}
                                                className="h-8 min-w-0 flex-1 rounded-md border px-2 text-xs"
                                                placeholder="Search property ref, title or area"
                                                autoFocus
                                            />
                                            <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={searchProperties}>
                                                {propertySearchLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                                            </Button>
                                        </div>
                                        <div className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                                            {properties.map((property) => (
                                                <button
                                                    key={property.id}
                                                    type="button"
                                                    onClick={() => setSelectedPropertyId(property.id)}
                                                    className={`w-full rounded-md border px-2 py-1.5 text-left text-xs ${selectedPropertyId === property.id ? "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg" : "bg-form-surface hover:bg-form-soft"}`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="truncate font-medium text-form-ink">{property.title}</div>
                                                        {property.reference ? <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-xs">{property.reference}</Badge> : null}
                                                    </div>
                                                    <div className="truncate text-xs text-form-muted">
                                                        {[property.type, property.bedrooms != null ? `${property.bedrooms} bed` : null, property.propertyLocation || property.city, formatMoney(property.price)].filter(Boolean).join(" · ")}
                                                    </div>
                                                </button>
                                            ))}
                                            {!propertySearchLoading && propertyQuery.trim().length === 1 ? (
                                                <div className="rounded-md border border-dashed px-2 py-2 text-xs text-form-muted">Type one more character.</div>
                                            ) : null}
                                            {!propertySearchLoading && propertyQuery.trim().length !== 1 && properties.length === 0 ? (
                                                <div className="rounded-md border border-dashed px-2 py-2 text-xs text-form-muted">
                                                    {propertyQuery.trim() ? "No matching database properties." : "No recent database properties found."}
                                                </div>
                                            ) : null}
                                        </div>
                                    </>
                                ) : (
                                    <div className="mt-2 space-y-2">
                                        <input
                                            value={propertyUrl}
                                            onChange={(event) => setPropertyUrl(event.target.value)}
                                            className="h-8 w-full rounded-md border px-2 text-xs"
                                            placeholder="Official or old CRM property URL"
                                        />
                                        <Textarea
                                            value={propertyText}
                                            onChange={(event) => setPropertyText(event.target.value)}
                                            rows={3}
                                            className="min-h-20 text-xs"
                                            placeholder="Paste property details if the page cannot be read"
                                        />
                                    </div>
                                )}

                                <Textarea
                                    value={priorityNote}
                                    onChange={(event) => setPriorityNote(event.target.value)}
                                    rows={2}
                                    className="mt-2 min-h-14 text-xs"
                                    placeholder="Optional matching note"
                                />

                                <details className="mt-2 rounded-md border bg-form-soft">
                                    <summary className="cursor-pointer px-2 py-2 text-xs font-medium text-form-body">
                                        <span className="flex items-center justify-between gap-2">
                                            <span>AI choice</span>
                                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${defaultCampaignUsesSubscription ? "bg-form-added-bg text-form-added-text" : "bg-form-notice-bg text-form-notice"}`}>
                                                {loadingPreference || modelCatalogLoading ? "Loading" : missingDefaultModel ? "Choose a model" : defaultCampaignUsesSubscription ? "Included" : "Pay per use"}
                                            </span>
                                        </span>
                                    </summary>
                                    <div className="grid gap-2 border-t p-2">
                                        <label className="text-xs font-medium text-form-body">How should this campaign use AI?</label>
                                        <AiModelSelect
                                            value={missingDefaultModel ? "" : selectedCampaignModel || defaultCampaignModel}
                                            models={campaignModelOptions}
                                            onValueChange={handleDefaultCampaignModelChange}
                                            disabled={modelCatalogLoading || loadingPreference}
                                            triggerClassName="h-8 min-w-0 w-full text-xs"
                                            itemClassName="text-xs"
                                            placeholder={modelCatalogLoading ? "Loading models..." : missingDefaultModel ? "Choose a replacement model" : "AI model"}
                                        />
                                        <div className={`rounded-md border px-2 py-2 text-xs leading-snug ${defaultCampaignUsesSubscription ? "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text" : "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice"}`}>
                                            {missingDefaultModel
                                                ? "Your saved model is unavailable. Select another model."
                                                : defaultCampaignUsesSubscription
                                                    ? "This campaign uses the Location’s ChatGPT subscription."
                                                    : "Pay per use. The AI service charges according to how much is used."}
                                        </div>
                                        {defaultCampaignUsesSubscription ? (
                                            <>
                                                <label className="mt-1 text-xs font-medium text-form-body">If the included AI is unavailable</label>
                                                <select
                                                    value={campaignFallbackPolicy}
                                                    disabled={missingDefaultModel || modelCatalogLoading || loadingPreference}
                                                    onChange={(event) => handleDefaultFallbackPolicyChange(event.target.value as FallbackPolicy)}
                                                    className="h-8 w-full rounded-md border bg-form-surface px-2 text-xs"
                                                    aria-label="New campaign backup choice"
                                                >
                                                    <option value="same_provider">Subscription only</option>
                                                    <option value="allow_paid">Continue with pay-per-use backup</option>
                                                </select>
                                                <div className="text-xs leading-snug text-form-muted">
                                                    {campaignFallbackPolicy === "allow_paid"
                                                        ? "The campaign can use a paid backup in your AI settings if the subscription cannot start."
                                                        : "If the subscription cannot start, the review stops. You can retry it later."}
                                                </div>
                                            </>
                                        ) : (
                                            <div className="text-xs leading-snug text-form-muted">
                                                If a review fails, you can retry it later.
                                            </div>
                                        )}
                                    </div>
                                </details>

                                <Button
                                    type="button"
                                    size="sm"
                                    className="mt-2 h-9 w-full text-xs"
                                    disabled={
                                        modelCatalogLoading || loadingPreference || missingDefaultModel || isPending ||
                                        (campaignCreationSource === "database" ? !selectedProperty : !propertyUrl.trim() && !propertyText.trim())
                                    }
                                    onClick={campaignCreationSource === "database" ? createCampaignFromProperty : createCampaignFromSource}
                                >
                                    {isPending ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Megaphone className="mr-1.5 h-3 w-3" />}
                                    Create and find matching contacts
                                </Button>
                            </div>
                        ) : null}

                        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                            <div className="space-y-1">
                                {campaignsLoading && campaigns.length === 0 ? (
                                    Array.from({ length: 4 }).map((_, index) => (
                                        <div key={index} className="h-16 animate-pulse rounded-md border bg-form-surface" />
                                    ))
                                ) : null}
                                {!campaignsLoading && campaigns.length === 0 ? (
                                    <div className="rounded-md border border-dashed bg-form-surface px-3 py-8 text-center text-xs text-form-muted">
                                        {campaignSearch.trim() ? "No campaigns match this search." : "No property campaigns yet."}
                                    </div>
                                ) : null}
                                {campaigns.map((campaign) => {
                                    const counts = campaignQueueCounts(campaign);
                                    return (
                                        <div
                                            key={campaign.id}
                                            className={`rounded-md border text-xs ${selectedCampaignId === campaign.id ? "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft" : "bg-form-surface hover:bg-form-soft"}`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => selectCampaign(campaign.id)}
                                                className="w-full px-2 py-2 text-left"
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="truncate font-medium text-form-ink">{campaignLabel(campaign)}</div>
                                                    {campaign.property?.reference ? (
                                                        <span className="shrink-0 font-mono text-xs text-form-muted">{campaign.property.reference}</span>
                                                    ) : null}
                                                </div>
                                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-form-muted">
                                                    <Badge variant="outline" className="h-5 px-1.5 text-xs">{plainStatus(campaign.status)}</Badge>
                                                    <span>{campaign.processedCandidates}/{campaign.totalCandidates} checked</span>
                                                    <span>
                                                        {campaign.queueCounts
                                                            ? `${counts.reviewCount} ready`
                                                            : `${Number(campaign.yesCount || 0) + Number(campaign.maybeCount || 0)} potential`}
                                                    </span>
                                                    <span>{counts.sentCount} sent</span>
                                                </div>
                                            </button>
                                            <div className="flex justify-end gap-1 border-t border-form-line px-1 py-1">
                                                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => startEditCampaign(campaign)} title="Edit campaign">
                                                    <Pencil className="h-3.5 w-3.5" />
                                                </Button>
                                                <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-form-danger hover:text-form-danger" onClick={() => requestDeleteCampaign(campaign)} title="Delete campaign">
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </aside>

                    <main className={`${mobileView !== "campaigns" ? "block" : "hidden"} min-h-0 overflow-hidden md:block`}>
                        {!activeCampaign ? (
                            <div className="flex h-full items-center justify-center text-sm text-form-muted">Create or select a campaign.</div>
                        ) : (
                            <div className="flex h-full min-h-0 flex-col">
                                <div className="border-b px-3 py-2 sm:px-4 sm:py-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="truncate text-sm font-semibold text-form-ink">{campaignLabel(activeCampaign)}</div>
                                            {detailMode === "overview" ? (
                                                <div className="mt-1 text-xs text-form-muted">
                                                    {activeCampaign.processedCandidates}/{activeCampaign.totalCandidates} contacts checked
                                                    {activeCountsAreExact && activeQueueCounts.reviewCount
                                                        ? ` · ${activeQueueCounts.reviewCount} prospects ready`
                                                        : !activeCountsAreExact
                                                            ? " · checking exact results"
                                                            : ""}
                                                    {activeQueueCounts.pendingAiCount ? ` · ${activeQueueCounts.pendingAiCount} still checking` : ""}
                                                </div>
                                            ) : (
                                                <div className="mt-1 text-xs text-form-muted">
                                                    {!activeDetail || detailLoading
                                                        ? "Loading contacts ready for review..."
                                                        : `Contact ${activeCandidates.length ? normalizedFocusedCandidateIndex + 1 : 0} of ${activeCandidates.length} ready for review`}
                                                </div>
                                            )}
                                        </div>
                                        {detailMode === "overview" ? (
                                        <div className="grid w-full grid-cols-1 gap-2 sm:w-auto sm:grid-cols-none sm:flex">
                                            <AiModelSelect
                                                value={missingActiveModel ? "" : activeCampaignModel}
                                                models={campaignModelOptions}
                                                onValueChange={(model) => handlePersistentCampaignModelChange(model, activeFallbackPolicy)}
                                                disabled={activeCampaignIsBatchBusy || activeCampaignIsCanceling || modelCatalogLoading || loadingPreference}
                                                triggerClassName="h-8 min-w-0 text-xs sm:w-64"
                                                itemClassName="text-xs"
                                                placeholder={modelCatalogLoading ? "Loading models..." : missingActiveModel ? "Choose a replacement model" : "AI model"}
                                            />
                                            {missingActiveModel && !modelCatalogLoading && (
                                                <span className="text-xs text-form-notice">Saved model unavailable. Select another model.</span>
                                            )}
                                            {activeCampaignUsesSubscription ? (
                                                <select
                                                    value={activeFallbackPolicy}
                                                    onChange={(event) => handleFallbackPolicyChange(event.target.value as FallbackPolicy, activeCampaignModel)}
                                                    disabled={activeCampaignIsBatchBusy || activeCampaignIsCanceling || missingActiveModel || modelCatalogLoading || loadingPreference}
                                                    className="h-8 min-w-0 rounded-md border bg-form-surface px-2 text-xs sm:w-56"
                                                    aria-label="Campaign backup choice"
                                                    title="Choose whether to stay within your subscription or continue with pay-per-use AI if needed"
                                                >
                                                    <option value="same_provider">Subscription only</option>
                                                    <option value="allow_paid">Pay-per-use backup allowed</option>
                                                </select>
                                            ) : null}
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-8 text-xs"
                                                onClick={processMore}
                                                disabled={activeCampaignIsBatchBusy || activeCampaignIsCanceling || modelCatalogLoading || loadingPreference || missingActiveModel}
                                            >
                                                {activeCampaignIsBatchBusy ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : null}
                                                {activeCampaignIsBatchBusy ? "Processing..." : activeCampaignIsStopped ? "Resume processing" : "Start processing"}
                                            </Button>
                                            {activeCampaignIsProcessing ? (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-8 text-xs text-form-danger hover:text-form-danger"
                                                    onClick={stopProcessing}
                                                    disabled={activeCampaignIsCanceling}
                                                >
                                                    {activeCampaignIsCanceling ? (
                                                        <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                                                    ) : (
                                                        <StopCircle className="mr-1.5 h-3 w-3" />
                                                    )}
                                                    {activeCampaignIsCanceling ? "Stopping..." : "Stop"}
                                                </Button>
                                            ) : null}
                                            {activeQueueCounts.aiErrorCount > 0 ? (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-8 text-xs text-form-notice hover:text-form-notice"
                                                    onClick={retryAiErrors}
                                                    disabled={activeCampaignIsBatchBusy || activeCampaignIsCanceling || loadingPreference || missingActiveModel || isPending}
                                                >
                                                    Retry {activeQueueCounts.aiErrorCount} AI error{activeQueueCounts.aiErrorCount === 1 ? "" : "s"}
                                                </Button>
                                            ) : null}
                                        </div>
                                        ) : null}
                                    </div>
                                    {detailMode === "review" ? (
                                        <div className="-mx-3 mt-2 overflow-x-auto px-3 sm:-mx-4 sm:px-4">
                                            <div className="flex min-w-max gap-1">
                                                {QUEUE_OPTIONS.map((item) => (
                                                    <Button
                                                        key={item.value}
                                                        type="button"
                                                        size="sm"
                                                        variant={queue === item.value ? "default" : "outline"}
                                                        className="h-7 shrink-0 px-2 text-xs"
                                                        onClick={() => setQueueAndReload(item.value)}
                                                    >
                                                        {item.label} {activeCountsAreExact ? campaignQueueCounts(activeCampaign)[item.countKey] : "…"}
                                                    </Button>
                                                ))}
                                            </div>
                                        </div>
                                    ) : null}
                                    {detailMode === "overview" && activeBatchProgress ? (
                                        <div className="mt-3 rounded-md border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft px-3 py-2">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-form-accent">
                                                    {activeBatchProgress.phase === "analyzing" || activeBatchProgress.phase === "collecting" ? (
                                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    ) : null}
                                                    <span className="truncate">{activeProcessingStage}</span>
                                                </div>
                                                <div className="shrink-0 text-xs text-form-accent tabular-nums">
                                                    {activeElapsedTime} · {activeProgressPercent}% overall
                                                </div>
                                            </div>
                                            <div className="mt-1 text-xs leading-snug text-form-accent">
                                                Checking recent contacts first. Good prospects go to Review; unclear contacts go to Missing info; poor fits go to Not suitable.
                                            </div>
                                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-form-surface">
                                                <div
                                                    className="h-full rounded-full bg-form-accent transition-all"
                                                    style={{ width: `${activeProgressPercent}%` }}
                                                />
                                            </div>
                                            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-form-accent sm:grid-cols-4">
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-surface)_70%,transparent)] px-2 py-1">
                                                    <div className="text-xs text-form-accent">Found prospects</div>
                                                    <div className="font-medium tabular-nums">{activeQueueCounts.reviewCount} to review</div>
                                                </div>
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-surface)_70%,transparent)] px-2 py-1">
                                                    <div className="text-xs text-form-accent">Completed live</div>
                                                    <div className="font-medium tabular-nums">+{activeBatchProgress.analyzed} reviewed</div>
                                                </div>
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-surface)_70%,transparent)] px-2 py-1">
                                                    <div className="text-xs text-form-accent">Live activity</div>
                                                    <div className="font-medium tabular-nums">{activeVisibleWaitingCount} waiting · {activeVisibleProcessingCount} reviewing</div>
                                                </div>
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-surface)_70%,transparent)] px-2 py-1">
                                                    <div className="text-xs text-form-accent">Missing info</div>
                                                    <div className="font-medium tabular-nums">{activeQueueCounts.needsProfileVerificationCount} contacts</div>
                                                </div>
                                            </div>
                                            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-form-accent">
                                                <span>{activeBatchProgress.message}</span>
                                                <span>
                                                    {activeBatchProgress.pollCount > 0
                                                        ? "Live · updated just now"
                                                        : "Connecting to live progress"}
                                                </span>
                                                {activeBatchProgress.failed ? <span>{activeBatchProgress.failed} failed</span> : null}
                                            </div>
                                        </div>
                                    ) : null}
                                    {editingCampaignId === activeCampaign.id ? (
                                        <div className="mt-3 rounded-md border bg-form-soft p-3">
                                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                                                <input
                                                    value={editTitle}
                                                    onChange={(event) => setEditTitle(event.target.value)}
                                                    className="h-8 min-w-0 rounded-md border bg-form-surface px-2 text-xs"
                                                    placeholder="Campaign title"
                                                />
                                                <input
                                                    value={editPriorityNote}
                                                    onChange={(event) => setEditPriorityNote(event.target.value)}
                                                    className="h-8 min-w-0 rounded-md border bg-form-surface px-2 text-xs"
                                                    placeholder="Priority note"
                                                />
                                            </div>
                                            <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                                                <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => setEditingCampaignId(null)}>
                                                    Cancel
                                                </Button>
                                                <Button type="button" size="sm" className="h-8 text-xs" onClick={saveCampaignEdit} disabled={!editTitle.trim() || isPending}>
                                                    {isPending ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Check className="mr-1.5 h-3 w-3" />}
                                                    Save
                                                </Button>
                                            </div>
                                        </div>
                                    ) : null}
                                    {detailMode === "review" && activeCandidates.length > 0 ? (
                                        <div className="mt-2 flex items-center justify-between gap-2 rounded-md border bg-form-soft px-2 py-1.5">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-8 text-xs"
                                                onClick={() => setFocusedCandidateIndex((current) => Math.max(0, current - 1))}
                                                disabled={normalizedFocusedCandidateIndex <= 0}
                                            >
                                                Previous
                                            </Button>
                                            <span className="text-xs text-form-body">
                                                {normalizedFocusedCandidateIndex + 1} / {activeCandidates.length}
                                            </span>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-8 text-xs"
                                                onClick={() => setFocusedCandidateIndex((current) => Math.min(activeCandidates.length - 1, current + 1))}
                                                disabled={normalizedFocusedCandidateIndex >= activeCandidates.length - 1}
                                            >
                                                Next
                                            </Button>
                                        </div>
                                    ) : null}
                                    {error ? <div className="mt-2 rounded-md border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg px-2 py-1.5 text-xs text-form-danger">{error}</div> : null}
                                </div>

                                <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                                    {detailMode === "review" && !activeDetail ? (
                                        <div className="rounded-md border border-dashed p-8 text-center text-sm text-form-muted">
                                            <Loader2 className="mx-auto mb-2 h-4 w-4 animate-spin" />
                                            Loading campaign contacts...
                                        </div>
                                    ) : null}
                                    {detailMode === "overview" ? (
                                        <div className="space-y-3">
                                            <div className="rounded-md border bg-form-surface p-2">
                                                <div className="grid grid-cols-4 gap-1.5">
                                                    {QUEUE_OPTIONS.filter((item) => item.value !== "all").map((item) => (
                                                        <div key={item.value} className="rounded-md border bg-form-soft px-1.5 py-1.5">
                                                            <div className="truncate text-xs text-form-muted">{item.label}</div>
                                                            <div className="mt-0.5 text-base font-semibold leading-none text-form-ink">
                                                                {activeCountsAreExact ? campaignQueueCounts(activeCampaign)[item.countKey] : "…"}
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                    <>
                                    {activeDetail && !detailLoading && visibleCandidates.length === 0 ? (
                                        <div className="rounded-md border border-dashed p-8 text-center text-sm text-form-muted">{queueEmptyLabel(queue)}</div>
                                    ) : null}
                                    <div className="space-y-2">
                                        {visibleCandidates.map((candidate) => {
                                            const draft = drafts[candidate.id] ?? candidate.draftBody ?? "";
                                            const savedDraft = candidate.draftBody || "";
                                            const dimensions = candidateStructuredDimensions(candidate);
                                            const needsProfileVerification = candidateNeedsProfileVerification(candidate);
                                            const aiRun = candidate.evidence?.aiRun || null;
                                            const canSend = candidate.reviewerStatus === "approved"
                                                && !!savedDraft.trim()
                                                && draft.trim() === savedDraft.trim();
                                            const isBusy = busyCandidateId === candidate.id;
                                            const canReview = candidate.reviewerStatus === "pending"
                                                && (candidate.aiVerdict === "yes" || candidate.aiVerdict === "maybe")
                                                && (candidate.aiReviewStatus === "done" || !candidate.aiReviewStatus);
                                            const showDraftControls = canReview || candidate.reviewerStatus === "approved";
                                            const decisionDate = candidate.sentAt || candidate.reviewedAt;
                                            return (
                                                <div key={candidate.id} className="rounded-md border bg-form-surface p-3">
                                                    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-start sm:justify-between">
                                                        <div className="min-w-0">
                                                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                                <div className="truncate text-sm font-medium text-form-ink">{candidate.contact?.name || "Unnamed contact"}</div>
                                                                <Badge variant="outline" className="h-5 text-xs">
                                                                    {plainStatus(candidate.reviewerStatus)}
                                                                </Badge>
                                                                <Badge variant={candidate.aiVerdict === "yes" ? "default" : candidate.aiVerdict === "maybe" ? "secondary" : "outline"} className="h-5 text-xs">
                                                                    {candidate.aiVerdict} {confidenceLabel(candidate.confidence)}
                                                                </Badge>
                                                                {candidate.aiReviewStatus ? <Badge variant="outline" className="h-5 text-xs">AI review: {plainStatus(candidate.aiReviewStatus).toLowerCase()}</Badge> : null}
                                                                {needsProfileVerification ? (
                                                                    <Badge variant="outline" className="h-5 border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-xs text-form-notice">
                                                                        Needs info
                                                                    </Badge>
                                                                ) : null}
                                                                {candidate.contact?.profileVerificationStatus ? (
                                                                    <Badge variant="outline" className="h-5 text-xs">
                                                                        {plainStatus(candidate.contact.profileVerificationStatus)}
                                                                    </Badge>
                                                                ) : null}
                                                                {candidate.preferredChannel ? <Badge variant="outline" className="h-5 text-xs">{plainStatus(candidate.preferredChannel)}</Badge> : null}
                                                            </div>
                                                            <div className="mt-1 text-xs text-form-muted">
                                                                {candidateRequirementLine(candidate)}
                                                            </div>
                                                            {decisionDate ? (
                                                                <div className="mt-1 text-xs text-form-muted">
                                                                    {candidate.sentAt ? "Sent" : "Reviewed"} {formatDecisionDate(decisionDate)}
                                                                </div>
                                                            ) : null}
                                                            {aiRun?.modelUsed ? (
                                                                <div className="mt-1 text-xs text-form-muted">
                                                                    AI model: {aiRun.modelUsed}
                                                                    {aiRun.modelRequested && aiRun.modelRequested !== aiRun.modelUsed ? ` (requested ${aiRun.modelRequested})` : ""}
                                                                    {aiRun.provider ? ` · ${aiRun.provider}` : ""}
                                                                </div>
                                                            ) : null}
                                                            <div className="mt-1 grid gap-1 text-xs text-form-muted sm:grid-cols-3">
                                                                {candidate.contact?.createdAt ? <span>Created {formatDecisionDate(candidate.contact.createdAt)}</span> : null}
                                                                {candidate.conversation?.lastMessageAt ? <span>Last message {formatDecisionDate(candidate.conversation.lastMessageAt)}</span> : null}
                                                                {candidate.contact?.updatedAt ? <span>Updated {formatDecisionDate(candidate.contact.updatedAt)}</span> : null}
                                                            </div>
                                                        </div>
                                                        <div className="grid grid-cols-3 items-center gap-1 sm:flex">
                                                            {candidate.conversationId ? (
                                                                <Button type="button" size="sm" variant="outline" className="h-8 px-2 text-xs sm:h-7" onClick={() => openCandidateConversation(candidate)}>
                                                                    Open
                                                                </Button>
                                                            ) : null}
                                                            {canReview ? (
                                                                <>
                                                                    <Button
                                                                        type="button"
                                                                        size="sm"
                                                                        variant="outline"
                                                                        className="h-8 px-2 text-xs sm:h-7"
                                                                        onClick={() => skipCandidate(candidate)}
                                                                        disabled={isBusy}
                                                                        title="Skip keeps this out of sending for now without marking the match as wrong."
                                                                    >
                                                                        <X className="mr-1.5 h-3.5 w-3.5" />
                                                                        Skip
                                                                    </Button>
                                                                    <Button
                                                                        type="button"
                                                                        size="sm"
                                                                        variant="outline"
                                                                        className="h-8 px-2 text-xs text-form-danger hover:text-form-danger sm:h-7"
                                                                        onClick={() => rejectCandidate(candidate)}
                                                                        disabled={isBusy}
                                                                        title="Reject marks this candidate as not a suitable match."
                                                                    >
                                                                        Reject
                                                                    </Button>
                                                                </>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                    {needsProfileVerification ? (
                                                        <div className="mt-2 rounded-md border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg px-2 py-1.5 text-xs text-form-notice">
                                                            This is an older blocked candidate. Refresh contact requirements or rerun processing to score the property fit with profile uncertainty shown as a warning.
                                                        </div>
                                                    ) : null}

                                                    <div className="mt-2 rounded-md bg-form-soft px-2 py-2 text-xs text-form-body">
                                                        <div className="font-medium">{candidate.matchSummary || "Match review"}</div>
                                                        {dimensions.length > 0 ? (
                                                            <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                                                                {dimensions.map((dimension) => (
                                                                    <div
                                                                        key={`${candidate.id}-${dimension.key || dimension.label}`}
                                                                        className={`min-w-0 rounded-md border px-2 py-1.5 ${dimensionStatusClass(dimension.status)}`}
                                                                        title={dimension.reason || undefined}
                                                                    >
                                                                        <div className="flex items-center justify-between gap-2">
                                                                            <span className="truncate font-medium">{dimension.label}</span>
                                                                            <span className="shrink-0 text-xs">{dimension.status || "unknown"}</span>
                                                                        </div>
                                                                        <div className="mt-0.5 truncate text-xs opacity-85">
                                                                            {formatDimensionValue(dimension.propertyValue)} vs {formatDimensionValue(dimension.requirementValue)}
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        ) : null}
                                                        {candidate.evidence?.decisionContext ? (
                                                            <div className="mt-2 grid gap-2 lg:grid-cols-2">
                                                                <details className="group rounded border bg-form-surface">
                                                                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2 py-2 text-xs font-medium text-form-body">
                                                                        <span>Contact requirements & history</span>
                                                                        <span className="flex shrink-0 items-center gap-1 normal-case font-normal text-form-muted">
                                                                            View
                                                                            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                                                                        </span>
                                                                    </summary>
                                                                    <div className="border-t px-2 py-2 whitespace-pre-wrap text-xs leading-relaxed text-form-body">
                                                                        {candidate.evidence.decisionContext.contactSummary}
                                                                    </div>
                                                                </details>
                                                                <details className="group rounded border bg-form-surface">
                                                                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2 py-2 text-xs font-medium text-form-body">
                                                                        <span>Property summary</span>
                                                                        <span className="flex shrink-0 items-center gap-1 normal-case font-normal text-form-muted">
                                                                            View
                                                                            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                                                                        </span>
                                                                    </summary>
                                                                    <div className="border-t px-2 py-2 whitespace-pre-wrap text-xs leading-relaxed text-form-body">
                                                                        {candidate.evidence.decisionContext.propertySummary}
                                                                    </div>
                                                                </details>
                                                            </div>
                                                        ) : null}
                                                        {candidate.reasoning ? <div className="mt-1 line-clamp-3 text-form-body sm:line-clamp-none">{candidate.reasoning}</div> : null}
                                                        {candidate.rejectedReason ? <div className="mt-1 text-form-body">Decision note: {candidate.rejectedReason}</div> : null}
                                                        {candidate.lastError ? <div className="mt-1 text-form-danger">{candidate.lastError}</div> : null}
                                                    </div>

                                                    {showDraftControls ? (
                                                        <div className="mt-2 space-y-2">
                                                            <Textarea
                                                                value={draft}
                                                                onChange={(event) => setDrafts((current) => ({ ...current, [candidate.id]: event.target.value }))}
                                                                rows={3}
                                                                className="min-h-20 text-sm"
                                                                placeholder="Generate or write the message draft"
                                                            />
                                                            <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:justify-end">
                                                                <Button type="button" size="sm" variant="outline" className="h-9 text-xs sm:h-8" onClick={() => generateDraft(candidate)} disabled={isBusy || isPending}>
                                                                    {isBusy ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : null}
                                                                    Generate
                                                                </Button>
                                                                <Button type="button" size="sm" variant="outline" className="h-9 text-xs sm:h-8" onClick={() => saveDraft(candidate)} disabled={!draft.trim() || isBusy}>
                                                                    <Check className="mr-1.5 h-3 w-3" />
                                                                    Approve
                                                                </Button>
                                                                <Button type="button" size="sm" className="h-9 text-xs sm:h-8" onClick={() => sendCandidate(candidate)} disabled={!canSend || isBusy}>
                                                                    <Send className="mr-1.5 h-3 w-3" />
                                                                    Send
                                                                </Button>
                                                            </div>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                    </>
                                    )}
                                </div>
                            </div>
                        )}
                    </main>
                </div>
            </DialogContent>
            <AlertDialog open={!!campaignToDelete} onOpenChange={(nextOpen) => {
                if (!nextOpen && !isPending) setCampaignToDelete(null);
            }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete campaign?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This will delete "{campaignLabel(campaignToDelete)}" and remove its candidate review rows. Sent messages and contact records will not be deleted.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(event) => {
                                event.preventDefault();
                                confirmDeleteCampaign();
                            }}
                            disabled={isPending}
                            className="bg-form-danger hover:bg-form-danger focus:ring-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)]"
                        >
                            {isPending ? "Deleting..." : "Delete campaign"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Dialog>
    );
}
