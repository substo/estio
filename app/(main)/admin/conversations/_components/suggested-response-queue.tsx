'use client';

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown, Loader2, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getConversationSurfaceTheme, type ConversationSurfaceTheme } from "./message-bubble-theme";

export type SuggestedResponseQueueItem = {
    id: string;
    body: string;
    source: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    conversationId: string | null;
    contactId: string | null;
    contactName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    dealId: string | null;
    traceId: string | null;
    decisionId?: string | null;
    decision?: {
        id: string;
        selectedSkillId: string | null;
        selectedObjective: string | null;
        selectedScore: number | null;
        holdReason?: string | null;
        source?: string | null;
    } | null;
    metadata: any;
};

interface SuggestedResponseQueueProps {
    items: SuggestedResponseQueueItem[];
    loading?: boolean;
    onAccept: (id: string, mode: "insertOnly" | "sendNow") => Promise<void> | void;
    onReject: (id: string, reason?: string | null) => Promise<void> | void;
    className?: string;
    surfaceTheme?: ConversationSurfaceTheme;
    collapsed?: boolean;
    onCollapsedChange?: (collapsed: boolean) => void;
}

function formatSourceLabel(source: string): string {
    const skill = source?.split("skill:")[1]?.replace(/[_-]/g, " ");
    return skill ? "Suggested reply · " + skill : "Suggested reply";
}

function formatCreatedLabel(createdAt: string): string {
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) return "just now";
    return date.toLocaleString();
}

export function getPendingSuggestedResponseCount(items: SuggestedResponseQueueItem[]): number {
    return Array.isArray(items) ? items.filter((item) => item.status === "pending").length : 0;
}

export function SuggestedResponseQueue({
    items,
    onAccept,
    onReject,
    className,
    surfaceTheme,
    collapsed = false,
    onCollapsedChange,
}: SuggestedResponseQueueProps) {
    const [busyId, setBusyId] = useState<string | null>(null);
    const resolvedSurfaceTheme = surfaceTheme || getConversationSurfaceTheme(null);

    const visibleItems = useMemo(
        () => (Array.isArray(items) ? items.filter((item) => item.status === "pending") : []),
        [items]
    );

    if (visibleItems.length === 0) {
        return null;
    }

    if (collapsed) {
        return null;
    }

    const run = async (id: string, action: () => Promise<void> | void) => {
        if (!id || busyId) return;
        setBusyId(id);
        try {
            await Promise.resolve(action());
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div className={cn("px-3 py-2 space-y-2", resolvedSurfaceTheme.suggestedQueueClassName, className)}>
            <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-form-body">
                    AI Suggestions
                    <span className="ml-1 font-normal text-form-muted">({visibleItems.length})</span>
                </div>
                {onCollapsedChange && (
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => onCollapsedChange(true)}
                        title="Minimize AI suggestions"
                    >
                        <ChevronDown className="h-3.5 w-3.5" />
                        Minimize
                    </Button>
                )}
            </div>

            {visibleItems.map((item) => (
                <div key={item.id} className="rounded-md bg-form-soft p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <div className="text-xs text-form-muted truncate">{formatSourceLabel(item.source)}</div>
                        <div className="text-xs text-form-muted shrink-0">{formatCreatedLabel(item.createdAt)}</div>
                    </div>
                    <p className="text-xs text-form-ink whitespace-pre-wrap break-words">{item.body}</p>
                    {typeof item.metadata?.guidanceSummary === "string" && item.metadata.guidanceSummary && (
                        <details className="text-xs text-form-muted [overflow-wrap:anywhere]">
                            <summary className="cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2">What shaped this reply?</summary>
                            <p className="mt-1">{item.metadata.guidanceSummary}</p>
                            {typeof item.metadata.model === "string" && <p>Model · {item.metadata.model}</p>}
                        </details>
                    )}
                    <div className="flex items-center justify-end gap-1.5">
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-form-body hover:text-form-danger hover:bg-form-removed-bg"
                            disabled={busyId === item.id}
                            onClick={() => run(item.id, () => onReject(item.id, "Dismissed during review"))}
                        >
                            {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                            Dismiss
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            disabled={busyId === item.id}
                            onClick={() => run(item.id, () => onAccept(item.id, "insertOnly"))}
                        >
                            {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            Use and edit
                        </Button>
                    </div>
                </div>
            ))}
        </div>
    );
}
