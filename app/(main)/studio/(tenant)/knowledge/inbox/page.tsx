import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { loadInbox } from "@/lib/studio/knowledge-inbox";
import { parseInboxQuery } from "@/lib/studio/knowledge-inbox-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { KnowledgeNav, screenClass } from "../screen-ui";
import { InboxView } from "./inbox-view";

export const dynamic = "force-dynamic";

/**
 * The one place to review Knowledge updates. Address contract (see documentation/knowledge-base.md):
 * `view` review | auto | kept, `subject` and `source` are IDs, `kind` is added | revised | merged | moved | retired | conflict | supports,
 * `open` opens one update beside the list.
 */
export default async function KnowledgeInboxPage({ params, searchParams }: {
  params: Promise<{}>;
  searchParams: Promise<{ view?: string | string[]; subject?: string | string[]; source?: string | string[]; kind?: string | string[]; open?: string | string[] }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const { filters, open } = parseInboxQuery(await searchParams);
  const [data, session] = await Promise.all([loadInbox(locationId, filters), auth()]);
  if (!data) notFound();
  const canDecide = !session.actor && data.canDecide;
  return <main className={screenClass}>
    <header className="flex flex-wrap items-baseline justify-between gap-2">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Knowledge</h1>
    </header>
    <KnowledgeNav current="inbox" pending={data.counts.review} />
    <InboxView key={JSON.stringify(filters)} locationId={locationId} filters={filters} rows={data.rows} total={data.total} facets={data.facets}
      counts={data.counts} recentAuto={data.recentAuto} canDecide={canDecide} initialOpen={open} />
  </main>;
}
