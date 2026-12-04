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
import { listSubjectTakeaways } from "@/lib/studio/knowledge-screens-data";
import { listInlineUpdates } from "@/lib/studio/knowledge-inline-updates";
import { listSubjectCascades } from "@/lib/studio/knowledge-cascades";
import { isCascadeActive, type CascadeChain } from "@/lib/studio/knowledge-cascades-policy";
import type { InlineUpdate } from "@/lib/studio/knowledge-inline-updates-policy";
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

import { ReadingLevelEditor, ReadingLevelPolicy, TakeawayLevels } from "./takeaway-levels";
import { TopicTree } from "./topic-tree";
import { readLearnProject, readOpenTopicQuestions } from "@/lib/studio/knowledge-learn-project";
import { studioDb } from "@/lib/studio/studio-db";
import { readTopicLearning } from "@/lib/studio/knowledge-conversation-learning";
import { LearnTopicMenu } from "./learn-topic-menu";
import { LearnProjectControl, QuestionCard } from "./learn-project";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; category?: string; lens?: string; page?: string; chat?: string; learn?: string; update?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const editable = !session.actor;
  const canDecide = editable && access.role === "ADMIN";
  // Pending updates sit on the takeaway or topic they change. "next" opens the first one.
  const [inline, cascades] = editable
    ? await Promise.all([listInlineUpdates(locationId, subject.id, subject.tree), listSubjectCascades(locationId, subject.id)])
    : [null, [] as CascadeChain[]];
  const pendingUpdates = inline?.items ?? [];
  const activeUpdate = pendingUpdates.find(item => item.id === query.update) ?? (query.update === "next" ? pendingUpdates[0] : undefined);

  const allTopics = query.topic === "all";
  const selectedTopic = knowledgeTopic(query.topic) ?? activeUpdate?.topicId ?? subject.id;
  const options = topicOptions(subject.tree);
  const topic = options.find(({ node }) => node.id === selectedTopic);
  if (!topic) notFound();
  const activeTopic = topic.path.length > 1
    ? subject.tree.children.find(child => topicOptions(child).some(({ node }) => node.id === selectedTopic))?.id ?? selectedTopic
    : selectedTopic;
  const topicParam = allTopics ? "all" : selectedTopic;
  const category = normalizeKnowledgeCategory(query.category)?.toLowerCase()
    ?? (isKnowledgeLens(query.lens) ? lensLabels[query.lens].toLowerCase() : undefined);
  const page = knowledgePage(query.page);
  const canChat = editable && canManageStudioAi(access);
  const isAdmin = access.role === "ADMIN";
  const canEditLevels = editable && isAdmin;
  const [result, brief, records, conversation, scope, discovery, rootBrief, checkoutState, analysisRoute, publicDraft, learnProject, learnRoute, topicQuestions, learning] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, category, page, allTopics || activeTopic !== subjectId),
    getTopicLayers(locationId, activeTopic),
    listKnowledgeIntakeSources(access, { subjectId: subject.id }),
    canChat ? getAgentConversation(locationId, subjectId) : null,
    canChat ? agentRouteScope(locationId) : null,
    canChat ? getKnowledgeDiscovery(locationId, subjectId) : null,
    activeTopic !== subjectId ? getTopicLayers(locationId, subjectId) : null,
    canChat ? getKnowledgeCheckoutState(locationId) : null,
    canChat ? describeKnowledgeAnalysisRoute(locationId, true) : null,
    canChat ? getKnowledgePublicDraft(locationId, subjectId) : null,
    readLearnProject(studioDb, access, subjectId, canChat),
    canChat ? describeKnowledgeAnalysisRoute(locationId, "learn") : null,
    canChat && !allTopics ? readOpenTopicQuestions(studioDb, locationId, subjectId, activeTopic) : [],
    canChat ? readTopicLearning(access, subjectId, options.map(({ node }) => node)) : null,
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
  const updatesByTarget = new Map<string, InlineUpdate[]>();
  for (const item of pendingUpdates) {
    if (!item.targetInsightId) continue;
    updatesByTarget.set(item.targetInsightId, [...updatesByTarget.get(item.targetInsightId) ?? [], item]);
  }
  const takeawayIds = new Set(result.takeaways.map(item => item.id));
  const cascadeByInsight = new Map(cascades.flatMap(chain => chain.insightId && takeawayIds.has(chain.insightId) ? [[chain.insightId, chain] as const] : []));
  const looseCascades = cascades.filter(chain => !chain.insightId || !cascadeByInsight.has(chain.insightId));
  function outlineFor({ node, path }: (typeof options)[number]): OutlineTopic {
    const area = savedAreas.get(node.id);
    const card = area?.result.card;
    const verified = !!card && !area?.stale && !area?.result.partial;
    const savedBrief = node.id === activeTopic && activeTopic !== subjectId ? brief : null;
    const savedLevels = savedBrief?.outline;
    return {
      id: node.id, name: node.name || path.at(-1) || "Overview", route: node.route, kind: node.kind, href: subjectHref(subjectId, node.id),
      learning: node.id !== subjectId && canChat ? <LearnTopicMenu key={node.id} locationId={locationId}
        subjectId={subjectId} topicId={node.id} name={node.name} freshness={learning?.[node.id] ?? { lastLearned: null, newConversations: 0 }} /> : null,
      headline: savedLevels?.headline ?? card?.headline.text ?? savedBrief?.headline,
      bullets: savedLevels?.bullets ?? [],
      summary: card?.summary.text ?? savedBrief?.summary,
      status: verified ? "Verified" : card && !savedLevels ? "Unconfirmed" : undefined,
      sections: [
        ...(!category ? (card?.steps ?? []).map((step, index) => ({
          id: `${node.id}/step:${index}`, text: step.text, references: step.citations,
          status: verified ? "Verified" as const : "Unconfirmed" as const,
        })) : []),
        ...(takeawaysByTopic.get(node.id) ?? []).map(item => ({
          id: item.id, text: presentKnowledgeStatement(item.statement), evidence: item.evidence,
          headline: item.outline?.headline, bullets: item.outline?.bullets,
          status: item.ownerConfirmed ? "Confirmed" as const : item.unconfirmed || item.codeVerification && item.codeVerification.state !== "verified" ? "Unconfirmed" as const
            : item.codeVerification?.state === "verified" ? "Verified" as const : undefined,
          href: `/studio/knowledge/${item.id}#citations`,
          editor: canEditLevels ? <TakeawayLevels key={item.id} locationId={locationId} item={item} /> : null,
          updates: updatesByTarget.get(item.id), cascade: cascadeByInsight.get(item.id),
        })),
        // New takeaways, and changes to takeaways that are not on this page, appear under their topic.
        ...(!category ? pendingUpdates.filter(item => item.topicId === node.id && !(item.targetInsightId && takeawayIds.has(item.targetInsightId))).map(item => ({
          id: `update:${item.id}`, text: presentKnowledgeStatement(item.after ?? item.before ?? ""), updates: [item],
          headline: `${item.action === "add" ? "New takeaway" : item.action === "retire" ? "Removal" : "Change"}: ${presentKnowledgeStatement(item.after ?? item.before ?? "").slice(0, 90)}`,
        })) : []),
        ...(!category ? (card?.openItems ?? []).map((item, index) => ({
          id: `${node.id}/open:${index}`, text: item.statement,
          status: item.planned ? "Planned" as const : "Unconfirmed" as const,
        })) : []),
      ],
    };
  }
  const activeOption = options.find(({ node }) => node.id === activeTopic)!;
  const outlines = allTopics
    ? options.filter(({ node }) => takeawaysByTopic.has(node.id) || !category && node.id !== subjectId).map(outlineFor)
    : [outlineFor(activeOption)];
  if (!allTopics && activeTopic !== subjectId) {
    outlines[0].children = topicOptions(activeOption.node).slice(1).map(outlineFor);
  }
  const overviewBullets = !learnProject?.core ? overview?.outline?.bullets ?? [] : [];
  const heading = <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <Link href="/studio/knowledge" className="inline-flex items-center gap-1 text-[length:var(--studio-text-compact)] text-[color:var(--studio-muted)] hover:underline">
      <ArrowLeft className="size-3.5" aria-hidden="true" /> Subjects
    </Link>
    <h1 className="min-w-0">{subject.name}</h1>
    {subject.subject.is_our_business && <span className="studio-chip">Our business</span>}
  </div>;
  const actions = <>
    {canChat && learnRoute && <LearnProjectControl locationId={locationId} subjectId={subjectId} project={learnProject}
      checkoutState={checkoutState ?? undefined} route={learnRoute} initiallyOpen={query.learn === "1"} />}
    {canChat && <PublicPageDraft locationId={locationId} subjectId={subjectId} initial={publicDraft} />}
    {canChat && <DiscoveryMenu locationId={locationId} subjectId={subject.id} enabled={subject.discoveryEnabled} />}
  </>;
  const briefControls = !allTopics && editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
      {!brief?.pinned && <SubjectControl locationId={locationId} topicId={activeTopic} />}
      {access.role === "ADMIN" && <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} />}
    </div> : null;
  const overviewEditor = !allTopics && editable && isAdmin && brief?.brief ?
    <ReadingLevelEditor key={activeTopic} menu locationId={locationId} kind="topic" targetId={activeTopic} text={brief.brief}
      headline={brief.headline} version={brief.version} levels={brief.outline} review={brief.levelReview} /> : null;
  const refreshingLevels = cascades.some(isCascadeActive) || [brief?.levelReview, ...result.takeaways.map(item => item.levelReview)].some(
    review => review?.state === "derive" && !review.jobId || review?.jobStatus === "queued" || review?.jobStatus === "running");
  const fullBrief = !allTopics && brief?.brief ? <KnowledgeBriefPanel embedded brief={brief} controls={null} /> : null;
  const content = <div className="knowledge-subject-grid">
    <div className="knowledge-subject-body">
      <TopicTree locationId={locationId} tree={{ ...subject.tree, ...learnProject?.structure }} selected={topicParam} editable={editable} />
      <SubjectOutline locationId={locationId} canDecide={canDecide} updates={pendingUpdates} totalUpdates={subject.pendingUpdates}
        activeUpdateId={activeUpdate?.id} looseCascades={looseCascades} subjectName={subject.name} core={learnProject?.core} headline={overview?.outline?.headline ?? overview?.headline} overviewSummary={overview?.summary} overviewBullets={overviewBullets}
        topics={outlines} all={allTopics} targetId={selectedTopic !== activeTopic ? selectedTopic : undefined} overviewId={activeTopic === subjectId ? subjectId : undefined}
        fullBrief={fullBrief} briefControls={briefControls} overviewEditor={overviewEditor} refreshingLevels={refreshingLevels} pageLabel={learnProject?.structure?.pageLabel ?? subject.tree.pageLabel}
        aspectLabel={learnProject?.structure?.aspectLabel ?? subject.tree.aspectLabel} emptyFilter={selectedCategory?.label ?? category}
        questions={topicQuestions.length > 0 ? <div className="space-y-2">
          {topicQuestions.map(question => <QuestionCard key={question.id} question={question} locationId={locationId} subjectId={subjectId} />)}
        </div> : null}
        questionCount={topicQuestions.length}
        filter={category || result.categories.length > 1 && result.categories.some(item => item.count > 1) ? <nav className="flex flex-wrap gap-1.5" aria-label="Takeaway categories">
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
      {editable && access.role === "ADMIN" && <ReadingLevelPolicy locationId={locationId} subjectId={subjectId} autoApply={subject.subject.outlineAutoApply === true} />}
      {preferenceScopes ? <ReviewPreferences locationId={locationId} scopes={preferenceScopes} /> : null}
      {editable && access.role === "ADMIN" ? <SubjectControl locationId={locationId} topicId={subject.id} business={subject.subject.is_our_business} /> : null}
    </div>
  </div>;
  return <main className="studio-visual knowledge-subject">
    {conversation && scope && discovery ? <KnowledgeChatPanel key={`${scope}:${subjectId}`} contextKey={`${scope}:subject:${subjectId}`}
      description={subject.name} initialFocus={!allTopics ? { topicId: selectedTopic, label: topic.path.join(" › ") || "Overview" } : undefined} initiallyOpen={query.chat === "setup"} toolbar={heading} subjectActions={actions}
      chat={<SubjectKnowledgeChat locationId={locationId} subjectId={subjectId} name={subject.name} appliedTurnId={subject.setupTurnId}
        turns={conversation.turns} scope={scope} discovery={discovery}
        checkoutState={checkoutState ?? undefined} route={analysisRoute} learnProject={learnProject} sourceLabels={WATCH_SOURCE_LABELS} preferenceScopes={preferenceScopes} brief={activeTopic === subjectId ? brief : rootBrief} canDecide={access.role === "ADMIN"} />}>
      {content}
    </KnowledgeChatPanel> : <><header className="knowledge-subject-header">{heading}<div className="flex flex-wrap items-center gap-2">{actions}</div></header>{content}</>}
  </main>;
}
