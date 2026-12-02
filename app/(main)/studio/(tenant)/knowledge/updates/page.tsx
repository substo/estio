import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { getSubject, listSubjects } from "@/lib/studio/knowledge-base";
import { knowledgePage, knowledgeTopic } from "@/lib/studio/knowledge-policy";
import { hasTriagePreferences, listUpdateAgentTriage } from "@/lib/studio/knowledge-triage";
import { listKnowledgeUpdateCards, updatesPageSize } from "@/lib/studio/knowledge-screens-data";
import { canEditUpdate, subjectHref, topicOptions, updatesHref } from "@/lib/studio/knowledge-screens-presenter";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgeNav, KnowledgePagination, linkClass, screenClass, SectionLink } from "../screen-ui";
import { AutoTriage, SortUpdatesButton } from "../review-preferences";
import { UpdateInbox } from "./update-inbox";
import { FeatureCardUpdates } from "./feature-card-updates";
import { listKnowledgeFeatureAreas } from "@/lib/studio/knowledge-feature-cards";
import { studioDb } from "@/lib/studio/studio-db";

export const dynamic = "force-dynamic";

export default async function KnowledgeUpdatesPage({ params, searchParams }: {
  params: Promise<{}>;
  searchParams: Promise<{ subject?: string; view?: string; page?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  const subjectId = knowledgeTopic(query.subject) ?? undefined;
  const timeline = query.view === "timeline";
  const page = knowledgePage(query.page);
  const [subjects, access, session, result] = await Promise.all([
    listSubjects(locationId),
    getStudioAccess(locationId),
    auth(),
    listKnowledgeUpdateCards(locationId, { subjectId, timeline, status: timeline ? undefined : "proposed", offset: page * updatesPageSize }),
  ]);
  if (!subjects || !access || !result) notFound();
  const featureCardItems = timeline ? [] : (await Promise.all(subjects.filter(subject => !subjectId || subject.id === subjectId).map(async subject =>
    (await listKnowledgeFeatureAreas(studioDb, locationId, subject.id)).filter(area => area.status === "ready_for_review")
      .map(area => ({ subjectId: subject.id, subjectName: subject.name, area }))))).flat();
  const [agent, hasPreferences] = timeline ? [{}, false] as const : await Promise.all([listUpdateAgentTriage(locationId, result.items.map(({ update }) => update.id)), hasTriagePreferences(locationId)]);
  const selected = subjects.find(subject => subject.id === subjectId);
  if (subjectId && !selected) notFound();
  const canDecide = !session.actor && access.role === "ADMIN";
  const editSubjectIds = canDecide && !timeline ? [...new Set(result.items.filter(({ update }) => canEditUpdate(update)).map(({ update }) => update.subject_id))] : [];
  const editSubjects = await Promise.all(editSubjectIds.map(id => getSubject(locationId, id)));
  const topics = Object.fromEntries(editSubjects.flatMap(subject => subject ? [[subject.id, topicOptions(subject.tree)
    .map(({ node, path }) => ({ id: node.id, label: path.join(" › ") || subject.name, path }))]] : []));
  return <main className={screenClass}>
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Updates</h1>
      {selected ? <Link className={`${linkClass} break-words text-sm`} href={subjectHref(selected.id)}>{selected.name}</Link> : null}
    </header>
    <KnowledgeNav current="updates" />
    <nav aria-label="Update views" className="flex flex-wrap gap-x-5 border-b">
      <SectionLink href={updatesHref(subjectId)} current={!timeline}>Inbox</SectionLink>
      <SectionLink href={updatesHref(subjectId, true)} current={timeline}>What changed</SectionLink>
    </nav>
    {subjects.length ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by subject">
      <Link href={updatesHref(undefined, timeline)} aria-current={subjectId ? undefined : "page"} className={filterClass(!subjectId)}>All subjects</Link>
      {subjects.map(subject => <Link key={subject.id} href={updatesHref(subject.id, timeline)}
        aria-current={subject.id === subjectId ? "page" : undefined} className={filterClass(subject.id === subjectId)}>{subject.name}</Link>)}
    </div> : null}
    {canDecide && !timeline && hasPreferences && result.items.length ? <AutoTriage locationId={locationId} outlineId={null} /> : null}
    {canDecide && !timeline && hasPreferences && result.items.length ? <SortUpdatesButton locationId={locationId} /> : null}
    <FeatureCardUpdates locationId={locationId} items={featureCardItems} canEdit={canDecide} />
    <UpdateInbox key={`${timeline}:${subjectId ?? ""}:${page}`} cards={result.items} locationId={locationId} timeline={timeline}
      subjects={Object.fromEntries(subjects.map(subject => [subject.id, subject.name]))} topics={topics} canDecide={canDecide} agent={agent} hasFeatureCards={featureCardItems.length > 0} />
    <KnowledgePagination page={page} hasNext={result.hasNext} href={next => updatesHref(subjectId, timeline, next)} />
  </main>;
}

function filterClass(current: boolean) {
  return `inline-flex min-h-11 min-w-0 max-w-full items-center break-words rounded-md border px-3 py-1 text-sm ${current ? "bg-secondary text-secondary-foreground" : "hover:bg-muted"}`;
}
