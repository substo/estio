import { PageKnowledgeView } from "./page-knowledge";
import { getPageKnowledge, listCodePages } from "@/lib/studio/knowledge-code-context";
import { studioDb } from "@/lib/studio/studio-db";
import { KnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SubjectKnowledgeChat } from "./subject-knowledge-chat";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { DiscoveryMenu } from "./discovery-menu";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getStudioAccess } from "@/lib/studio/access";
import { getSubject } from "@/lib/studio/knowledge-base";
import { isKnowledgeLens, KNOWLEDGE_LENSES } from "@/lib/studio/knowledge-base-policy";
import { knowledgePage, knowledgeTopic } from "@/lib/studio/knowledge-policy";
import { getKnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { getTopicLayers } from "@/lib/studio/knowledge-synthesis";
import { listKnowledgeIntakeSources } from "@/lib/studio/knowledge-intake-data";
import { KnowledgeIntakeSources } from "../../knowledge-intake-sources";
import { RefreshKnowledgeIntake } from "../../extractions/source-subject-intake";
import { listKnowledgeUpdateCards, listSubjectTakeaways } from "@/lib/studio/knowledge-screens-data";
import { lensLabels, subjectHref, topicOptions, updatesHref } from "@/lib/studio/knowledge-screens-presenter";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgePagination, linkClass, screenClass } from "../../screen-ui";
import { getKnowledgePublicDraft } from "@/lib/studio/knowledge-public-draft";
import { PublicPageDraft } from "./public-page-draft";
import { KnowledgeBriefPanel } from "./brief";
import { SourcesSummary } from "./sources/sources-summary";
import { describeKnowledgeAnalysisRoute } from "@/lib/studio/knowledge-analysis-route";
import { getTriagePreferences } from "@/lib/studio/knowledge-triage";
import { ReviewPreferences } from "../../review-preferences";
import { BriefEditor, SubjectControl } from "./subject-controls";
import { SubjectTakeaways } from "./takeaways";
import { TopicTree } from "./topic-tree";
import { KnowledgeMap } from "./knowledge-map";
import { hasKnowledgeCodeSource, listKnowledgeFeatureAreas } from "@/lib/studio/knowledge-feature-cards";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; lens?: string; page?: string; chat?: string; code?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const activeTopic = knowledgeTopic(query.topic) ?? subject.id;
  const topic = topicOptions(subject.tree).find(({ node }) => node.id === activeTopic);
  if (!topic) notFound();
  const lens = isKnowledgeLens(query.lens) ? query.lens : undefined;
  const page = knowledgePage(query.page);
  const editable = !session.actor;
  const canChat = editable && canManageStudioAi(access);
  const [result, brief, records, conversation, scope, discovery, updates, rootBrief, checkoutState, analysisRoute, publicDraft] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, lens, page),
    getTopicLayers(locationId, activeTopic),
    listKnowledgeIntakeSources(access, { subjectId: subject.id }),
    canChat ? getAgentConversation(locationId, subjectId) : null,
    canChat ? agentRouteScope(locationId) : null,
    canChat ? getKnowledgeDiscovery(locationId, subjectId) : null,
    canChat ? listKnowledgeUpdateCards(locationId, { subjectId, status: "proposed" }) : null,
    canChat && activeTopic !== subjectId ? getTopicLayers(locationId, subjectId) : null,
    canChat ? getKnowledgeCheckoutState(locationId) : null,
    canChat ? describeKnowledgeAnalysisRoute(locationId) : null,
    canChat ? getKnowledgePublicDraft(locationId, subjectId) : null,
  ]);
  if (!result) notFound();
  const codePages = await listCodePages(studioDb, locationId, subjectId);
  const [featureAreas, hasLocalProject] = await Promise.all([
    listKnowledgeFeatureAreas(studioDb, locationId, subjectId), hasKnowledgeCodeSource(studioDb, locationId, subjectId),
  ]);
  const defaultCode = codePages.find(entry => entry.route === "/studio/knowledge") ?? codePages.find(entry => entry.kind === "page") ?? codePages[0];
  const code = query.code ?? defaultCode?.key;
  const pageKnowledge = code ? await getPageKnowledge(studioDb, locationId, code, subjectId) : null;
  const triagePrefs = canChat ? await getTriagePreferences(locationId, subject.id) : null;
  const preferenceScopes = triagePrefs?.subject ? [{ id: subject.id, label: `This subject: ${subject.name}`, prefs: triagePrefs.subject }, { id: null, label: "Whole Location", prefs: triagePrefs.location }] : undefined;

  const lenses = KNOWLEDGE_LENSES.filter(item => item === lens || subject.subject.lenses.includes(item) || subject.lensCounts[item]);
  const back = <Link href="/studio/knowledge" className={`${linkClass} inline-flex min-h-10 items-center gap-1.5 text-sm`}>
    <ArrowLeft className="size-4" aria-hidden="true" /> Subjects
  </Link>;
  const content = <div className="[container-type:inline-size] min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-semibold tracking-tight md:text-3xl">{subject.name}</h1>
          {subject.subject.is_our_business ? <Badge variant="secondary">Our business</Badge> : null}
        </div>
        {topic.path.length ? <p className="break-words text-sm text-muted-foreground">{topic.path.join(" › ")}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" className="min-h-11 gap-2"><Link href={updatesHref(subject.id)}><Inbox className="size-4" aria-hidden="true" /> Updates{subject.pendingUpdates ? <Badge variant="secondary">{subject.pendingUpdates}</Badge> : null}</Link></Button>
        {canChat && <PublicPageDraft locationId={locationId} subjectId={subjectId} initial={publicDraft} />}
        {canChat && <DiscoveryMenu locationId={locationId} subjectId={subject.id} enabled={subject.discoveryEnabled} />}
      </div>
    </header>
    <KnowledgeMap locationId={locationId} subjectId={subjectId} areas={featureAreas} hasLocalProject={hasLocalProject} canEdit={canChat} />
    <PageKnowledgeView pages={codePages} page={pageKnowledge} subjectId={subjectId} />
    <KnowledgeBriefPanel brief={brief} controls={editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
      {!brief?.pinned ? <SubjectControl locationId={locationId} topicId={activeTopic} /> : null}
      {access.role === "ADMIN" ? <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} /> : null}
    </div> : null} />
    <div className="grid min-w-0 gap-4 [@container_(min-width:52rem)]:grid-cols-[minmax(0,1fr)_16rem] [@container_(min-width:52rem)]:items-start">
      <div className="space-y-3 [@container_(min-width:52rem)]:col-start-2 [@container_(min-width:52rem)]:row-start-1">
        <TopicTree locationId={locationId} tree={subject.tree} selected={activeTopic} lens={lens} editable={editable} />
        <KnowledgeIntakeSources items={records} bySubject />
        <RefreshKnowledgeIntake active={records.some(item => item.status === "queued" || item.status === "running")} />
        <SourcesSummary locationId={locationId} subjectId={subject.id} />
        {preferenceScopes ? <ReviewPreferences locationId={locationId} scopes={preferenceScopes} /> : null}
        {editable && access.role === "ADMIN" ? <SubjectControl locationId={locationId} topicId={subject.id} business={subject.subject.is_our_business} /> : null}
      </div>
      <div className="min-w-0 space-y-4 [@container_(min-width:52rem)]:col-start-1 [@container_(min-width:52rem)]:row-start-1">
        <h2 className="text-lg font-semibold">Takeaways</h2>
        {lenses.length ? <nav className="flex flex-wrap gap-2" aria-label="Lenses">
          <Button asChild className="min-h-11" variant={lens ? "outline" : "secondary"}>
            <Link href={subjectHref(subject.id, activeTopic)} aria-current={lens ? undefined : "page"}>All lenses</Link>
          </Button>
          {lenses.map(item => <Button asChild className="min-h-11" key={item} variant={lens === item ? "secondary" : "outline"}>
            <Link href={subjectHref(subject.id, activeTopic, item)} aria-current={lens === item ? "page" : undefined}>{lensLabels[item]}</Link>
          </Button>)}
        </nav> : null}
        <SubjectTakeaways takeaways={result.takeaways} lens={lens} />
        <KnowledgePagination page={page} hasNext={result.hasNext} href={next => subjectHref(subject.id, activeTopic, lens, next)} />
      </div>
    </div>
  </div>;
  return <main className={cn(screenClass, "max-w-7xl pb-24 md:pb-24 lg:pb-7")}>
    {conversation && scope && discovery ? <KnowledgeChatPanel key={`${scope}:${subjectId}`} contextKey={`${scope}:subject:${subjectId}`}
      title="Knowledge chat" description={subject.name} initiallyOpen={query.chat === "setup"} toolbar={back}
      chat={<SubjectKnowledgeChat locationId={locationId} subjectId={subjectId} name={subject.name} appliedTurnId={subject.setupTurnId}
        turns={conversation.turns} scope={scope} discovery={discovery} updates={updates?.items ?? []} hasMoreUpdates={updates?.hasNext ?? false}
        topics={topicOptions(subject.tree).map(({ node, path }) => ({ id: node.id, label: path.join(" › ") || subject.name, path }))}
        checkoutState={checkoutState ?? undefined} route={analysisRoute} sourceLabels={WATCH_SOURCE_LABELS} preferenceScopes={preferenceScopes} brief={activeTopic === subjectId ? brief : rootBrief} canDecide={access.role === "ADMIN"} />}>
      {content}
    </KnowledgeChatPanel> : <>{back}{content}</>}
  </main>;
}
