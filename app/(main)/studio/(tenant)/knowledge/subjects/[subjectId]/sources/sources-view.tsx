"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { updatesHref } from "@/lib/studio/knowledge-screens-presenter";
import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SuggestedSources } from "./suggested-sources";
import Link from "next/link";
import type { KnowledgeWatch } from "@/lib/studio/knowledge-base";
import { codeBackfillLabel, formatVerified } from "@/lib/studio/knowledge-code-policy";
import { backfillEta, CONVERSATION_AGENT_LABELS, conversationWindowLabel, isLocalProjectType, LOCAL_PROJECT_LABEL, localProjectName, type ConversationAgent } from "@/lib/studio/knowledge-conversations-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import { SourceButtons, SourceDialog, SourceTypeIcon } from "./source-controls";

type Labels = Record<KnowledgeWatch["source_type"], string>;

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
});
const time = (value: string | null) => value ? <time dateTime={value}>{dateFormat.format(new Date(value))}</time> : "Never";

export function SourcesView({ locationId, subjectId, subjectName, watches, labels, canEdit, discovery, checkouts, checkoutState, route, initialAddedId }: {
  locationId: string; subjectId: string; subjectName: string; watches: KnowledgeWatch[]; labels: Labels; canEdit: boolean;
  checkouts?: Array<{ path: string; t3: boolean }>; checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
  initialAddedId?: string;
  discovery?: NonNullable<Awaited<ReturnType<typeof getKnowledgeDiscovery>>>;
}) {
  const router = useRouter();
  const [addedId, setAddedId] = useState(initialAddedId);
  const addedHeading = useRef<HTMLHeadingElement>(null);
  const addedWatch = watches.find(watch => watch.id === addedId);
  const focusedId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!addedWatch || focusedId.current === addedWatch.id) return;
    addedHeading.current?.focus();
    focusedId.current = addedWatch.id;
  }, [addedWatch]);

  // Checks and curation complete asynchronously. Refresh during active checks and
  // for a short window afterwards, when extraction and proposal creation can still be underway.
  useEffect(() => {
    const shouldRefresh = () => document.visibilityState === "visible" && watches.some(watch => {
      if (!watch.enabled) return false;
      const recent = watch.last_checked_at ?? watch.next_run_at;
      return watch.check_status || Math.abs(Date.now() - new Date(recent).getTime()) < 10 * 60_000;
    });
    const timer = setInterval(() => { if (shouldRefresh()) router.refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [router, watches]);

  const orderedWatches = addedWatch ? [addedWatch, ...watches.filter(watch => watch.id !== addedId)] : watches;
  return <main className="mx-auto w-full min-w-0 max-w-5xl space-y-4 p-4 sm:p-6 md:p-8">
    <nav aria-label="Breadcrumb" className="flex flex-wrap gap-2 text-sm text-muted-foreground">
      <Link href="/studio/knowledge" className="hover:underline">Knowledge</Link>
      <span aria-hidden>/</span>
      <Link href={`/studio/knowledge/subjects/${subjectId}`} className="min-w-0 [overflow-wrap:anywhere] hover:underline">{subjectName}</Link>
    </nav>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">Sources</h1>
      {canEdit && <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} checkouts={checkouts} checkoutState={checkoutState} route={route} onSourceAdded={setAddedId} />}
    </header>
    {watches.length === 0
      ? <p className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">This subject has no monitored sources yet.</p>
      : <ul className="space-y-2">
        {orderedWatches.map(watch => {
          const highlighted = watch.id === addedId;
          const target = watch.target.url ?? watch.target.repoPath;
          const proposals = watch.proposal_count ?? 0;
          const firstCheck = !watch.last_checked_at && !watch.last_error;
          const code = watch.source_type === "code_changes";
          const progress = watch.progress;
          const eta = backfillEta(progress);
          const checkName = watch.quick_test_pending ? "Quick test" : firstCheck ? "First check" : "Check";
          const checkStatus = watch.enabled && (watch.check_status
            ? `${checkName} ${watch.check_status}`
            : firstCheck ? "First check queued" : "");
          return <li key={watch.id} className={cn("grid min-w-0 grid-cols-1 gap-4 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,17rem)]",
            highlighted && "border-primary/50 bg-muted/25")}>
            <div className="min-w-0 space-y-2">
              {highlighted && <p id={`source-added-${watch.id}`} className="text-xs font-medium text-muted-foreground">Source added</p>}
              <h2 ref={highlighted ? addedHeading : undefined} tabIndex={highlighted ? -1 : undefined}
                aria-describedby={highlighted ? `source-added-${watch.id}` : undefined}
                className="flex items-start gap-2 rounded-sm text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
                <SourceTypeIcon type={watch.source_type} />
                {isLocalProjectType(watch.source_type)
                  ? <span className="min-w-0 [overflow-wrap:anywhere]">{LOCAL_PROJECT_LABEL} · {localProjectName(watch.target.repoPath)}
                    <span className="block text-xs font-normal text-muted-foreground">{labels[watch.source_type]}</span></span>
                  : labels[watch.source_type]}
              </h2>
              <p title={target} className="line-clamp-2 min-w-0 text-sm [overflow-wrap:anywhere]">{target}</p>
              <div role="status" aria-atomic="true">{checkStatus && <p className="text-sm font-medium">{checkStatus}</p>}</div>
              {watch.source_type === "agent_conversations" && <p className="text-sm text-muted-foreground">
                {Array.isArray(watch.target.agents) ? watch.target.agents.map(agent => CONVERSATION_AGENT_LABELS[agent as ConversationAgent] ?? agent).join(", ") : "No agents"}
                <span aria-hidden> · </span>{conversationWindowLabel(watch.target.backfillDays ?? 30)}
              </p>}
              {watch.source_type === "agent_conversations" && <div role="status" aria-atomic="true">
                {progress && <p className="text-sm">{progress.complete ? `Backfill complete · ${progress.read} turns read`
                  : `${progress.read} of ${progress.estimated ? "about " : ""}${progress.total} turns read${eta ? ` · ${eta}` : ""}`}</p>}
              </div>}
              {code && <div className="space-y-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                <p>{String(watch.target.ref)} · {codeBackfillLabel(watch.target.backfill)}</p>
                {progress && <p role="status">{progress.complete ? "Code map up to date" : `${progress.read} of ${progress.total} pages and API routes checked`}</p>}
                {progress && !progress.complete && typeof progress.totalCommits === "number" && <p>{progress.commitsRead ?? 0} of {progress.totalCommits} commits read</p>}
                <p>{formatVerified(watch.verified?.sha, watch.verified?.date)}</p>
              </div>}
              {progress && !progress.complete && progress.total > 0 && <div role="progressbar" aria-label="Backfill progress" aria-valuemin={0} aria-valuemax={progress.total}
                aria-valuenow={Math.min(progress.read, progress.total)} className="h-1.5 max-w-xs overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary" style={{ width: `${Math.min(100, Math.round(progress.read / progress.total * 100))}%` }} />
              </div>}
              <p className="text-sm text-muted-foreground">
                <span className="capitalize">{watch.authority}</span>
                <span aria-hidden> · </span>
                {watch.cadence_hours === 168 ? "Every 7 days" : `Every ${watch.cadence_hours} hours`}
                {!canEdit && <span>{watch.enabled ? " · Enabled" : " · Paused"}</span>}
              </p>
              {!canEdit && <p className="text-sm">Approval · {watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}</p>}
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <div className="flex gap-1.5"><dt>Last checked</dt><dd>{time(watch.last_checked_at)}</dd></div>
                {watch.enabled && <div className="flex gap-1.5"><dt>Next check</dt><dd>{time(watch.next_run_at)}</dd></div>}
              </dl>
              {watch.last_error && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{watch.last_error}</p>}
              <div aria-live="polite" aria-atomic="true" className="text-sm">
                {proposals > 0 && <Button asChild size="sm" className="min-h-10">
                  <Link href={updatesHref(subjectId)} title="View updates for this subject">
                    {proposals === 1 ? "1 proposal ready" : `${proposals} proposals ready`} — Review
                  </Link>
                </Button>}
              </div>
            </div>
            {canEdit && <SourceButtons locationId={locationId} subjectId={subjectId} watch={watch} labels={labels} checkouts={checkouts} checkoutState={checkoutState} route={route} />}
          </li>;
        })}
      </ul>}
    <SuggestedSources locationId={locationId} subjectId={subjectId} canEdit={canEdit}
      suggestions={discovery?.suggestions ?? []} references={discovery?.references} job={discovery?.job} />
  </main>;
}
