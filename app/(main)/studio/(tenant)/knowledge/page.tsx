import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { presentKnowledgeStatement, subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { listSubjects } from "@/lib/studio/knowledge-base";
import { KnowledgeNav, KnowledgePagination, linkClass, screenClass } from "./screen-ui";
import { KnowledgeHome, KnowledgeSearchForm, type HomeChange } from "./knowledge-home";
import { NewSubject } from "./subjects/new-subject";
import { listLatestChanges } from "@/lib/studio/knowledge-v2-review";
import { relativeTime, subjectChangeHref, v2ListHeadline } from "@/lib/studio/knowledge-v2-review-policy";
import { notFound } from "next/navigation";
import { listStudioKnowledge } from "@/lib/studio/knowledge";
import { currentKnowledgeInsightHref, knowledgePage, knowledgeSearchHref, knowledgeSearchQuery, knowledgeStatus, knowledgeTopic, type KnowledgeStatus } from "@/lib/studio/knowledge-policy";
import { searchKnowledgeHome } from "@/lib/studio/knowledge-home-search";

export const dynamic = "force-dynamic";

const knowledgeSettings = <Link href="/settings/knowledge?from=studio" className="studio-action">Knowledge settings</Link>;

export default async function StudioKnowledgePage({ params, searchParams }: {
  params: Promise<{  }>;
  searchParams: Promise<{ setup?: string; view?: string | string[]; status?: string | string[]; topic?: string | string[]; page?: string | string[]; q?: string | string[]; removed?: string }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  const search = knowledgeSearchQuery(query.q);
  const page = knowledgePage(query.page);
  if (search) {
    const result = await searchKnowledgeHome(locationId, search, page);
    if (!result) notFound();
    return <main className="knowledge-form kf-home studio-visual">
      <StudioPageHeader items={[{ label: "Knowledge", href: "/studio/knowledge" }, { label: "Search" }]}><div className="kf-home-head"><h1>Search Knowledge</h1>
        <Link href="/studio/knowledge" className="studio-action">Back to subjects</Link>
      </div></StudioPageHeader>
      <KnowledgeSearchForm search={search} />
      {result.matches.length
        ? <ul aria-label="Search results" className="mt-4 space-y-3">
          {result.matches.map(hit => <li key={`${hit.kind}:${hit.id}`} className="space-y-1 rounded-lg border p-3 [overflow-wrap:anywhere]">
            <p className="text-xs text-muted-foreground">{hit.kind}{hit.kind !== "Subject" ? ` · ${hit.subject_name}` : ""}</p>
            <Link className={`${linkClass} inline-flex min-h-11 items-center font-medium`}
              href={hit.kind === "Statement" ? currentKnowledgeInsightHref(hit.id, hit.revision, search, page) : subjectHref(hit.subject_id, hit.id)}>
              {presentKnowledgeStatement(hit.title)}
            </Link>
            {hit.snippet && hit.snippet !== hit.title && <p className="text-sm">{presentKnowledgeStatement(hit.snippet)}</p>}
          </li>)}
        </ul>
        : <p className="mt-4 text-sm" role="status">No results on this page.</p>}
      <KnowledgePagination page={page} hasNext={result.hasNext} href={next => knowledgeSearchHref(search, next)} />
    </main>;
  }
  const takeaways = query.view === "takeaways" || query.status !== undefined || query.topic !== undefined || query.page !== undefined;
  if (!takeaways) {
    const [subjects, session, access] = await Promise.all([listSubjects(locationId), auth(), getStudioAccess(locationId)]);
    if (!subjects) notFound();
    const removalLocationId = access?.role === "ADMIN" && !session.actor ? locationId : undefined;
    const bin = removalLocationId && <Link href="/studio/bin" className="studio-action">Bin</Link>;
    const notice = query.removed === "bin" || query.removed === "forever" ? <p className="text-sm" role="status">
      {query.removed === "bin" ? "Subject moved to the Bin." : "Subject permanently deleted."}
    </p> : null;
    const create = session.actor ? null : <NewSubject locationId={locationId} canSetUp={Boolean(access && canManageStudioAi(access))}
      businessName={query.setup === "business" && access && canManageStudioAi(access) && !subjects.some(s => s.subject.is_our_business) ? access.locationName : undefined} />;
    const latest = subjects.length ? await listLatestChanges(locationId, 5) : [];
    const now = new Date();
    const changes: HomeChange[] = latest.map(change => ({
      id: change.id, href: subjectChangeHref(change.subjectId, change.id), title: v2ListHeadline(change), subjectName: change.subjectName,
      topicName: change.topicName, when: relativeTime(change.at, now), waiting: change.state === "pending",
    }));
    if (!subjects.length) return <main className="knowledge-form kf-home studio-visual">
      <StudioPageHeader items={[{ label: "Knowledge" }]}><div className="kf-home-head"><h1 id="knowledge-home-title" tabIndex={-1}>Knowledge</h1>
        <div className="kf-home-actions">{knowledgeSettings}{bin}</div>
      </div></StudioPageHeader>
      {notice}
      <section className="kf-empty" aria-label="No subjects yet">
        <h2>No subjects yet</h2>
        <p>Create a subject to organize cited takeaways about a product, platform, or market.</p>
        <div className="kf-home-actions">{create}</div>
      </section>
    </main>;
    return <KnowledgeHome subjects={subjects} changes={changes} create={create} removalLocationId={removalLocationId} notice={notice}
      extra={<><Link href="/studio/knowledge?view=takeaways" className="studio-action">All takeaways</Link>{knowledgeSettings}{bin}</>} />;
  }
  const status = knowledgeStatus(query.status);
  const topicId = knowledgeTopic(query.topic);
  const result = await listStudioKnowledge(locationId, status, topicId, page);
  if (!result) notFound();
  const root = `/studio`;
  const href = (nextStatus: KnowledgeStatus, nextPage: number, nextTopic = topicId) => {
    const search = new URLSearchParams({ view: "takeaways", status: nextStatus, page: String(nextPage) });
    if (nextTopic) search.set("topic", nextTopic);
    return `${root}/knowledge?${search}`;
  };
  return (
    <main className={screenClass}>
      <StudioPageHeader items={[{ label: "Knowledge", href: "/studio/knowledge" }, { label: "All takeaways" }]}><div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Knowledge</h1>
        <Link href={`${root}/knowledge/extractions`} className={`${linkClass} inline-flex min-h-11 items-center text-sm`}>Review hosted extractions</Link>
      </div></StudioPageHeader>
      <KnowledgeNav current="takeaways" />
      <nav aria-label="Knowledge status" className="flex flex-wrap gap-2">
        {([ ["all", "All findings"], ["pending", "Needs review"], ["approved", "Approved"], ["rejected", "Rejected"] ] as const).map(([value, label]) =>
          <Link key={value} href={href(value, 0)} aria-current={status === value ? "page" : undefined} className={`rounded-md border px-3 py-2 text-sm min-h-11 inline-flex items-center ${status === value ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{label}</Link>)}
      </nav>
      {topicId ? <p className="text-sm">Filtered to a topic. <Link href={href(status, 0, null)} className="text-primary hover:underline">Clear topic filter</Link></p> : null}
      <section className="grid gap-4" aria-label="Knowledge findings">
        {result.insights.map((insight) => {
          const topicName = insight.topic_id ? result.topicNames.get(insight.topic_id) : null;
          return <article key={insight.id} className="space-y-3 rounded-xl border bg-card p-5">
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground"><span>{insight.status}</span><span>{insight.kind?.replaceAll("_", " ") || "Finding"}</span>
              {insight.source_name && <span>Source: {insight.source_name}</span>}
            </div>
            <h2 className="font-medium whitespace-pre-wrap break-words"><Link href={`${root}/knowledge/${insight.id}`} className="hover:underline">{presentKnowledgeStatement(insight.statement)}</Link></h2>
            {insight.topic_id ? <Link href={href(status, 0, insight.topic_id)} className="text-sm text-primary hover:underline">Topic: {topicName || insight.suggested_topic || insight.topic_id}</Link> : insight.suggested_topic ? <p className="text-sm text-muted-foreground">Suggested topic: {insight.suggested_topic}</p> : null}
          </article>;
        })}
        {!result.insights.length ? <p className="text-sm text-muted-foreground">No findings on this page.</p> : null}
      </section>
      <KnowledgePagination page={page} hasNext={result.hasNext} href={next => href(status, next)} />
    </main>
  );
}
