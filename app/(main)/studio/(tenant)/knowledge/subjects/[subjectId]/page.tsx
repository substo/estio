import { KnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SubjectKnowledgeChat } from "./subject-knowledge-chat";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { DiscoveryMenu } from "./discovery-menu";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getStudioAccess } from "@/lib/studio/access";
import { getSubject } from "@/lib/studio/knowledge-base";
import { isKnowledgeLens, normalizeKnowledgeCategory } from "@/lib/studio/knowledge-base-policy";
import { knowledgePage, knowledgeTopic } from "@/lib/studio/knowledge-policy";
import { getKnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { getTopicLayers } from "@/lib/studio/knowledge-synthesis";
import { listKnowledgeIntakeSources } from "@/lib/studio/knowledge-intake-data";
import { KnowledgeIntakeSources } from "../../knowledge-intake-sources";
import { RefreshKnowledgeIntake } from "../../extractions/source-subject-intake";
import { listKnowledgeUpdateCards, listSubjectTakeaways } from "@/lib/studio/knowledge-screens-data";
import { lensLabels, subjectHref, topicOptions } from "@/lib/studio/knowledge-screens-presenter";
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
import { readLearnProject } from "@/lib/studio/knowledge-learn-project";
import { studioDb } from "@/lib/studio/studio-db";
import { LearnAreaCard, LearnCoreIdea, LearnProjectControl, LearnUpdatesButton } from "./learn-project";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; category?: string; lens?: string; page?: string; chat?: string; learn?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const activeTopic = knowledgeTopic(query.topic) ?? subject.id;
  const topic = topicOptions(subject.tree).find(({ node }) => node.id === activeTopic);
  if (!topic) notFound();
  const category = normalizeKnowledgeCategory(query.category)?.toLowerCase()
    ?? (isKnowledgeLens(query.lens) ? lensLabels[query.lens].toLowerCase() : undefined);
  const page = knowledgePage(query.page);
  const editable = !session.actor;
  const canChat = editable && canManageStudioAi(access);
  const [result, brief, records, conversation, scope, discovery, updates, rootBrief, checkoutState, analysisRoute, publicDraft, learnProject, learnRoute] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, category, page),
    getTopicLayers(locationId, activeTopic),
    listKnowledgeIntakeSources(access, { subjectId: subject.id }),
    canChat ? getAgentConversation(locationId, subjectId) : null,
    canChat ? agentRouteScope(locationId) : null,
    canChat ? getKnowledgeDiscovery(locationId, subjectId) : null,
    canChat ? listKnowledgeUpdateCards(locationId, { subjectId, status: "proposed" }) : null,
    canChat && activeTopic !== subjectId ? getTopicLayers(locationId, subjectId) : null,
    canChat ? getKnowledgeCheckoutState(locationId) : null,
    canChat ? describeKnowledgeAnalysisRoute(locationId, true) : null,
    canChat ? getKnowledgePublicDraft(locationId, subjectId) : null,
    readLearnProject(studioDb, access, subjectId, canChat),
    canChat ? describeKnowledgeAnalysisRoute(locationId, "learn") : null,
  ]);
  if (!result) notFound();
  const triagePrefs = canChat ? await getTriagePreferences(locationId, subject.id) : null;
  const preferenceScopes = triagePrefs?.subject ? [{ id: subject.id, label: `This subject: ${subject.name}`, prefs: triagePrefs.subject }, { id: null, label: "Whole Location", prefs: triagePrefs.location }] : undefined;

  const area = learnProject?.areas.find(item => item.topicId === activeTopic);
  const selectedCategory = result.categories.find(item => item.key === category);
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
        <LearnUpdatesButton subjectId={subjectId} updates={subject.pendingUpdates} questions={learnProject?.pendingQuestions ?? 0} />
        {canChat && learnRoute && <LearnProjectControl locationId={locationId} subjectId={subjectId} project={learnProject}
          checkoutState={checkoutState ?? undefined} route={learnRoute} initiallyOpen={query.learn === "1"} />}
        {canChat && <PublicPageDraft locationId={locationId} subjectId={subjectId} initial={publicDraft} />}
        {canChat && <DiscoveryMenu locationId={locationId} subjectId={subject.id} enabled={subject.discoveryEnabled} />}
      </div>
    </header>
    <div className="grid min-w-0 gap-4 [@container_(min-width:38rem)]:grid-cols-[minmax(11rem,15rem)_minmax(0,1fr)] [@container_(min-width:38rem)]:items-start">
      <div className="min-w-0 [@container_(min-width:38rem)]:sticky [@container_(min-width:38rem)]:top-4">
        <TopicTree locationId={locationId} tree={subject.tree} selected={activeTopic} editable={editable} />
      </div>
      <div className="min-w-0 space-y-4">
        {topic.node.kind === "page" && topic.node.route ? <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <FileText className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="[overflow-wrap:anywhere]">Find it: <span className="font-medium text-foreground">{topic.node.route}</span></span>
        </p> : null}
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Takeaways</h2>
          <a href="#knowledge-summary" className={`${linkClass} text-sm`}>Read summary</a>
        </div>
        {result.categories.length || category ? <nav className="flex flex-wrap gap-2" aria-label="Takeaway categories">
          {result.categories.map(item => <Button asChild className="min-h-11 gap-1.5 whitespace-normal text-left" key={item.key}
            variant={category === item.key ? "secondary" : "outline"}>
            <Link href={subjectHref(subject.id, activeTopic, undefined, 0, category === item.key ? undefined : item.key)}
              aria-current={category === item.key ? "true" : undefined}
              aria-label={category === item.key ? `Clear ${item.label} filter, ${item.count} takeaways` : undefined}>
              {item.label} <span className="text-muted-foreground">{item.count}</span>{category === item.key ? <span aria-hidden="true">×</span> : null}
            </Link>
          </Button>)}
          {category && !selectedCategory ? <Button asChild className="min-h-11" variant="outline">
            <Link href={subjectHref(subject.id, activeTopic)}>Clear filter</Link>
          </Button> : null}
        </nav> : null}
        <SubjectTakeaways takeaways={result.takeaways} category={selectedCategory?.label ?? category} />
        <KnowledgePagination page={page} hasNext={result.hasNext} href={next => subjectHref(subject.id, activeTopic, undefined, next, category)} />
        {area ? <LearnAreaCard area={area} /> : activeTopic === subjectId && learnProject?.core && <LearnCoreIdea project={learnProject} />}
        <KnowledgeBriefPanel brief={brief} controls={editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
          {!brief?.pinned ? <SubjectControl locationId={locationId} topicId={activeTopic} /> : null}
          {access.role === "ADMIN" ? <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} /> : null}
        </div> : null} />
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <SourcesSummary locationId={locationId} subjectId={subject.id} />
      <KnowledgeIntakeSources items={records} bySubject />
      <RefreshKnowledgeIntake active={records.some(item => item.status === "queued" || item.status === "running")} />
      {preferenceScopes ? <ReviewPreferences locationId={locationId} scopes={preferenceScopes} /> : null}
      {editable && access.role === "ADMIN" ? <SubjectControl locationId={locationId} topicId={subject.id} business={subject.subject.is_our_business} /> : null}
    </div>
  </div>;
  return <main className={cn(screenClass, "max-w-7xl pb-24 md:pb-24 lg:pb-7")}>
    {conversation && scope && discovery ? <KnowledgeChatPanel key={`${scope}:${subjectId}`} contextKey={`${scope}:subject:${subjectId}`}
      title="Knowledge chat" description={subject.name} initiallyOpen={query.chat === "setup"} toolbar={back}
      chat={<SubjectKnowledgeChat locationId={locationId} subjectId={subjectId} name={subject.name} appliedTurnId={subject.setupTurnId}
        turns={conversation.turns} scope={scope} discovery={discovery} updates={updates?.items ?? []} hasMoreUpdates={updates?.hasNext ?? false}
        topics={topicOptions(subject.tree).map(({ node, path }) => ({ id: node.id, label: path.join(" › ") || subject.name, path }))}
        checkoutState={checkoutState ?? undefined} route={analysisRoute} learnProject={learnProject} sourceLabels={WATCH_SOURCE_LABELS} preferenceScopes={preferenceScopes} brief={activeTopic === subjectId ? brief : rootBrief} canDecide={access.role === "ADMIN"} />}>
      {content}
    </KnowledgeChatPanel> : <>{back}{content}</>}
  </main>;
}
