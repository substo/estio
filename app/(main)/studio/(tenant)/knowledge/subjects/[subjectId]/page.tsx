import { readSubjectMaintenance } from "@/lib/studio/knowledge-maintenance";
import { SubjectMaintenance } from "./subject-maintenance";
import { listTopicStructureHistory, resolveSubjectTopic } from "@/lib/studio/knowledge-topic-structure";
import { TopicHistory } from "./topic-structure-history";
import { projectTopicStatus } from "@/lib/studio/knowledge-conversation-learning";
import { KnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";
import { SubjectKnowledgeChat } from "./subject-knowledge-chat";
import type { SetupState } from "../../_review/discussion-actions";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { getStudioAccess } from "@/lib/studio/access";
import { getSubject } from "@/lib/studio/knowledge-base";
import { isKnowledgeLens, normalizeKnowledgeCategory } from "@/lib/studio/knowledge-base-policy";
import { knowledgePage, knowledgeTopic } from "@/lib/studio/knowledge-policy";
import { getKnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { getTopicLayers } from "@/lib/studio/knowledge-synthesis";
import { listSubjectCategoryTopics, listSubjectTakeaways } from "@/lib/studio/knowledge-screens-data";
import { listImportReviewEntries } from "@/lib/studio/import-results";
import { listReviewEntries } from "@/lib/studio/knowledge-update-review";
import { getInlineUpdate } from "@/lib/studio/knowledge-inline-updates";
import { countV2Changes, listV2ReviewEntries } from "@/lib/studio/knowledge-v2-review";
import { subjectRecentChangesHref } from "@/lib/studio/knowledge-v2-review-policy";
import { parseSubjectUpdates, subjectUpdateNavigation, subjectUpdatesHref, type ReviewEntry } from "@/lib/studio/knowledge-update-review-policy";
import { UpdateToolbar } from "./update-review";
import { listSubjectCascades } from "@/lib/studio/knowledge-cascades";
import { type CascadeChain } from "@/lib/studio/knowledge-cascades-policy";
import { lensLabels, presentKnowledgeStatement, subjectHref, topicOptions } from "@/lib/studio/knowledge-screens-presenter";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgePagination } from "../../screen-ui";
import { EvidenceFocusReturn } from "../../evidence/evidence-link";
import { KnowledgeBriefPanel } from "./brief";
import { BriefEditor, OurBusinessToggle, SubjectControl } from "./subject-controls";
import { SubjectOutline, type OutlineSection, type OutlineTopic } from "./subject-outline";
import { SubjectCrumbs, SubjectTabs, type SubjectTab } from "./subject-header";

import { ReadingLevelEditor } from "./takeaway-levels";
import { TopicTree } from "./topic-tree";
import { CategoryChips } from "./category-chips";
import { LevelLink, ReadingLevelProvider } from "./reading-level";
import { studioDb } from "@/lib/studio/studio-db";
import { readTopicLearning } from "@/lib/studio/knowledge-conversation-learning";
import { LearnTopicMenu } from "./learn-topic-menu";
import { LearnProjectControl } from "./learn-project";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; category?: string; lens?: string; page?: string; chat?: string; learn?: string; updates?: string; update?: string; binding?: string; runs?: string; structurePage?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const editable = !session.actor;
  const canDecide = editable && access.role === "ADMIN";
  const review = parseSubjectUpdates(query.updates, query.update, query.binding, query.runs);
  const structurePage = knowledgePage(query.structurePage);
  const [entries, cascades, changeCounts, topicHistory, maintenance] = editable
    ? await Promise.all([
      review.invalidScope ? [] : review.sourceId ? listImportReviewEntries(access, review.sourceId, { subjectId, bindingId: review.bindingId, jobIds: review.jobIds }, review.applied)
      : review.recent ? listV2ReviewEntries(locationId, subjectId, "recent") : Promise.all([
        subject.pendingUpdates || review.open ? listReviewEntries(locationId) : [],
        listV2ReviewEntries(locationId, subjectId, "pending"),
      ]).then(([legacy, current]) => [...legacy, ...current]),
      review.sourceId || review.invalidScope ? [] : listSubjectCascades(locationId, subject.id),
      countV2Changes(locationId, subjectId),
      canDecide ? listTopicStructureHistory(locationId, subjectId, review.recent ? structurePage : 0) : { items: [], hasNext: false },
      canDecide ? readSubjectMaintenance(locationId, subjectId) : null,
    ])
    : [[], [] as CascadeChain[], { pending: 0, recent: 0 }, { items: [], hasNext: false }, null];
  const navigation = subjectUpdateNavigation(entries, subjectId, review.updateId);
  const detailId = review.open && editable && !review.invalidScope ? (!review.sourceId && review.updateId || navigation.current?.id) : undefined;
  const detail = detailId ? await getInlineUpdate(locationId, detailId, subject) : null;
  const hrefFor = (entry?: ReviewEntry) => entry ? subjectUpdatesHref(entry.subjectId, { ...review, updateId: entry.id }) : undefined;
  const allTopics = !detail && query.topic === "all";
  const options = topicOptions(subject.tree);
  const requestedTopic = detail?.update.topicId ?? knowledgeTopic(query.topic) ?? subject.id;
  const selectedTopic = options.some(({ node }) => node.id === requestedTopic)
    ? requestedTopic : await resolveSubjectTopic(locationId, subjectId, requestedTopic);
  if (!selectedTopic) notFound();
  const exitReview = subjectHref(subjectId, selectedTopic);
  const byTakeaway = new Map<string, string>();
  for (const entry of navigation.local) {
    if (entry.targetInsightId && !byTakeaway.has(entry.targetInsightId)) byTakeaway.set(entry.targetInsightId, entry.id);
  }
  const toolbar = editable && review.open ? <UpdateToolbar locationId={locationId} history={review.applied || review.recent || !!detail && (detail.v2 ? detail.v2.state !== "pending" : detail.card.update.status !== "proposed")}
    exit={exitReview}
    previous={hrefFor(navigation.previous)} next={hrefFor(navigation.next)}
    position={detail?.update.id === navigation.current?.id ? navigation.position : 0} total={navigation.local.length}
    keepable={canDecide && review.sourceId && !review.applied && entries.length > 0 && entries.every(entry => entry.action !== "contradict" && !entry.v2)
      ? entries.map(entry => entry.id) : undefined} /> : null;

  const topic = options.find(({ node }) => node.id === selectedTopic);
  if (!topic) notFound();
  const activeTopic = topic.path.length > 1
    ? subject.tree.children.find(child => topicOptions(child).some(({ node }) => node.id === selectedTopic))?.id ?? selectedTopic
    : selectedTopic;
  const topicParam = allTopics ? "all" : selectedTopic;
  const category = detail ? undefined : normalizeKnowledgeCategory(query.category)?.toLowerCase()
    ?? (isKnowledgeLens(query.lens) ? lensLabels[query.lens].toLowerCase() : undefined);
  const page = detail ? 0 : knowledgePage(query.page);
  const canChat = editable;
  const canLearn = editable && canManageStudioAi(access);
  const turnId = knowledgeTopic(query.chat) ?? undefined;
  const isAdmin = access.role === "ADMIN";
  const [result, categoryTopics, brief, checkoutState, learning, setup] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, category, page, true),
    category ? listSubjectCategoryTopics(locationId, subject.id, category) : [],
    getTopicLayers(locationId, activeTopic),
    canLearn ? getKnowledgeCheckoutState(locationId, subjectId) : null,
    canLearn ? readTopicLearning(access, subjectId, options.map(({ node }) => node)) : null,
    canLearn ? studioDb.call<SetupState | null>("studio_read_knowledge_setup", {
      p_location: locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
    }) : null,
  ]);
  if (!result) notFound();

  const takeaways = result.takeaways;
  const selectedCategory = result.categories.find(item => item.key === category);
  const overview = activeTopic === subjectId ? brief : null;
  const nameById = new Map(options.map(({ node, path }) => [node.id, node.name || path.at(-1) || "Overview"]));
  const sectionOf = (item: NonNullable<typeof result>["takeaways"][number]): OutlineSection => ({
    id: item.id, text: presentKnowledgeStatement(item.statement), evidence: item.evidence,
    topicId: item.topicId, topicLabel: item.topicId === (allTopics ? "" : activeTopic) || item.topicId === subjectId ? undefined : nameById.get(item.topicId),
    headline: item.outline?.headline, bullets: item.outline?.bullets, freshness: item.freshness,
    status: item.ownerConfirmed ? "Confirmed" as const : item.unconfirmed || item.codeVerification && item.codeVerification.state !== "verified" ? "Unconfirmed" as const
      : item.codeVerification?.state === "verified" ? "Verified" as const : undefined,
    href: `/studio/knowledge/${item.id}#citations`,
    pendingUpdateId: byTakeaway.get(item.id),
  });
  const takeawaysByTopic = new Map<string, typeof result.takeaways>();
  for (const takeaway of result.takeaways) {
    const group = takeawaysByTopic.get(takeaway.topicId) ?? [];
    group.push(takeaway);
    takeawaysByTopic.set(takeaway.topicId, group);
  }
  function outlineFor({ node, path }: (typeof options)[number]): OutlineTopic {
    const savedBrief = node.id === activeTopic && activeTopic !== subjectId ? brief : null;
    const savedLevels = savedBrief?.outline;
    return {
      id: node.id, name: node.name || path.at(-1) || "Overview", route: node.route, kind: node.kind, href: subjectHref(subjectId, node.id),
      learning: node.id !== subjectId && canLearn ? <LearnTopicMenu key={node.id} locationId={locationId}
        subjectId={subjectId} topicId={node.id} name={node.name} projects={checkoutState?.projectTopicScopes?.map(project => {
          const run = project.runs[node.id];
          return { id: project.id, label: project.label, localOnly: project.localOnly, lastLearned: project.learned[node.id],
            activeRequest: run?.status?.state === "preparing" ? run.request : undefined,
            status: run?.status ? projectTopicStatus(subjectId, run.status) : undefined };
        })} freshness={learning?.[node.id] ?? { lastLearned: null, newConversations: 0 }} /> : null,
      headline: savedLevels?.headline ?? savedBrief?.headline,
      bullets: savedLevels?.bullets ?? [],
      summary: savedBrief?.summary,
      // The overview lists every takeaway of the subject, each with its topic label. A topic lists its own branch.
      sections: (node.id === subjectId && !allTopics ? takeaways : takeawaysByTopic.get(node.id) ?? []).map(sectionOf),
    };
  }
  const activeOption = options.find(({ node }) => node.id === activeTopic)!;
  const outlines = allTopics
    ? options.filter(({ node }) => takeawaysByTopic.has(node.id)).map(outlineFor)
    : [outlineFor(activeOption)];
  if (!allTopics && activeTopic !== subjectId) {
    outlines[0].children = topicOptions(activeOption.node).slice(1).map(outlineFor);
  }
  const overviewBullets = overview?.outline?.bullets ?? [];
  const crumbs = <SubjectCrumbs subjectName={subject.name} subjectHref={subjectHref(subjectId, subjectId)}
    topicName={!detail && !allTopics && selectedTopic !== subjectId ? topic.path.at(-1) : undefined} />;
  const waiting = review.recent || review.applied ? 0 : navigation.local.length;
  const tabs: SubjectTab[] = [
    ...editable && (waiting > 0 || review.open && !review.recent)
      ? [{ key: "review" as const, label: "Review", href: subjectUpdatesHref(subjectId), count: waiting, current: review.open && !review.recent && !review.applied }] : [],
    { key: "sources", label: "Sources", href: `/studio/knowledge/subjects/${subjectId}/settings` },
    ...editable && (changeCounts.recent > 0 || topicHistory.items.length > 0 || review.recent)
      ? [{ key: "history" as const, label: "History", href: subjectRecentChangesHref(subjectId), current: review.recent || review.applied }] : [],
  ];
  const more = <>
    {canDecide
      ? <OurBusinessToggle locationId={locationId} subjectId={subjectId} marked={subject.subject.is_our_business} />
      : subject.subject.is_our_business && <span className="studio-chip"><Check aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />Our business</span>}
    {canLearn && <LearnProjectControl checkoutState={checkoutState ?? undefined} saved={checkoutState?.projectScopes} initiallyOpen={query.learn === "1"} />}
    {canDecide && <Link href={`/studio/knowledge/subjects/${subjectId}/publication`} className="studio-action">Website publication</Link>}
    <Link href={`/studio/knowledge/subjects/${subjectId}/settings`} className="studio-action">Knowledge settings</Link>
  </>;
  const actions = <SubjectTabs tabs={tabs} more={more} maintenance={maintenance && <SubjectMaintenance locationId={locationId} subjectId={subjectId} status={maintenance} />} />;
  const briefControls = !allTopics && editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
      {!brief?.pinned && <SubjectControl locationId={locationId} topicId={activeTopic} />}
      {access.role === "ADMIN" && <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} />}
    </div> : null;
  const overviewEditor = !allTopics && editable && isAdmin && brief?.brief ?
    <ReadingLevelEditor key={activeTopic} menu locationId={locationId} kind="topic" targetId={activeTopic} text={brief.brief}
      headline={brief.headline} version={brief.version} levels={brief.outline} review={brief.levelReview} /> : null;
  const refreshingLevels = [brief?.levelReview, ...result.takeaways.map(item => item.levelReview)].some(
    review => review?.state === "derive" && !review.jobId || review?.jobStatus === "queued" || review?.jobStatus === "running");
  const fullBrief = !allTopics && brief?.brief ? <KnowledgeBriefPanel embedded brief={brief} controls={null} /> : null;
  const content = <div className="knowledge-subject-grid">
    <ReadingLevelProvider><div className="knowledge-subject-body">
      <TopicTree locationId={locationId} tree={subject.tree} selected={topicParam} editable={canDecide} editableRoot={editable} marked={detail?.update.topicId} category={category} categoryTopics={categoryTopics} />
      <SubjectOutline topicPaths={Object.fromEntries(options.map(option => [option.node.id, option.path]))} topicHrefs={Object.fromEntries(options.map(option => [option.node.id, subjectHref(subjectId, option.node.id, undefined, 0, category)]))} locationId={locationId} canDecide={canDecide} updatesToolbar={toolbar} reviewing={editable && review.open} reviewDetail={detail}
        emptyReview={review.applied || review.recent ? "No matching saved Statement changes." : undefined}
        topicHistory={canDecide && review.recent && (topicHistory.items.length > 0 || structurePage > 0)
          ? <TopicHistory {...topicHistory} page={structurePage} locationId={locationId} subjectId={subjectId} /> : undefined}
        afterReviewDecision={hrefFor(navigation.next ?? navigation.previous) ?? (review.sourceId
          ? subjectUpdatesHref(subjectId, { ...review, updateId: undefined }) : exitReview)}
        subjectId={subjectId} initialCascades={cascades} subjectName={subject.name} headline={overview?.outline?.headline ?? overview?.headline} overviewSummary={overview?.summary} overviewBullets={overviewBullets}
        topics={outlines} all={allTopics} targetId={!detail && selectedTopic !== activeTopic ? selectedTopic : undefined} overviewId={activeTopic === subjectId ? subjectId : undefined}
        fullBrief={fullBrief} briefControls={briefControls} overviewEditor={overviewEditor} refreshingLevels={refreshingLevels}
        emptyFilter={selectedCategory?.label ?? category}
        filter={<CategoryChips subjectId={subject.id} topic={topicParam} categories={result.categories} selected={category} />}
        footer={<KnowledgePagination link={LevelLink} page={page} hasNext={result.hasNext} href={next => subjectHref(subject.id, topicParam, undefined, next, category)} />} />
    </div></ReadingLevelProvider>
  </div>;
  return <main className="studio-visual knowledge-subject knowledge-form">
    <EvidenceFocusReturn />
    {canChat ? <KnowledgeChatPanel key={turnId ?? subjectId} contextKey={`subject:${subjectId}`}
      description={subject.name} initialFocus={!allTopics ? { topicId: selectedTopic, label: topic.path.join(" › ") || "Overview" } : undefined} initiallyOpen={query.chat === "setup" || !!turnId} toolbar={crumbs} subjectActions={actions}
      chat={<SubjectKnowledgeChat locationId={locationId} subjectId={subjectId} setup={setup} canLearn={canLearn} turnId={turnId} draftScope={access.userId} />}>
      {content}
    </KnowledgeChatPanel> : <><header className="knowledge-subject-header">{crumbs}{actions}</header>{content}</>}
  </main>;
}
