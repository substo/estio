"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { SubjectSettingsHeading } from "./subject-settings-heading";
import { Button } from "@/components/ui/button";
import { subjectUpdatesHref } from "@/lib/studio/knowledge-update-review-policy";
import type { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { discoveryPlatforms } from "@/lib/studio/knowledge-discovery-platforms";
import { SuggestedSources } from "./suggested-sources";
import Link from "next/link";
import type { KnowledgeWatch } from "@/lib/studio/knowledge-base";
import { backfillEta, CONVERSATION_AGENT_LABELS, isLocalProjectType, LOCAL_PROJECT_LABEL, localProjectName, type ConversationAgent } from "@/lib/studio/knowledge-conversations-policy";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import type { SubjectSource } from "@/lib/studio/knowledge-subject-sources-policy";
import { SubjectSourcesList } from "./subject-sources-list";
import { SourceButtons, SourceDialog, SourceTypeIcon } from "./source-controls";
import { KnowledgeErasureControl } from "../../../../../_components/knowledge-erasure-control";
import { SourceLifecycleButton } from "./source-lifecycle";
import { knowledgePasteHref, type KnowledgePasteOriginal } from "@/lib/studio/knowledge-source-lifecycle-policy";

const noSubjectSources: SubjectSource[] = [];

type Labels = Record<KnowledgeWatch["source_type"], string>;

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
});
const time = (value: string | null) => value ? <time dateTime={value}>{dateFormat.format(new Date(value))}</time> : "Never";

export function SourcesView({ locationId, subjectId, subjectName, watches, labels, canEdit, discovery, checkouts, checkoutState, route, initialAddedId, subjectSources = noSubjectSources, pastes = [], projectPaths = [], githubRepos = {}, children }: {
  locationId: string; subjectId: string; subjectName: string; watches: KnowledgeWatch[]; labels: Labels; canEdit: boolean;
  checkouts?: Array<{ path: string; t3: boolean }>; checkoutState?: KnowledgeCheckoutState; route?: AnalysisRouteSummary | null;
  initialAddedId?: string; subjectSources?: SubjectSource[]; pastes?: KnowledgePasteOriginal[];
  projectPaths?: string[]; githubRepos?: Record<string, string>; children?: ReactNode;
  discovery?: NonNullable<Awaited<ReturnType<typeof getKnowledgeDiscovery>>>;
}) {
  const router = useRouter();
  const [unlinked, setUnlinked] = useState<string[]>([]);
  const [unlinkNotice, setUnlinkNotice] = useState("");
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

  useEffect(() => {
    setUnlinked(previous => previous.filter(id => subjectSources.some(source => source.id === id)));
  }, [subjectSources]);

  const orderedWatches = addedWatch ? [addedWatch, ...watches.filter(watch => watch.id !== addedId)] : watches;
  const monitoredProjects = new Set(watches.filter(watch => (isLocalProjectType(watch.source_type) || watch.source_type === "repository_docs")).map(watch => watch.target.repoPath));
  const otherProjects = projectPaths.filter(path => !monitoredProjects.has(path));
  const references = discovery?.references ?? [];
  const removedLibrarySources = subjectSources.filter(source => source.kind === "library_item" && source.detached);
  const remainingSources = subjectSources.filter(source => !unlinked.includes(source.id) && !removedLibrarySources.includes(source));
  const unwatchedSources = remainingSources.filter(source => source.watchId === null);
  return <main className="knowledge-form studio-visual mx-auto w-full min-w-0 max-w-5xl space-y-4 p-4 sm:p-6 md:p-8">
    <SubjectSettingsHeading subjectId={subjectId} subjectName={subjectName} />
    <section aria-labelledby="accepted-sources" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="accepted-sources" tabIndex={-1} className="font-semibold">Accepted sources</h2>
        {canEdit && <SourceDialog locationId={locationId} subjectId={subjectId} labels={labels} checkouts={checkouts}
          checkoutState={checkoutState} route={route} onSourceAdded={setAddedId} />}
      </div>
      {otherProjects.length > 0 && <ul className="space-y-2">{otherProjects.map(path => <li key={path} className="space-y-1 rounded-lg border bg-card p-4">
        <p className="flex items-start gap-2 text-sm font-medium"><SourceTypeIcon type="agent_conversations" />
          <span className="[overflow-wrap:anywhere]">{localProjectName(path)}</span>
        </p>
        <p className="text-sm text-muted-foreground">{LOCAL_PROJECT_LABEL} <ProjectRepository repo={githubRepos[path]} /></p>
      </li>)}</ul>}
      <SubjectSourcesList sources={remainingSources} controls={canEdit ? {
        locationId, subjectId, onUnlinked: id => {
          setUnlinked(previous => [...previous, id]);
          setUnlinkNotice("Library item unlinked.");
        },
      } : undefined} />
      <p role="status" className="sr-only">{unlinkNotice}</p>
      {pastes.length > 0 && <section aria-labelledby="pasted-originals" className="space-y-2">
        <h3 id="pasted-originals" className="text-sm font-medium">Pasted originals</h3>
        <ul className="space-y-2">{pastes.map(paste => <li key={paste.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
          <div className="min-w-0 text-sm">
            {paste.canOpen ? <Link className="break-words font-medium text-primary hover:underline" href={knowledgePasteHref(subjectId, paste.id)}>
              {paste.name}
            </Link> : <p className="break-words font-medium">{paste.name}</p>}
            {paste.detached && <p className="text-muted-foreground">Removed from subject</p>}
          </div>
          {canEdit && <div className="flex flex-wrap gap-2">
            {([paste.detached ? "reattach" : "detach", "bin", "forever"] as const).map(action =>
              <SourceLifecycleButton key={action} locationId={locationId} subjectId={subjectId} sourceId={paste.id} target="paste"
                name={paste.name} action={action} focusAfter="accepted-sources" />)}
            <KnowledgeErasureControl locationId={locationId} kind="paste" originalId={paste.id} name={paste.name} />
          </div>}
        </li>)}</ul>
      </section>}

      {references.length > 0 && <ul className="space-y-2">{references.map(source => <li key={source.id} className="space-y-1 rounded-lg border bg-card p-4">
        <a className="text-sm font-medium text-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline" href={source.url}
          target="_blank" rel="noreferrer">{source.title}</a>
        <p className="text-sm text-muted-foreground">{discoveryPlatforms[source.platform].kind}</p>
      </li>)}</ul>}
      {watches.length === 0 && otherProjects.length === 0 && references.length === 0 && unwatchedSources.length === 0 && pastes.length === 0
        ? <p className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">This subject has no accepted sources yet.</p>
        : watches.length > 0 && <ul className="space-y-2">
          {orderedWatches.map(watch => {
            const highlighted = watch.id === addedId;
            const local = isLocalProjectType(watch.source_type) || watch.source_type === "repository_docs";
            const target = watch.target.url ?? watch.target.repoPath;
            const platform = watch.source_platform;
            const kind = platform && Object.hasOwn(discoveryPlatforms, platform) ? discoveryPlatforms[platform as keyof typeof discoveryPlatforms].kind : null;
            const label = local ? LOCAL_PROJECT_LABEL : watch.source_type === "youtube_channel" || watch.source_type === "rss" ? labels[watch.source_type] : kind ?? labels[watch.source_type];
            const name = local ? localProjectName(watch.target.repoPath) : watch.source_name || target || labels[watch.source_type];
            const proposals = watch.proposal_count ?? 0;
            const firstCheck = !watch.last_checked_at && !watch.last_error;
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
                <h3 ref={highlighted ? addedHeading : undefined} tabIndex={highlighted ? -1 : undefined}
                  aria-describedby={highlighted ? `source-added-${watch.id}` : undefined}
                  className="flex items-start gap-2 rounded-sm text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
                  <SourceTypeIcon type={watch.source_type} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                </h3>
                <p className="text-sm text-muted-foreground">{label} {local && <ProjectRepository repo={githubRepos[watch.target.repoPath ?? ""]} />}</p>
                {target && target !== name && <p title={target} className="line-clamp-2 min-w-0 text-sm [overflow-wrap:anywhere]">{target}</p>}
                <div role="status" aria-atomic="true">{checkStatus && <p className="text-sm font-medium">{checkStatus}</p>}</div>
                {watch.source_type === "agent_conversations" && <p className="text-sm text-muted-foreground">
                  {Array.isArray(watch.target.agents) ? watch.target.agents.map(agent => CONVERSATION_AGENT_LABELS[agent as ConversationAgent] ?? agent).join(", ") : "No agents"}
                  <span aria-hidden> · </span>{String(watch.target.branch || "Checkout’s current branch")}
                  {watch.target.includeCommits === true && " · Commit history included"}
                </p>}
                {watch.source_type === "agent_conversations" && <div role="status" aria-atomic="true">
                  {progress && <p className="text-sm">{progress.complete ? `Backfill complete · ${progress.read} turns read`
                    : `${progress.read} of ${progress.estimated ? "about " : ""}${progress.total} turns read${eta ? ` · ${eta}` : ""}`}</p>}
                </div>}
                {progress && !progress.complete && progress.total > 0 && <div role="progressbar" aria-label="Backfill progress" aria-valuemin={0} aria-valuemax={progress.total}
                  aria-valuenow={Math.min(progress.read, progress.total)} className="h-1.5 max-w-xs overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${Math.min(100, Math.round(progress.read / progress.total * 100))}%` }} />
                </div>}
                <p className="text-sm text-muted-foreground">
                  <span className="capitalize">{watch.authority}</span>
                  <span aria-hidden> · </span>
                  {watch.cadence_hours === 168 ? "Every 7 days" : `Every ${watch.cadence_hours} hours`}
                  <span>{watch.detached ? " · Removed from subject" : watch.enabled ? " · On" : " · Off"}</span>
                </p>
                {!canEdit && <p className="text-sm">Approval · {watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}</p>}
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <div className="flex gap-1.5"><dt>Last checked</dt><dd>{time(watch.last_checked_at)}</dd></div>
                  {watch.enabled && <div className="flex gap-1.5"><dt>Next check</dt><dd>{time(watch.next_run_at)}</dd></div>}
                </dl>
                {watch.last_error && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{watch.last_error}</p>}
                <div aria-live="polite" aria-atomic="true" className="text-sm">
                  {proposals > 0 && <Button asChild size="sm" className="min-h-10">
                    <Link href={subjectUpdatesHref(subjectId)} title="View updates for this subject">
                      {proposals === 1 ? "1 proposal ready" : `${proposals} proposals ready`} — Review
                    </Link>
                  </Button>}
                </div>
              </div>
              {canEdit && <div className="space-y-1">
                <SourceButtons locationId={locationId} subjectId={subjectId} watch={watch} labels={labels} checkouts={checkouts} checkoutState={checkoutState} route={route} />
                <KnowledgeErasureControl locationId={locationId} kind="watch" originalId={watch.id} name={name} />
              </div>}
            </li>;
          })}
        </ul>}
    </section>
    {canEdit && removedLibrarySources.length > 0 && <details className="space-y-2 text-sm">
      <summary className="cursor-pointer font-medium">Unlinked Library items</summary>
      <SubjectSourcesList sources={removedLibrarySources} controls={{ locationId, subjectId }} />
    </details>}
    {children}
    <SuggestedSources locationId={locationId} subjectId={subjectId} canEdit={canEdit}
      suggestions={discovery?.suggestions ?? []} job={discovery?.job} />
  </main>;
}

function ProjectRepository({ repo }: { repo?: string }) {
  if (!repo) return null;
  return <>· <a href={`https://github.com/${repo}`} target="_blank" rel="noreferrer"
    className="text-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline">{repo}</a></>;
}
