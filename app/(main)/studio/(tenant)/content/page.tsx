import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { scriptEditorHref } from "@/lib/studio/script-navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { listStudioContent } from "@/lib/studio/content";
import { CONTENT_STAGES, contentStageForDisplay, contentStageLabel, filterContentSummaries, readContentFilters } from "@/lib/studio/content-policy";
import { formButtonClass } from "@/components/form/button";
import { EmptyState, FormPage } from "@/components/form/content";
import { StudioTime } from "../../_components/studio-time";
import { BinDeleteButton } from "../../_components/bin-delete-button";

export const dynamic = "force-dynamic";

const root = "/studio";

export default async function StudioContentPage({ params, searchParams }: {
  params: Promise<{  }>;
  searchParams: Promise<{ archived?: string | string[]; q?: string | string[]; stage?: string | string[] }>;
}) {
  const { locationId } = await studioRouteParams(params);
  const query = await searchParams;
  const filters = readContentFilters(query);
  const { search, showArchived, stage: selectedStage } = filters;
  const result = await listStudioContent(locationId, showArchived);
  if (!result) notFound();
  const records = filterContentSummaries(result.records, filters);
  const stages = selectedStage === "all" ? [...CONTENT_STAGES, "unclassified"] as const : [selectedStage];
  const filtered = Boolean(search) || selectedStage !== "all" || showArchived;
  const create = <Link href="/studio/content/create" className={formButtonClass({ variant: "primary" })}><Plus aria-hidden="true" />Create with Studio</Link>;
  return (
    <FormPage width="page">
      <StudioPageHeader items={[{ label: "Content pipeline" }]}><div className="fm-page-head">
        <h1 className="fm-title fm-title--compact">Content pipeline</h1>
        {create}
      </div></StudioPageHeader>
      <nav aria-label="Content tools" className="fm-toolbar" style={{ flexWrap: "wrap" }}>
        <Link href={`${root}/content/idea-reviews`} className={formButtonClass({ variant: "surface", size: "sm" })}>Review ideas with AI</Link>
        <Link href={`${root}/content/script-briefs`} className={formButtonClass({ variant: "surface", size: "sm" })}>Script briefs</Link>
        <Link href={`${root}/content/templates`} className={formButtonClass({ variant: "surface", size: "sm" })}>Script templates</Link>
        <Link href={`${root}/library`} className={formButtonClass({ variant: "surface", size: "sm" })}>Research library</Link>
        <Link href={`${root}/bin`} className={formButtonClass({ variant: "ghost", size: "sm" })}>Bin</Link>
      </nav>
      <form key={JSON.stringify(filters)} method="get" role="search" aria-label="Content pipeline filters" className="fm-toolbar" style={{ flexWrap: "wrap" }}>
        <label className="fm-search" style={{ flex: "1 1 14rem" }}>
          <span className="fm-sr">Search titles and summaries</span>
          <input type="search" name="q" defaultValue={search} maxLength={200} placeholder="Search titles and summaries…" />
        </label>
        <label className="fm-sr" htmlFor="content-stage">Stage</label>
        <select id="content-stage" name="stage" defaultValue={selectedStage} className="fm-field">
          <option value="all">All stages</option>{[...CONTENT_STAGES, "unclassified" as const].map(stage => <option key={stage} value={stage}>{contentStageLabel(stage)}</option>)}
        </select>
        <label className="fm-check" style={{ alignItems: "center" }}><input name="archived" value="1" type="checkbox" defaultChecked={showArchived} />Include archived</label>
        <button type="submit" className={formButtonClass({ variant: "surface", size: "sm" })}>Apply</button>
        {filtered ? <Link href={`${root}/content`} className={formButtonClass({ variant: "ghost", size: "sm" })}>Reset</Link> : null}
      </form>
      {result.records.length === 0 ? <EmptyState title="No content yet" action={create}>Start with an idea. Studio helps you research it, write the script and make the video.</EmptyState>
        : records.length === 0 ? <EmptyState title="No content matches these filters" action={<Link href={`${root}/content`} className={formButtonClass({ variant: "secondary" })}>Reset filters</Link>}>Try a different search or stage{showArchived ? "" : ", or include archived work"}.</EmptyState>
        : <>
          <p className="fm-meta" role="status">{records.length} {records.length === 1 ? "piece" : "pieces"}{showArchived ? ", including archived work" : " in progress"}{selectedStage !== "all" ? ` · ${contentStageLabel(selectedStage)}` : ""}</p>
          <div className="fm-board">
            {stages.map((stage) => {
              const items = records.filter((record) => contentStageForDisplay(record.stage) === stage);
              if (selectedStage === "all" && stage === "unclassified" && !items.length) return null;
              return <section key={stage} className="fm-column" aria-label={`${contentStageLabel(stage)} stage`}>
                <h2 className="fm-column-head fm-h4"><span>{contentStageLabel(stage)}</span><span className="fm-meta">{items.length}</span></h2>
                {items.map((record) => <article key={record.id} className="fm-item">
                  <h3 className="fm-h4"><Link href={`${root}/content/${record.id}`} className="fm-link" style={{ color: "inherit" }}>{record.title}</Link></h3>
                  <p className="fm-meta">Updated <StudioTime value={record.updated_at} timeZone={result.access.timeZone} /></p>
                  {record.summary ? <p className="fm-meta fm-prose line-clamp-3">{record.summary}</p> : null}
                  <div className="fm-item-tags">{record.level ? <span className="fm-tag">{record.level}</span> : null}{record.pillar ? <span className="fm-tag">Pillar {record.pillar}</span> : null}<span className="fm-tag">{record.approved ? "Approved" : "Needs review"}</span>{record.archived ? <span className="fm-tag">Archived</span> : null}</div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={scriptEditorHref(record.id)} className="fm-link inline-flex min-h-10 items-center text-sm" aria-label={`Open brief and script for ${record.title}`}>Open brief and script</Link>
                    <BinDeleteButton locationId={locationId} kind="content" id={record.id} name={record.title} label="Move to Bin" /></div>
                </article>)}
                {!items.length ? <p className="fm-meta">Nothing in this stage.</p> : null}
              </section>;
            })}
          </div>
        </>}
    </FormPage>
  );
}
