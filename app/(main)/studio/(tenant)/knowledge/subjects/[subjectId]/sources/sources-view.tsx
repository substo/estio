import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SuggestedSources } from "./suggested-sources";
import Link from "next/link";
import type { KnowledgeWatch } from "@/lib/studio/knowledge-base";
import { CONVERSATION_AGENT_LABELS, type ConversationAgent } from "@/lib/studio/knowledge-conversations-policy";
import { SourceButtons, SourceDialog, SourceTypeIcon } from "./source-controls";

type Labels = Record<KnowledgeWatch["source_type"], string>;

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
});
const time = (value: string | null) => value ? <time dateTime={value}>{dateFormat.format(new Date(value))}</time> : "Never";

export function SourcesView({ locationId, subjectId, subjectName, watches, labels, canEdit, discovery, checkouts }: {
  locationId: string; subjectId: string; subjectName: string; watches: KnowledgeWatch[]; labels: Labels; canEdit: boolean;
  checkouts?: Array<{ path: string; t3: boolean }>;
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
      {canEdit && <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} checkouts={checkouts} />}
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
              <span aria-hidden> · </span>Last {Number(watch.target.backfillDays ?? 30)} days
            </p>}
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
          {canEdit && <SourceButtons locationId={locationId} subjectId={subjectId} watch={watch} labels={labels} checkouts={checkouts} />}
        </li>)}
      </ul>}
  </main>;
}
