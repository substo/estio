import { KnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { agentRouteScope, getAgentConversation } from "@/lib/studio/agent";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { SubjectKnowledgeChat } from "./subject-knowledge-chat";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { DiscoveryMenu } from "./discovery-menu";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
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
import { lensLabels, presentKnowledgeStatement, subjectHref, topicOptions } from "@/lib/studio/knowledge-screens-presenter";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgePagination } from "../../screen-ui";
import { getKnowledgePublicDraft } from "@/lib/studio/knowledge-public-draft";
import { PublicPageDraft } from "./public-page-draft";
import { KnowledgeBriefPanel } from "./brief";
import { SourcesSummary } from "./sources/sources-summary";
import { describeKnowledgeAnalysisRoute } from "@/lib/studio/knowledge-analysis-route";
import { getTriagePreferences } from "@/lib/studio/knowledge-triage";
import { ReviewPreferences } from "../../review-preferences";
import { BriefEditor, SubjectControl } from "./subject-controls";
import { SubjectOutline, type OutlineTopic } from "./subject-outline";
import { splitSentences } from "@/lib/studio/source-highlights";
import { TopicTree } from "./topic-tree";
import { readLearnProject, readOpenTopicQuestions } from "@/lib/studio/knowledge-learn-project";
import { studioDb } from "@/lib/studio/studio-db";
import { LearnProjectControl, LearnUpdatesButton, QuestionCard } from "./learn-project";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; category?: string; lens?: string; page?: string; chat?: string; learn?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const allTopics = query.topic === "all";
  const activeTopic = knowledgeTopic(query.topic) ?? subject.id;
  const options = topicOptions(subject.tree);
  const topic = options.find(({ node }) => node.id === activeTopic);
  const topicParam = allTopics ? "all" : activeTopic;
  if (!topic) notFound();
  const category = normalizeKnowledgeCategory(query.category)?.toLowerCase()
    ?? (isKnowledgeLens(query.lens) ? lensLabels[query.lens].toLowerCase() : undefined);
  const page = knowledgePage(query.page);
  const editable = !session.actor;
  const canChat = editable && canManageStudioAi(access);
  const [result, brief, records, conversation, scope, discovery, updates, rootBrief, checkoutState, analysisRoute, publicDraft, learnProject, learnRoute, topicQuestions] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, category, page, allTopics),
    getTopicLayers(locationId, activeTopic),
    listKnowledgeIntakeSources(access, { subjectId: subject.id }),
    canChat ? getAgentConversation(locationId, subjectId) : null,
    canChat ? agentRouteScope(locationId) : null,
    canChat ? getKnowledgeDiscovery(locationId, subjectId) : null,
    canChat ? listKnowledgeUpdateCards(locationId, { subjectId, status: "proposed" }) : null,
    activeTopic !== subjectId ? getTopicLayers(locationId, subjectId) : null,
    canChat ? getKnowledgeCheckoutState(locationId) : null,
    canChat ? describeKnowledgeAnalysisRoute(locationId, true) : null,
    canChat ? getKnowledgePublicDraft(locationId, subjectId) : null,
    readLearnProject(studioDb, access, subjectId, canChat),
    canChat ? describeKnowledgeAnalysisRoute(locationId, "learn") : null,
    canChat && !allTopics ? readOpenTopicQuestions(studioDb, locationId, subjectId, activeTopic) : [],
  ]);
  if (!result) notFound();
  const triagePrefs = canChat ? await getTriagePreferences(locationId, subject.id) : null;
  const preferenceScopes = triagePrefs?.subject ? [{ id: subject.id, label: `This subject: ${subject.name}`, prefs: triagePrefs.subject }, { id: null, label: "Whole Location", prefs: triagePrefs.location }] : undefined;

  const selectedCategory = result.categories.find(item => item.key === category);
  const overview = activeTopic === subjectId ? brief : null;
  const savedAreas = new Map(learnProject?.areas.map(item => [item.topicId, item]));
  const takeawaysByTopic = new Map<string, typeof result.takeaways>();
  for (const takeaway of result.takeaways) {
    const group = takeawaysByTopic.get(takeaway.topicId) ?? [];
    group.push(takeaway);
    takeawaysByTopic.set(takeaway.topicId, group);
  }
  const outlines: OutlineTopic[] = options.filter(({ node }) => allTopics
    ? takeawaysByTopic.has(node.id) || !category && node.id !== subjectId
    : node.id === activeTopic).map(({ node, path }) => {
    const area = savedAreas.get(node.id);
    const card = area?.result.card;
    const verified = !!card && !area?.stale && !area?.result.partial;
    const takeaways = takeawaysByTopic.get(node.id) ?? [];
    const summary = card?.summary.text ?? (node.id === activeTopic && activeTopic !== subjectId ? brief?.summary : undefined);
    return {
      id: node.id, name: path.join(" › ") || "Overview", route: node.route, kind: node.kind, href: subjectHref(subjectId, node.id),
      headline: card?.headline.text ?? (node.id === activeTopic && activeTopic !== subjectId ? brief?.headline : undefined)
        ?? (allTopics && takeaways[0] ? splitSentences(takeaways[0].statement)[0] : undefined),
      bullets: summary ? splitSentences(summary).slice(0, 5) : [],
      status: area ? verified ? "Verified" : "Unconfirmed" : undefined,
      sections: [
        ...(!category ? (card?.steps ?? []).map((step, index) => ({
          id: `step:${index}`, text: step.text, references: step.citations,
          status: verified ? "Verified" as const : "Unconfirmed" as const,
        })).map(section => ({ ...section, id: `${node.id}/${section.id}` })) : []),
        ...takeaways.map(item => ({
          id: item.id, text: presentKnowledgeStatement(item.statement), evidence: item.evidence,
          status: item.unconfirmed || item.codeVerification && item.codeVerification.state !== "verified" ? "Unconfirmed" as const
            : item.codeVerification?.state === "verified" ? "Verified" as const : undefined,
          href: `/studio/knowledge/${item.id}#citations`,
        })),
        ...(!category ? (card?.openItems ?? []).map((item, index) => ({
          id: `${node.id}/open:${index}`, text: item.statement,
          status: item.planned ? "Planned" as const : "Unconfirmed" as const,
        })) : []),
      ],
    };
  });
  const overviewBullets = !learnProject?.core && overview?.summary ? splitSentences(overview.summary).slice(0, 5) : [];
  const heading = <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <Link href="/studio/knowledge" className="inline-flex items-center gap-1 text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)] hover:underline">
      <ArrowLeft className="size-3.5" aria-hidden="true" /> Subjects
    </Link>
    <h1 className="min-w-0">{subject.name}</h1>
    {subject.subject.is_our_business && <span className="studio-chip">Our business</span>}
  </div>;
  const actions = <>
    <LearnUpdatesButton subjectId={subjectId} updates={subject.pendingUpdates} />
    {canChat && learnRoute && <LearnProjectControl locationId={locationId} subjectId={subjectId} project={learnProject}
      checkoutState={checkoutState ?? undefined} route={learnRoute} initiallyOpen={query.learn === "1"} />}
    {canChat && <PublicPageDraft locationId={locationId} subjectId={subjectId} initial={publicDraft} />}
    {canChat && <DiscoveryMenu locationId={locationId} subjectId={subject.id} enabled={subject.discoveryEnabled} />}
  </>;
  const fullBrief = !allTopics && (brief || editable) ? <KnowledgeBriefPanel embedded brief={brief}
    controls={editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
      {!brief?.pinned && <SubjectControl locationId={locationId} topicId={activeTopic} />}
      {access.role === "ADMIN" && <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} />}
    </div> : null} /> : null;
  const content = <div className="knowledge-subject-grid">
    <div className="knowledge-subject-body">
      <TopicTree locationId={locationId} tree={{ ...subject.tree, ...learnProject?.structure }} selected={topicParam} editable={editable} />
      <SubjectOutline subjectName={subject.name} core={learnProject?.core} headline={overview?.headline} overviewBullets={overviewBullets}
        topics={outlines} all={allTopics} overviewId={activeTopic === subjectId ? subjectId : undefined}
        fullBrief={fullBrief} pageLabel={learnProject?.structure?.pageLabel ?? subject.tree.pageLabel}
        aspectLabel={learnProject?.structure?.aspectLabel ?? subject.tree.aspectLabel} emptyFilter={selectedCategory?.label ?? category}
        questions={topicQuestions.length > 0 ? <div className="space-y-2">
          {topicQuestions.map(question => <QuestionCard key={question.id} question={question} locationId={locationId} subjectId={subjectId} />)}
        </div> : null}
        questionCount={topicQuestions.length}
        filter={result.categories.length || category ? <nav className="flex flex-wrap gap-1.5" aria-label="Takeaway categories">
          {result.categories.map(item => <Link className="studio-chip" key={item.key}
            href={subjectHref(subject.id, topicParam, undefined, 0, category === item.key ? undefined : item.key)}
            aria-current={category === item.key ? "true" : undefined}
            aria-label={category === item.key ? `Clear ${item.label} filter, ${item.count} takeaways` : undefined}>
            {item.label} <span>{item.count}</span>{category === item.key ? <span aria-hidden="true">×</span> : null}
          </Link>)}
          {category && !selectedCategory && <Link className="studio-chip" href={subjectHref(subject.id, topicParam)}>Clear filter</Link>}
        </nav> : null}
        footer={<KnowledgePagination page={page} hasNext={result.hasNext} href={next => subjectHref(subject.id, topicParam, undefined, next, category)} />} />
    </div>
    <div className="grid gap-3 border-t border-[var(--studio-line)] p-4 sm:grid-cols-2 md:p-6">
      <SourcesSummary locationId={locationId} subjectId={subject.id} />
      <KnowledgeIntakeSources items={records} bySubject />
      <RefreshKnowledgeIntake active={records.some(item => item.status === "queued" || item.status === "running")} />
      {preferenceScopes ? <ReviewPreferences locationId={locationId} scopes={preferenceScopes} /> : null}
      {editable && access.role === "ADMIN" ? <SubjectControl locationId={locationId} topicId={subject.id} business={subject.subject.is_our_business} /> : null}
    </div>
  </div>;
  return <main className="studio-visual knowledge-subject">
    {conversation && scope && discovery ? <KnowledgeChatPanel key={`${scope}:${subjectId}`} contextKey={`${scope}:subject:${subjectId}`}
      description={subject.name} initialFocus={!allTopics ? { topicId: activeTopic, label: topic.path.join(" › ") || "Overview" } : undefined} initiallyOpen={query.chat === "setup"} toolbar={heading} subjectActions={actions}
      chat={<SubjectKnowledgeChat locationId={locationId} subjectId={subjectId} name={subject.name} appliedTurnId={subject.setupTurnId}
        turns={conversation.turns} scope={scope} discovery={discovery} updates={updates?.items ?? []} hasMoreUpdates={updates?.hasNext ?? false}
        topics={topicOptions(subject.tree).map(({ node, path }) => ({ id: node.id, label: path.join(" › ") || subject.name, path }))}
        checkoutState={checkoutState ?? undefined} route={analysisRoute} learnProject={learnProject} sourceLabels={WATCH_SOURCE_LABELS} preferenceScopes={preferenceScopes} brief={activeTopic === subjectId ? brief : rootBrief} canDecide={access.role === "ADMIN"} />}>
      {content}
    </KnowledgeChatPanel> : <><header className="knowledge-subject-header">{heading}<div className="flex flex-wrap items-center gap-2">{actions}</div></header>{content}</>}
  </main>;
}
