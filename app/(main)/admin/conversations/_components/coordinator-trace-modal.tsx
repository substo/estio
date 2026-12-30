import { Activity, Brain, CheckCircle, ChevronDown, Clock, Database, History, Layers, Loader2, Mic, Wrench, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { TraceNodeRenderer } from "./trace-node-renderer";

interface CoordinatorTraceModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    rawTrace: any;
    traceTree: any;
    insights: any[];
    executionHistory: any[];
    hasMoreHistory: boolean;
    loadingHistory: boolean;
    loadingMoreHistory: boolean;
    loadingTraceDetails: boolean;
    traceDetailsLoaded: boolean;
    includeTraceTree: boolean;
    onCloseAutoFocus?: (event: Event) => void;
    handleSelectTrace: (trace: any) => void;
    loadTraceDetails: () => void;
    loadMoreExecutionHistory: () => void;
    transcriptUsage: {
        totalTokens: number;
        transcriptCount: number;
        extractionCount: number;
        totalCost: number;
    };
}

function stringifyTracePayload(value: any) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    return JSON.stringify(value, null, 2);
}

export function CoordinatorTraceModal({
    open,
    onOpenChange,
    rawTrace,
    traceTree,
    insights,
    executionHistory,
    hasMoreHistory,
    loadingHistory,
    loadingMoreHistory,
    loadingTraceDetails,
    traceDetailsLoaded,
    includeTraceTree,
    onCloseAutoFocus,
    handleSelectTrace,
    loadTraceDetails,
    loadMoreExecutionHistory,
    transcriptUsage,
}: CoordinatorTraceModalProps) {
    const traceToolCalls = Array.isArray(rawTrace?.toolCalls) ? rawTrace.toolCalls : [];
    const llmToolCall = traceToolCalls.find((call: any) =>
        ["gemini.generateContent", "openai.responses.create", "codex.exec"].includes(String(call?.tool || ""))
    ) || traceToolCalls[0] || null;
    const promptPreview = stringifyTracePayload(llmToolCall?.arguments) || rawTrace?.preview?.request || "";
    const responsePreview = stringifyTracePayload(llmToolCall?.result || rawTrace?.draftReply) || rawTrace?.preview?.response || "";
    const hasPromptResponsePreview = Boolean(promptPreview || responsePreview);
    const detailsLoaded = traceDetailsLoaded || traceToolCalls.length > 0 || Boolean(traceTree) || insights.length > 0;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="h-[96dvh] max-h-[96dvh] w-[calc(100vw-1rem)] max-w-6xl overflow-hidden p-0 sm:h-[90vh] sm:max-h-[90vh]">
                <div className="flex h-full min-h-0 flex-col sm:flex-row">
                    <div className="flex max-h-[34dvh] min-h-0 flex-col border-b bg-muted/30 sm:max-h-none sm:w-64 sm:border-b-0 sm:border-r">
                        <div className="shrink-0 border-b p-3 sm:p-4">
                            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                                <History className="h-4 w-4" />
                                History
                            </h3>
                        </div>
                        <div className="flex-1 overflow-y-auto p-2">
                            {loadingHistory ? (
                                <div className="flex justify-center p-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
                            ) : executionHistory.length === 0 ? (
                                <div className="p-4 text-center text-xs text-muted-foreground">No history yet</div>
                            ) : (
                                <div className="grid grid-flow-col auto-cols-[minmax(180px,1fr)] gap-2 overflow-x-auto sm:block sm:space-y-2 sm:overflow-x-visible">
                                    {executionHistory.map((execution) => (
                                        <button
                                            type="button"
                                            key={execution.id}
                                            onClick={() => handleSelectTrace(execution)}
                                            className={cn(
                                                "relative min-w-0 rounded-md border p-3 text-left text-xs transition-colors",
                                                rawTrace?.id === execution.id
                                                    ? "border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] text-form-accent ring-1 ring-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]"
                                                    : "border-border bg-card hover:border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] hover:bg-muted/50"
                                            )}
                                        >
                                            <div className="truncate pr-4 font-medium">{execution.taskTitle || "Unknown Task"}</div>
                                            <div className="mt-1 flex items-center justify-between text-muted-foreground">
                                                <span>{new Date(execution.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                                                <div className="flex gap-1">
                                                    {execution.taskStatus === "success" && <CheckCircle className="h-3 w-3 text-form-added-text" />}
                                                    {execution.taskStatus === "error" && <XCircle className="h-3 w-3 text-form-danger" />}
                                                    {execution.taskStatus === "pending" && <Loader2 className="h-3 w-3 animate-spin text-form-accent" />}
                                                </div>
                                            </div>
                                            {typeof execution.usage?.cost === "number" && (
                                                <div className="mt-0.5 font-mono text-xs text-[color:color-mix(in_srgb,var(--form-added-text)_80%,transparent)]">
                                                    ${execution.usage.cost.toFixed(5)}
                                                </div>
                                            )}
                                        </button>
                                    ))}
                                    {hasMoreHistory && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-full min-h-16 text-xs sm:w-full"
                                            onClick={loadMoreExecutionHistory}
                                            disabled={loadingMoreHistory}
                                        >
                                            {loadingMoreHistory && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                                            Load more
                                        </Button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
                        <DialogHeader className="shrink-0 border-b px-4 py-3 sm:px-6 sm:py-4">
                            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                                <Brain className="h-5 w-5 text-form-accent" />
                                AI Usage Trace
                            </DialogTitle>
                            <DialogDescription>{includeTraceTree ? "Prompt, response, tokens, cost, and execution trace" : "Prompt, response, tokens, and cost"}</DialogDescription>
                        </DialogHeader>

                        {rawTrace && (
                            <div className="flex-1 space-y-4 overflow-y-auto bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] p-4 sm:p-6">
                                <div className="flex flex-col gap-3 rounded-lg bg-form-soft p-4 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="min-w-0">
                                        <div className="mb-1 flex flex-wrap items-center gap-2">
                                            <h2 className="min-w-0 break-words text-base font-bold text-form-ink sm:text-lg">{rawTrace.taskTitle || "Unnamed Task"}</h2>
                                            {rawTrace.taskStatus === "success" && <Badge className="border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text hover:bg-form-added-bg"><CheckCircle className="mr-1 h-3 w-3" /> Success</Badge>}
                                            {rawTrace.taskStatus === "error" && <Badge className="border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger hover:bg-form-removed-bg"><XCircle className="mr-1 h-3 w-3" /> Failed</Badge>}
                                            {rawTrace.taskStatus === "pending" && <Badge className="border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft text-form-accent hover:bg-form-soft"><Loader2 className="mr-1 h-3 w-3 animate-spin" /> Pending</Badge>}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                                            <div className="flex items-center gap-1.5">
                                                <Clock className="h-3.5 w-3.5" />
                                                <span className="font-mono">{new Date(rawTrace.createdAt).toLocaleString()}</span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <Activity className="h-3.5 w-3.5" />
                                                <span className="font-mono">{typeof rawTrace.latencyMs === "number" ? `${rawTrace.latencyMs}ms` : "N/A"}</span>
                                            </div>
                                            <span className="min-w-0 truncate font-mono text-xs">{rawTrace.traceId || "No trace ID"}</span>
                                        </div>
                                    </div>
                                    <div className="min-w-0 sm:text-right">
                                        <div className="mb-1 text-xs font-medium text-form-muted">Model</div>
                                        <Badge variant="outline" className="max-w-full truncate bg-form-soft font-mono text-xs">
                                            {rawTrace.usage?.model || "unknown-model"}
                                        </Badge>
                                    </div>
                                </div>

                                {hasPromptResponsePreview && (
                                    <Card>
                                        <CardHeader className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] px-4 py-3">
                                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                                                    <Activity className="h-4 w-4 text-form-accent" />
                                                    Prompt & Response
                                                </CardTitle>
                                                {rawTrace?.preview?.truncated && (
                                                    <Badge variant="outline" className="w-fit text-xs">Preview capped</Badge>
                                                )}
                                            </div>
                                        </CardHeader>
                                        <CardContent className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
                                            <div className="min-w-0">
                                                <div className="mb-1 text-xs font-medium text-form-muted">Request</div>
                                                <pre className="max-h-[42dvh] overflow-auto whitespace-pre-wrap break-words rounded bg-form-ink p-3 font-mono text-xs leading-relaxed text-form-canvas sm:max-h-[360px]">
                                                    {promptPreview}
                                                </pre>
                                            </div>
                                            <div className="min-w-0">
                                                <div className="mb-1 text-xs font-medium text-form-muted">Response</div>
                                                <pre className="max-h-[42dvh] overflow-auto whitespace-pre-wrap break-words rounded bg-form-ink p-3 font-mono text-xs leading-relaxed text-form-canvas sm:max-h-[360px]">
                                                    {responsePreview}
                                                </pre>
                                            </div>
                                        </CardContent>
                                    </Card>
                                )}

                                <div className="flex flex-col gap-2 rounded border bg-form-surface p-3 sm:flex-row sm:items-center sm:justify-between">
                                    <div className="text-xs text-muted-foreground">
                                        {includeTraceTree
                                            ? "Full trace tree, raw tool calls, and memory context are loaded only when needed."
                                            : "Load the saved execution details and contact insights."}
                                    </div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="w-full sm:w-auto"
                                        onClick={loadTraceDetails}
                                        disabled={loadingTraceDetails || detailsLoaded}
                                    >
                                        {loadingTraceDetails && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                        {includeTraceTree
                                            ? (detailsLoaded ? "Full trace loaded" : "Load full trace")
                                            : (detailsLoaded ? "Details loaded" : "Load execution details")}
                                    </Button>
                                </div>

                                {loadingTraceDetails && (
                                    <div className="flex justify-center rounded border bg-form-surface p-4 text-muted-foreground">
                                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                        {includeTraceTree ? "Loading full trace..." : "Loading execution details…"}
                                    </div>
                                )}

                                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                    <UsageStat label="Tokens" value={(rawTrace.usage?.totalTokenCount || 0).toLocaleString()} />
                                    <UsageStat label="Input" value={(rawTrace.usage?.promptTokenCount || 0).toLocaleString()} />
                                    <UsageStat label="Output" value={(rawTrace.usage?.candidatesTokenCount || 0).toLocaleString()} />
                                    <UsageStat label="Cost" value={`$${Number(rawTrace.usage?.cost || 0).toFixed(5)}`} valueClassName="text-form-added-text" />
                                </div>

                                {!loadingTraceDetails && traceTree && (
                                    <Card>
                                        <CardHeader className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] px-4 py-3">
                                            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                                                <Layers className="h-4 w-4 text-form-accent" />
                                                Execution Trace
                                            </CardTitle>
                                        </CardHeader>
                                        <CardContent className="space-y-1 overflow-x-auto p-4">
                                            <TraceNodeRenderer node={traceTree} totalDuration={traceTree.latency || 1} />
                                        </CardContent>
                                    </Card>
                                )}

                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                    <Card className="h-full">
                                        <CardHeader className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] px-4 py-3">
                                            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                                                <Database className="h-4 w-4 text-form-notice" />
                                                Memory Context
                                            </CardTitle>
                                        </CardHeader>
                                        <CardContent className="max-h-[250px] space-y-3 overflow-y-auto p-4">
                                            {insights.length > 0 ? (
                                                insights.slice(0, 5).map((insight) => (
                                                    <div key={insight.id} className="rounded border bg-form-soft p-2 text-xs text-form-body">
                                                        <div className="flex justify-between gap-2">
                                                            <span className="font-semibold capitalize text-form-ink">{insight.category}</span>
                                                            <span className="shrink-0 text-xs text-form-muted">{new Date(insight.createdAt).toLocaleDateString()}</span>
                                                        </div>
                                                        {insight.text}
                                                    </div>
                                                ))
                                            ) : (
                                                <div className="text-xs italic text-muted-foreground">No contact insights found.</div>
                                            )}
                                        </CardContent>
                                    </Card>

                                    <div className="space-y-4">
                                        <Card>
                                            <CardHeader className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] px-4 py-3">
                                                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                                                    <Brain className="h-4 w-4 text-form-accent" />
                                                    Reasoning
                                                </CardTitle>
                                            </CardHeader>
                                            <CardContent className="space-y-3 p-4 text-xs">
                                                <div className="rounded border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-soft p-2 text-form-accent">
                                                    <span className="mr-1 font-bold">Goal:</span>
                                                    {rawTrace.taskTitle}
                                                </div>
                                                <div className="leading-relaxed text-form-body">{rawTrace.thoughtSummary || "No reasoning summary recorded."}</div>
                                            </CardContent>
                                        </Card>

                                        <Card>
                                            <CardHeader className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] px-4 py-3">
                                                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                                                    <Wrench className="h-4 w-4 text-form-muted" />
                                                    Performance
                                                </CardTitle>
                                            </CardHeader>
                                            <CardContent className="grid grid-cols-2 gap-4 p-4">
                                                <UsageStat label="Latency" value={typeof rawTrace.latencyMs === "number" ? `${rawTrace.latencyMs}ms` : "N/A"} />
                                                <UsageStat label="Status" value={rawTrace.taskStatus || "unknown"} valueClassName="capitalize" />
                                                {transcriptUsage.totalTokens > 0 && (
                                                    <>
                                                        <UsageStat
                                                            label="Transcript tokens"
                                                            value={transcriptUsage.totalTokens.toLocaleString()}
                                                            description={`${transcriptUsage.transcriptCount} files, ${transcriptUsage.extractionCount} extractions`}
                                                            icon={<Mic className="h-3 w-3" />}
                                                        />
                                                        <UsageStat
                                                            label="Transcript cost"
                                                            value={`$${transcriptUsage.totalCost.toFixed(5)}`}
                                                            valueClassName="text-form-notice"
                                                            icon={<Mic className="h-3 w-3" />}
                                                        />
                                                    </>
                                                )}
                                            </CardContent>
                                        </Card>
                                    </div>
                                </div>

                                <Collapsible>
                                    <CollapsibleTrigger className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
                                        <ChevronDown className="h-3 w-3" />
                                        View Raw JSON
                                    </CollapsibleTrigger>
                                    <CollapsibleContent>
                                        <pre className="mt-2 overflow-auto rounded-lg bg-form-ink p-3 font-mono text-xs text-form-canvas">
                                            {JSON.stringify(rawTrace, null, 2)}
                                        </pre>
                                    </CollapsibleContent>
                                </Collapsible>
                            </div>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

function UsageStat({
    label,
    value,
    description,
    valueClassName,
    icon,
}: {
    label: string;
    value: string;
    description?: string;
    valueClassName?: string;
    icon?: ReactNode;
}) {
    return (
        <div className="rounded border bg-form-surface p-3">
            <div className="flex items-center gap-1 text-xs font-medium text-form-muted">
                {icon}
                {label}
            </div>
            <div className={cn("font-mono text-sm font-semibold", valueClassName)}>{value}</div>
            {description && <div className="text-xs text-form-muted">{description}</div>}
        </div>
    );
}
