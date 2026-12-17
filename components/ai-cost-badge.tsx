"use client";

import { useEffect, useState, useCallback } from "react";
import { Sparkles, RefreshCw, TrendingUp, Calendar, Clock, MessageSquare, Mic } from "lucide-react";
import { getLocationAiUsageSummary, type LocationAiUsageSummary } from "@/app/(main)/admin/_actions/ai-usage";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { formButtonClass } from "@/components/form/button";

interface TimePeriodUsage {
    totalTokens: number;
    totalCost: number;
}

interface ConversationUsage {
    id: string;
    conversationId: string;
    contactName: string;
    contactEmail: string | null;
    totalTokens: number;
    totalCost: number;
    transcriptTokens: number;
    transcriptCost: number;
    lastMessageAt: string;
}

interface AIUsage {
    today: TimePeriodUsage;
    thisMonth: TimePeriodUsage;
    allTime: TimePeriodUsage & { conversationCount: number };
    transcription: {
        today: TimePeriodUsage;
        thisMonth: TimePeriodUsage;
        allTime: TimePeriodUsage & { transcriptCount: number };
    };
    sourceBreakdown?: {
        manual: TimePeriodUsage;
        semi_auto: TimePeriodUsage;
        automation: TimePeriodUsage;
    };
    skillBreakdown?: Array<{
        source: "manual" | "semi_auto" | "automation";
        skillId: string;
        totalTokens: number;
        totalCost: number;
    }>;
    topConversations: ConversationUsage[];
}

export function AICostBadge() {
    const [usage, setUsage] = useState<AIUsage | null>(null);
    const [unifiedUsage, setUnifiedUsage] = useState<LocationAiUsageSummary | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);

    const fetchUsage = useCallback(async () => {
        try {
            setLoadFailed(false);
            const unified = await getLocationAiUsageSummary().catch((e) => {
                console.error("[AICostBadge] Failed to fetch AI usage:", e);
                setLoadFailed(true);
                return null;
            });
            setUsage(null);
            setUnifiedUsage(unified);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchUsage();
        // Refresh every 60 seconds
        const interval = setInterval(fetchUsage, 60000);
        let refreshTimer: ReturnType<typeof setTimeout> | null = null;
        const onUsage = () => { if (!refreshTimer) refreshTimer = setTimeout(() => { refreshTimer = null; void fetchUsage(); }, 1500); };
        window.addEventListener("estio:ai-usage-updated", onUsage);
        return () => { clearInterval(interval); if (refreshTimer) clearTimeout(refreshTimer); window.removeEventListener("estio:ai-usage-updated", onUsage); };
    }, [fetchUsage]);

    // Format token count (e.g., 2400 -> "2.4k")
    const formatTokens = (tokens: number): string => {
        if (tokens >= 1000000) {
            return `${(tokens / 1000000).toFixed(1)}M`;
        }
        if (tokens >= 1000) {
            return `${(tokens / 1000).toFixed(1)}k`;
        }
        return tokens.toString();
    };

    // Format cost
    const formatCost = (cost: number): string => {
        if (cost === 0) return "$0.00";
        if (cost < 0.01) return `$${cost.toFixed(6)}`;
        return `$${cost.toFixed(2)}`;
    };

    if (isLoading) {
        return (
            <div className="h-8 w-full min-[900px]:w-[13rem] rounded-full bg-form-soft animate-pulse" />
        );
    }

    // Location-wide cost information is admin-only. The server action returns
    // null for members, so do not render a misleading zero-cost badge.
    if (!unifiedUsage) {
        return loadFailed ? <button type="button" onClick={fetchUsage} className={formButtonClass({ variant: "link", size: "sm", className: "w-10 min-[900px]:w-auto" })} aria-label="AI usage unavailable. Retry" title="Usage could not be loaded. Select to retry.">
            <RefreshCw aria-hidden="true" className="min-[900px]:hidden" />
            <span className="hidden min-[900px]:inline">Usage unavailable. Retry</span>
        </button> : null;
    }

    // Always show badge, even with zero usage
    const displayUsage = usage || {
        today: { totalTokens: 0, totalCost: 0 },
        thisMonth: { totalTokens: 0, totalCost: 0 },
        allTime: { totalTokens: 0, totalCost: 0, conversationCount: 0 },
        transcription: {
            today: { totalTokens: 0, totalCost: 0 },
            thisMonth: { totalTokens: 0, totalCost: 0 },
            allTime: { totalTokens: 0, totalCost: 0, transcriptCount: 0 },
        },
        topConversations: []
        ,
        sourceBreakdown: {
            manual: { totalTokens: 0, totalCost: 0 },
            semi_auto: { totalTokens: 0, totalCost: 0 },
            automation: { totalTokens: 0, totalCost: 0 },
        },
        skillBreakdown: [],
    };


    // Calculate combined metrics
    const combinedTodayCost = displayUsage.today.totalCost + (displayUsage.transcription?.today?.totalCost || 0) + (unifiedUsage?.todayEstimatedCostUsd || 0);
    const combinedThisMonthCost = displayUsage.thisMonth.totalCost + (displayUsage.transcription?.thisMonth?.totalCost || 0) + (unifiedUsage?.totalEstimatedCostUsd || 0);
    const combinedAllTimeCost = displayUsage.allTime.totalCost + (displayUsage.transcription?.allTime?.totalCost || 0) + (unifiedUsage?.allTimeEstimatedCostUsd || 0);

    const combinedTodayTokens = displayUsage.today.totalTokens + (unifiedUsage?.todayTokens || 0);
    const combinedThisMonthTokens = displayUsage.thisMonth.totalTokens + (unifiedUsage?.totalTokens || 0);
    const combinedAllTimeTokens = displayUsage.allTime.totalTokens + (unifiedUsage?.allTimeTokens || 0);

    return (
        <>
            {/* Badge Button */}
            <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                aria-haspopup="dialog"
                aria-label={`AI usage: ${formatCost(combinedTodayCost)} today, ${formatCost(combinedThisMonthCost)} this month. Open details.`}
                className={formButtonClass({ variant: "secondary", size: "sm", className: "w-10 gap-2 font-mono tabular-nums min-[900px]:w-auto [&>span]:hidden min-[900px]:[&>span]:inline" })}
            >
                <Sparkles aria-hidden="true" />
                <span><span className="font-sans text-form-muted">Today </span>{formatCost(combinedTodayCost)}</span>
                <span><span className="font-sans text-form-muted">Month </span>{formatCost(combinedThisMonthCost)}</span>
                {!!(unifiedUsage.unpricedCalls || unifiedUsage.quickAssist?.unavailableCalls) && <span className="font-sans text-form-notice" title="Some API costs are unavailable and excluded from totals">+ unpriced</span>}
            </button>

            {/* Detailed Usage Modal */}
            <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
                <DialogContent className="max-h-[calc(100dvh-1rem)] max-w-2xl overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Sparkles className="h-5 w-5" aria-hidden="true" />
                            AI Usage Dashboard
                        </DialogTitle>
                        <DialogDescription>
                            Estimated AI costs and usage, including Live Assist. Provider invoices may differ due to tax, free allowances, or account pricing.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-6 pt-4">
                        {/* Time Period Cards */}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            {/* Today */}
                            <div className="rounded-form-block bg-form-soft p-4">
                                <div className="flex items-center gap-2 text-form-muted mb-2">
                                    <Clock className="h-4 w-4" />
                                    <span className="text-xs font-medium">Today</span>
                                </div>
                                <div className="text-2xl font-semibold text-form-ink font-mono tabular-nums">
                                    {formatCost(combinedTodayCost)}
                                </div>
                                <div className="text-xs text-form-muted font-mono mt-1">
                                    <Sparkles className="inline h-3 w-3 mr-0.5" />{formatTokens(combinedTodayTokens)} AI
                                </div>
                                {(displayUsage.transcription?.today?.totalTokens || 0) > 0 && (
                                    <div className="text-xs text-form-muted font-mono mt-0.5">
                                        <Mic className="inline h-3 w-3 mr-0.5" />{formatTokens(displayUsage.transcription.today.totalTokens)} transcript
                                    </div>
                                )}
                            </div>

                            {/* This Month */}
                            <div className="rounded-form-block bg-form-soft p-4">
                                <div className="flex items-center gap-2 text-form-muted mb-2">
                                    <Calendar className="h-4 w-4" />
                                    <span className="text-xs font-medium">This month</span>
                                </div>
                                <div className="text-2xl font-semibold text-form-ink font-mono tabular-nums">
                                    {formatCost(combinedThisMonthCost)}
                                </div>
                                <div className="text-xs text-form-muted font-mono mt-1">
                                    <Sparkles className="inline h-3 w-3 mr-0.5" />{formatTokens(combinedThisMonthTokens)} AI
                                </div>
                                {(displayUsage.transcription?.thisMonth?.totalTokens || 0) > 0 && (
                                    <div className="text-xs text-form-muted font-mono mt-0.5">
                                        <Mic className="inline h-3 w-3 mr-0.5" />{formatTokens(displayUsage.transcription.thisMonth.totalTokens)} transcript
                                    </div>
                                )}
                            </div>

                            {/* All Time */}
                            <div className="rounded-form-block bg-form-soft p-4">
                                <div className="flex items-center gap-2 text-form-muted mb-2">
                                    <TrendingUp className="h-4 w-4" />
                                    <span className="text-xs font-medium">All time</span>
                                </div>
                                <div className="text-2xl font-semibold text-form-ink font-mono tabular-nums">
                                    {formatCost(combinedAllTimeCost)}
                                </div>
                                <div className="text-xs text-form-muted font-mono mt-1">
                                    <Sparkles className="inline h-3 w-3 mr-0.5" />{formatTokens(combinedAllTimeTokens)} AI
                                </div>
                                {(displayUsage.transcription?.allTime?.totalTokens || 0) > 0 && (
                                    <div className="text-xs text-form-muted font-mono mt-0.5">
                                        <Mic className="inline h-3 w-3 mr-0.5" />{formatTokens(displayUsage.transcription.allTime.totalTokens)} transcript • {displayUsage.transcription.allTime.transcriptCount} files
                                    </div>
                                )}
                                <div className="text-xs text-form-muted mt-1">
                                    {displayUsage.allTime.conversationCount} conversations
                                </div>
                            </div>
                        </div>

                        {unifiedUsage?.quickAssist && <div className="rounded-form-block bg-form-soft p-3 space-y-1"><h4 className="text-sm font-semibold">Live Assist</h4><p className="text-sm font-mono">Today {formatCost(unifiedUsage.quickAssist.todayCost)} · Month {formatCost(unifiedUsage.quickAssist.monthCost)}</p><p className="text-xs text-muted-foreground">{unifiedUsage.quickAssist.calls} recorded uses this month · already included in the totals above.</p>{unifiedUsage.quickAssist.unavailableCalls > 0 && <p className="text-xs text-form-notice">{unifiedUsage.quickAssist.unavailableCalls} uses have unavailable costs, excluded from the estimate.</p>}{unifiedUsage.quickAssist.subscriptionCalls > 0 && <p className="text-xs text-muted-foreground">{unifiedUsage.quickAssist.subscriptionCalls} Codex uses charged to the connected subscription; no per-call API amount assigned.</p>}</div>}
                        {/* Top Conversations by Cost */}
                        {displayUsage.topConversations.length > 0 && (
                            <div className="border-t pt-4">
                                <h4 className="text-sm font-semibold text-form-ink mb-3 flex items-center gap-2">
                                    <MessageSquare className="h-4 w-4" />
                                    Top Conversations by Cost
                                </h4>
                                <div className="space-y-2 max-h-64 overflow-y-auto">
                                    {displayUsage.topConversations.map((conv, index) => (
                                        <Link
                                            key={conv.id}
                                            href={`/admin/conversations?id=${conv.conversationId}`}
                                            onClick={() => setIsModalOpen(false)}
                                            className="flex items-center justify-between p-3 bg-form-soft rounded-form-block hover:bg-form-soft-hover transition-colors group focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent"
                                        >
                                            <div className="flex items-center gap-3">
                                                <span className="text-xs font-mono text-form-muted w-4">
                                                    {index + 1}.
                                                </span>
                                                <div>
                                                    <div className="text-sm font-medium text-form-ink group-hover:text-form-accent transition-colors">
                                                        {conv.contactName}
                                                    </div>
                                                    {conv.contactEmail && (
                                                        <div className="text-xs text-form-muted">
                                                            {conv.contactEmail}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <div className="text-sm font-mono font-medium text-form-ink">
                                                    {formatCost(conv.totalCost + (conv.transcriptCost || 0))}
                                                </div>
                                                <div className="text-xs text-form-muted font-mono">
                                                    {formatTokens(conv.totalTokens)} AI tokens
                                                </div>
                                                {(conv.transcriptCost || 0) > 0 && (
                                                    <div className="text-xs text-form-notice font-mono flex items-center gap-0.5 justify-end">
                                                        <Mic className="h-2.5 w-2.5" />
                                                        {formatCost(conv.transcriptCost)}
                                                    </div>
                                                )}
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Source / Skill Breakdown */}
                        {(displayUsage.sourceBreakdown || (displayUsage.skillBreakdown && displayUsage.skillBreakdown.length > 0)) && (
                            <div className="border-t pt-4 space-y-3">
                                <h4 className="text-sm font-semibold text-form-ink">Runtime Source Breakdown</h4>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                                    <div className="rounded-form-field bg-form-soft p-2">
                                        <p className="font-medium text-form-ink">Manual</p>
                                        <p className="font-mono">{formatCost(displayUsage.sourceBreakdown?.manual?.totalCost || 0)} · {formatTokens(displayUsage.sourceBreakdown?.manual?.totalTokens || 0)} tokens</p>
                                    </div>
                                    <div className="rounded-form-field bg-form-soft p-2">
                                        <p className="font-medium text-form-ink">Semi Auto</p>
                                        <p className="font-mono">{formatCost(displayUsage.sourceBreakdown?.semi_auto?.totalCost || 0)} · {formatTokens(displayUsage.sourceBreakdown?.semi_auto?.totalTokens || 0)} tokens</p>
                                    </div>
                                    <div className="rounded-form-field bg-form-soft p-2">
                                        <p className="font-medium text-form-ink">Automation</p>
                                        <p className="font-mono">{formatCost(displayUsage.sourceBreakdown?.automation?.totalCost || 0)} · {formatTokens(displayUsage.sourceBreakdown?.automation?.totalTokens || 0)} tokens</p>
                                    </div>
                                </div>

                                {Array.isArray(displayUsage.skillBreakdown) && displayUsage.skillBreakdown.length > 0 && (
                                    <div className="max-h-44 overflow-auto rounded border">
                                        <table className="min-w-full text-xs">
                                            <thead className="bg-form-soft text-form-muted">
                                                <tr>
                                                    <th className="px-2 py-1 text-left font-medium">Source</th>
                                                    <th className="px-2 py-1 text-left font-medium">Skill</th>
                                                    <th className="px-2 py-1 text-left font-medium">Cost</th>
                                                    <th className="px-2 py-1 text-left font-medium">Tokens</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {displayUsage.skillBreakdown.map((row) => (
                                                    <tr key={`${row.source}:${row.skillId}`} className="border-t">
                                                        <td className="px-2 py-1">{row.source}</td>
                                                        <td className="px-2 py-1">{row.skillId}</td>
                                                        <td className="px-2 py-1 font-mono">{formatCost(row.totalCost || 0)}</td>
                                                        <td className="px-2 py-1 font-mono">{formatTokens(row.totalTokens || 0)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Additional AI Tools (Unified Usage) */}
                        {unifiedUsage && unifiedUsage.totalCalls > 0 && (
                            <div className="border-t pt-4">
                                <h4 className="text-sm font-semibold text-form-ink mb-3 flex items-center gap-2">
                                    <Sparkles className="h-4 w-4" />
                                    AI usage, including Live Assist (This Month)
                                </h4>
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                    {unifiedUsage.byFeatureArea.map((f) => (
                                        <div key={f.featureArea} className="bg-form-soft rounded-form-field p-2">
                                            <div className="text-xs text-form-muted">{f.featureArea === 'viewing_session' ? 'Live Assist · Translate / sessions' : f.featureArea === 'viewing_session_assistant' ? 'Live Assist · Ask AI' : f.featureArea === 'audio_transcription' ? 'Speech transcription' : f.featureArea.replace(/_/g, ' ')}</div>
                                            <div className="text-sm font-medium">{f.count} calls</div>
                                            <div className="text-xs text-muted-foreground font-mono">{formatCost(f.costUsd)}</div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Empty State */}
                        {displayUsage.topConversations.length === 0 && !unifiedUsage?.totalCalls && (
                            <div className="text-center py-8 text-form-muted">
                                <Sparkles className="h-8 w-8 mx-auto mb-2 opacity-50" />
                                <p className="text-sm">No AI usage yet</p>
                                <p className="text-xs mt-1">Use Live Assist or another AI tool to see usage here</p>
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
