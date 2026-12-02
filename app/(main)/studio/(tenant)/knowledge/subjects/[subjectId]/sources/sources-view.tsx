import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SuggestedSources } from "./suggested-sources";
import Link from "next/link";
import type { KnowledgeWatch } from "@/lib/studio/knowledge-base";
import { backfillEta, CONVERSATION_AGENT_LABELS, conversationWindowLabel, type ConversationAgent } from "@/lib/studio/knowledge-conversations-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import { SourceButtons, SourceDialog, SourceTypeIcon } from "./source-controls";

type Labels = Record<KnowledgeWatch["source_type"], string>;

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
});
const time = (value: string | null) => value ? <time dateTime={value}>{dateFormat.format(new Date(value))}</time> : "Never";

export function SourcesView({ locationId, subjectId, subjectName, watches, labels, canEdit, discovery, checkouts, checkoutState, route }: {
  locationId: string; subjectId: string; subjectName: string; watches: KnowledgeWatch[]; labels: Labels; canEdit: boolean;
  checkouts?: Array<{ path: string; t3: boolean }>; checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
  discovery?: NonNullable<Awaited<ReturnType<typeof getKnowledgeDiscovery>>>;
}) {
  return <main className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6 md:p-8">
    <nav aria-label="Breadcrumb" className="flex flex-wrap gap-2 text-sm text-muted-foreground">
      <Link href="/studio/knowledge" className="hover:underline">Knowledge</Link>
      <span aria-hidden>/</span>
      <Link href={`/studio/knowledge/subjects/${subjectId}`} className="break-all hover:underline">{subjectName}</Link>
    </nav>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">Sources</h1>
      {canEdit && <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} checkouts={checkouts} checkoutState={checkoutState} route={route} />}
    </header>
    <SuggestedSources locationId={locationId} subjectId={subjectId} canEdit={canEdit}
      suggestions={discovery?.suggestions ?? []} references={discovery?.references} job={discovery?.job} />
    {watches.length === 0
      ? <p className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">This subject has no monitored sources yet.</p>
      : <ul className="space-y-2">
        {watches.map(watch => <li key={watch.id} className="grid gap-3 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_auto]">
          <article className="min-w-0 space-y-1.5">
            <h2 className="flex items-center gap-2 text-sm font-medium"><SourceTypeIcon type={watch.source_type} />{labels[watch.source_type]}</h2>
            <p className="break-all text-sm">{watch.target.url ?? watch.target.repoPath}</p>
            {watch.source_type === "agent_conversations" && <p className="text-sm text-muted-foreground">
              {Array.isArray(watch.target.agents) ? watch.target.agents.map(agent => CONVERSATION_AGENT_LABELS[agent as ConversationAgent] ?? agent).join(", ") : "No agents"}
              <span aria-hidden> · </span>{conversationWindowLabel(watch.target.backfillDays ?? 30)}
            </p>}
            {watch.source_type === "agent_conversations" && watch.progress && <div className="space-y-1">
              <p className="text-sm" role="status">{watch.progress.complete ? `Backfill complete · ${watch.progress.read} turns read`
                : `${watch.progress.read} of ${watch.progress.estimated ? "about " : ""}${watch.progress.total} turns read${backfillEta(watch.progress) ? ` · ${backfillEta(watch.progress)}` : ""}`}</p>
              {!watch.progress.complete && <div role="progressbar" aria-label="Backfill progress" aria-valuemin={0} aria-valuemax={watch.progress.total}
                aria-valuenow={Math.min(watch.progress.read, watch.progress.total)} className="h-1.5 max-w-xs overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary" style={{ width: `${watch.progress.total ? Math.min(100, Math.round(watch.progress.read / watch.progress.total * 100)) : 0}%` }} />
              </div>}
            </div>}
            <p className="text-sm text-muted-foreground">
              <span className="capitalize">{watch.authority}</span>
              <span aria-hidden> · </span>
              {watch.cadence_hours === 168 ? "Every 7 days" : `Every ${watch.cadence_hours} hours`}
              {!canEdit && <span>{watch.enabled ? " · Enabled" : " · Paused"}</span>}
            </p>
            {!canEdit && <p className="text-sm">{watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}</p>}
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <div className="flex gap-1.5"><dt>Last checked</dt><dd>{time(watch.last_checked_at)}</dd></div>
              <div className="flex gap-1.5"><dt>Next check</dt><dd>{watch.enabled ? time(watch.next_run_at) : "Paused"}</dd></div>
            </dl>
            {watch.last_error && <p className="text-sm text-destructive">{watch.last_error}</p>}
          </article>
          {canEdit && <SourceButtons locationId={locationId} subjectId={subjectId} watch={watch} labels={labels} checkouts={checkouts} checkoutState={checkoutState} route={route} />}
        </li>)}
      </ul>}
  </main>;
}
