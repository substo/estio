'use client';

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertCircle, Check, FileText, Info, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import {
    approveContactRequirementProposalAction,
    getContactContext,
    listContactRequirementProposals,
    rejectContactRequirementProposalAction,
    updateContactClientContextAction,
} from "../actions";

type RequirementProposal = {
    id: string;
    createdAt: string;
    proposedPatch: Record<string, unknown> | null;
    proposedSummary: string | null;
    currentSnapshot: Record<string, unknown> | null;
    evidence: any;
    confidence: number | null;
    reasoning: string | null;
};

const REQUIREMENTS_HELP_TEXT = "Shows this client's current requirements. Use the refresh action to resolve property references and scan recent messages or notes for changed criteria. AI only creates proposals; a human must approve before anything is applied.";

function formatFieldLabel(field: string) {
    return field
        .replace(/^requirement/, "")
        .replace(/([A-Z])/g, " $1")
        .trim() || field;
}

function formatValue(value: unknown) {
    if (Array.isArray(value)) return value.join(", ");
    if (value == null || value === "") return "Empty";
    return String(value);
}

function getEvidenceItems(evidence: any): Array<{ sourceId?: string; quote?: string; field?: string; text?: string }> {
    if (!Array.isArray(evidence)) return [];
    return evidence.slice(0, 4).map((item) => ({
        sourceId: item?.sourceId || item?.id,
        quote: item?.quote,
        field: item?.field,
        text: item?.text,
    }));
}

function RequirementsHelpControl() {
    return (
        <>
            <TooltipProvider delayDuration={150}>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            type="button"
                            className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-form-muted hover:bg-form-soft hover:text-form-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
                            aria-label="About client requirements"
                        >
                            <Info className="h-3.5 w-3.5" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" align="start" className="max-w-[260px] text-xs">
                        {REQUIREMENTS_HELP_TEXT}
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
            <Popover>
                <PopoverTrigger asChild>
                    <button
                        type="button"
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-form-muted hover:bg-form-soft hover:text-form-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
                        aria-label="About client requirements"
                    >
                        <Info className="h-3.5 w-3.5" />
                    </button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="start" className="w-[min(280px,calc(100vw-2rem))] p-3 text-xs text-form-body">
                    {REQUIREMENTS_HELP_TEXT}
                </PopoverContent>
            </Popover>
        </>
    );
}

function RequirementContextPreview({ value }: { value?: string | null }) {
    const text = String(value || "").trim();
    if (!text) return null;

    const preview = text.length > 120 ? `${text.slice(0, 117).trim()}...` : text;

    const previewRow = (
        <div className="flex min-w-0 items-start gap-1.5 rounded border border-form-line bg-[color:color-mix(in_srgb,var(--form-soft)_70%,var(--form-surface))] px-2 py-1.5 text-xs text-form-body">
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-form-muted" />
            <div className="min-w-0">
                <div className="text-xs font-medium text-form-muted">Context</div>
                <div className="truncate leading-snug">{preview}</div>
            </div>
        </div>
    );

    return (
        <>
            <TooltipProvider delayDuration={150}>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <div className="hidden cursor-default md:block" tabIndex={0}>
                            {previewRow}
                        </div>
                    </TooltipTrigger>
                    <TooltipContent side="top" align="start" className="max-w-[360px] whitespace-pre-wrap text-xs">
                        {text}
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
            <Popover>
                <PopoverTrigger asChild>
                    <button type="button" className="block w-full text-left md:hidden" aria-label="Preview requirement context">
                        {previewRow}
                    </button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="start" className="w-[min(320px,calc(100vw-2rem))] p-3 text-xs leading-relaxed text-form-body whitespace-pre-wrap">
                    {text}
                </PopoverContent>
            </Popover>
        </>
    );
}

export function ContactRequirementProposals({
    conversationId,
    contactId,
    initialProposals,
    onContactContextUpdated,
    title = "Client Requirements",
    variant = "card",
    unstructuredRequirements,
    children,
}: {
    conversationId: string;
    contactId?: string | null;
    initialProposals?: RequirementProposal[] | null;
    onContactContextUpdated: (context: any) => void;
    title?: string;
    variant?: "card" | "inline";
    unstructuredRequirements?: string | null;
    children?: ReactNode;
}) {
    const [items, setItems] = useState<RequirementProposal[]>(() => (
        Array.isArray(initialProposals) ? initialProposals.filter(Boolean) : []
    ));
    const [loading, setLoading] = useState(false);
    const [updatingContext, setUpdatingContext] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [patchEdits, setPatchEdits] = useState<Record<string, string>>({});

    const resolvedContactId = String(contactId || "").trim();
    const seedKey = `${resolvedContactId}:${(initialProposals || []).map((proposal) => proposal.id).join(",")}`;

    const refresh = async (options?: { showLoading?: boolean }) => {
        if (!resolvedContactId) {
            setItems([]);
            return;
        }
        const showLoading = options?.showLoading !== false;
        if (showLoading) setLoading(true);
        try {
            const proposals = await listContactRequirementProposals(resolvedContactId);
            setItems(Array.isArray(proposals) ? proposals as RequirementProposal[] : []);
        } finally {
            if (showLoading) setLoading(false);
        }
    };

    useEffect(() => {
        setItems(Array.isArray(initialProposals) ? initialProposals.filter(Boolean) : []);
    }, [resolvedContactId, seedKey]);

    const visibleItems = useMemo(() => items.filter(Boolean), [items]);

    const updateContext = async () => {
        if (!resolvedContactId || updatingContext) return;
        setUpdatingContext(true);
        try {
            const result = await updateContactClientContextAction(conversationId, resolvedContactId);
            if (!result.success) {
                toast.error(String(result.error || "Client context update failed."));
                return;
            }

            const propertyCount = Number(result.propertyCount || 0);
            if (result.proposalCreated) {
                toast.success(propertyCount > 0
                    ? `Resolved ${propertyCount} property item${propertyCount === 1 ? "" : "s"} and created a requirement proposal.`
                    : "Requirement update proposal created."
                );
            } else if (propertyCount > 0) {
                toast.success(`Resolved ${propertyCount} property evidence item${propertyCount === 1 ? "" : "s"}.`);
            } else {
                toast.info(String(result.reason || "No client context updates found."));
            }
            const context = await getContactContext(resolvedContactId, { refreshExternal: false });
            setItems(Array.isArray(context?.requirementProposals) ? context.requirementProposals as RequirementProposal[] : []);
            onContactContextUpdated(context);
        } finally {
            setUpdatingContext(false);
        }
    };

    const approve = async (proposal: RequirementProposal) => {
        setBusyId(proposal.id);
        try {
            let editedPatch: any = proposal.proposedPatch || {};
            const editedText = patchEdits[proposal.id];
            if (editedText && editedText.trim()) {
                try {
                    editedPatch = JSON.parse(editedText);
                } catch {
                    toast.error("Edited patch must be valid JSON.");
                    return;
                }
            }
            const result = await approveContactRequirementProposalAction(proposal.id, editedPatch);
            if (!result.success) {
                toast.error(String(result.error || "Could not approve proposal."));
                return;
            }
            toast.success("Contact requirements updated.");
            if (resolvedContactId) {
                const context = await getContactContext(resolvedContactId, { refreshExternal: false });
                setItems(Array.isArray(context?.requirementProposals) ? context.requirementProposals as RequirementProposal[] : []);
                onContactContextUpdated(context);
            }
        } finally {
            setBusyId(null);
        }
    };

    const reject = async (proposal: RequirementProposal) => {
        setBusyId(proposal.id);
        try {
            const result = await rejectContactRequirementProposalAction(proposal.id, "Not a fit");
            if (!result.success) {
                toast.error(String(result.error || "Could not reject proposal."));
                return;
            }
            toast.success("Requirement proposal rejected.");
            await refresh();
        } finally {
            setBusyId(null);
        }
    };

    const isInline = variant === "inline";

    return (
        <div className={isInline ? "space-y-2" : "rounded-md border bg-form-surface p-3 space-y-3"}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                    <div className="truncate text-xs font-semibold text-form-ink">{title}</div>
                    <RequirementsHelpControl />
                </div>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5 text-xs text-form-body hover:bg-form-soft hover:text-form-ink"
                    disabled={!resolvedContactId || updatingContext}
                    onClick={updateContext}
                    title="Resolve property references and scan recent activity for changed search criteria"
                    aria-label="Update client context from property references, messages, and notes"
                >
                    {updatingContext ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                </Button>
            </div>

            {children}
            <RequirementContextPreview value={unstructuredRequirements} />

            {loading && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading proposals...
                </div>
            )}

            {visibleItems.map((proposal) => {
                const patch = proposal.proposedPatch || {};
                const current = proposal.currentSnapshot || {};
                const evidenceItems = getEvidenceItems(proposal.evidence);
                return (
                    <div key={proposal.id} className="rounded-md border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-notice-bg)_40%,var(--form-surface))] p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-form-notice">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Proposed update
                            </div>
                            {proposal.confidence != null && (
                                <Badge variant="outline" className="h-5 text-xs bg-form-surface">
                                    {Math.round(Number(proposal.confidence) * 100)}%
                                </Badge>
                            )}
                        </div>

                        {Object.entries(patch).map(([field, value]) => (
                            <div key={field} className="grid grid-cols-[88px_1fr] gap-2 text-xs">
                                <div className="text-form-muted">{formatFieldLabel(field)}</div>
                                <div>
                                    <div className="text-form-muted line-through">{formatValue((current as any)[field])}</div>
                                    <div className="text-form-ink font-medium whitespace-pre-wrap">{formatValue(value)}</div>
                                </div>
                            </div>
                        ))}

                        {proposal.reasoning && (
                            <p className="text-xs text-form-body">{proposal.reasoning}</p>
                        )}

                        {evidenceItems.length > 0 && (
                            <div className="space-y-1">
                                <div className="text-xs font-medium text-form-muted">Evidence</div>
                                {evidenceItems.map((item, index) => (
                                    <div key={`${item.sourceId || index}`} className="text-xs text-form-body rounded border border-form-line bg-[color:color-mix(in_srgb,var(--form-surface)_70%,transparent)] px-2 py-1">
                                        {item.field ? <span className="font-medium">{formatFieldLabel(item.field)}: </span> : null}
                                        {item.quote || item.text || "Evidence captured"}
                                    </div>
                                ))}
                            </div>
                        )}

                        <details className="text-xs text-form-muted">
                            <summary className="cursor-pointer">Edit JSON patch</summary>
                            <Textarea
                                className="mt-1 min-h-[110px] font-mono text-xs"
                                value={patchEdits[proposal.id] ?? JSON.stringify(patch, null, 2)}
                                onChange={(event) => setPatchEdits((prev) => ({ ...prev, [proposal.id]: event.target.value }))}
                            />
                        </details>

                        <div className="flex items-center justify-end gap-1.5">
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-form-body hover:text-form-danger hover:bg-form-removed-bg"
                                disabled={busyId === proposal.id}
                                onClick={() => reject(proposal)}
                            >
                                {busyId === proposal.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                                Reject
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={busyId === proposal.id}
                                onClick={() => approve(proposal)}
                            >
                                {busyId === proposal.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                                Approve
                            </Button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
