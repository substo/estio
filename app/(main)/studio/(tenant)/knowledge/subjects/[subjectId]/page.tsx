import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { DiscoveryMenu } from "./discovery-menu";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getStudioAccess } from "@/lib/studio/access";
import { getSubject } from "@/lib/studio/knowledge-base";
import { isKnowledgeLens, KNOWLEDGE_LENSES } from "@/lib/studio/knowledge-base-policy";
import { knowledgePage, knowledgeTopic } from "@/lib/studio/knowledge-policy";
import { getTopicLayers } from "@/lib/studio/knowledge-synthesis";
import { listKnowledgeIntakeSources } from "@/lib/studio/knowledge-intake-data";
import { KnowledgeIntakeSources } from "../../knowledge-intake-sources";
import { RefreshKnowledgeIntake } from "../../extractions/source-subject-intake";
import { listSubjectTakeaways } from "@/lib/studio/knowledge-screens-data";
import { lensLabels, subjectHref, topicOptions, updatesHref } from "@/lib/studio/knowledge-screens-presenter";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgePagination, linkClass, screenClass } from "../../screen-ui";
import { KnowledgeBriefPanel } from "./brief";
import { SourcesSummary } from "./sources/sources-summary";
import { BriefEditor, SubjectControl } from "./subject-controls";
import { SubjectTakeaways } from "./takeaways";
import { TopicTree } from "./topic-tree";

export const dynamic = "force-dynamic";

export default async function KnowledgeSubjectPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>;
  searchParams: Promise<{ topic?: string; lens?: string; page?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [subject, access, session, query] = await Promise.all([getSubject(locationId, subjectId), getStudioAccess(locationId), auth(), searchParams]);
  if (!subject || !access) notFound();

  const activeTopic = knowledgeTopic(query.topic) ?? subject.id;
  const topic = topicOptions(subject.tree).find(({ node }) => node.id === activeTopic);
  if (!topic) notFound();
  const lens = isKnowledgeLens(query.lens) ? query.lens : undefined;
  const page = knowledgePage(query.page);
  const [result, brief, records] = await Promise.all([
    listSubjectTakeaways(locationId, subject.id, activeTopic, lens, page),
    getTopicLayers(locationId, activeTopic),
    listKnowledgeIntakeSources(access, { subjectId: subject.id }),
  ]);
  if (!result) notFound();

  const editable = !session.actor;
  const lenses = KNOWLEDGE_LENSES.filter(item => item === lens || subject.subject.lenses.includes(item) || subject.lensCounts[item]);
  return <main className={screenClass}>
    <Link href="/studio/knowledge" className={`${linkClass} inline-flex min-h-10 items-center gap-1.5 text-sm`}>
      <ArrowLeft className="size-4" aria-hidden="true" /> Subjects
    </Link>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-semibold tracking-tight md:text-3xl">{subject.name}</h1>
          {subject.subject.is_our_business ? <Badge variant="secondary">Our business</Badge> : null}
        </div>
        {topic.path.length ? <p className="break-words text-sm text-muted-foreground">{topic.path.join(" › ")}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" className="min-h-11"><Link href={updatesHref(subject.id)}><Inbox className="size-4" aria-hidden="true" /> Updates</Link></Button>
        {editable && canManageStudioAi(access) && <DiscoveryMenu locationId={locationId} subjectId={subject.id} enabled={subject.discoveryEnabled} />}
      </div>
    </header>
    <KnowledgeBriefPanel brief={brief} controls={editable ? <div className="flex flex-wrap gap-2" key={activeTopic}>
      {!brief?.pinned ? <SubjectControl locationId={locationId} topicId={activeTopic} /> : null}
      {access.role === "ADMIN" ? <BriefEditor locationId={locationId} topicId={activeTopic} brief={brief} /> : null}
    </div> : null} />
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-start">
      <div className="space-y-3 lg:col-start-2 lg:row-start-1">
        <TopicTree locationId={locationId} tree={subject.tree} selected={activeTopic} lens={lens} editable={editable} />
        <KnowledgeIntakeSources items={records} bySubject />
        <RefreshKnowledgeIntake active={records.some(item => item.status === "queued" || item.status === "running")} />
        <SourcesSummary locationId={locationId} subjectId={subject.id} />
        {editable && access.role === "ADMIN" ? <SubjectControl locationId={locationId} topicId={subject.id} business={subject.subject.is_our_business} /> : null}
      </div>
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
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
  </main>;
}
