import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioTime } from "../../../_components/studio-time";
import { getStudioAccess } from "@/lib/studio/access";
import { notFound } from "next/navigation";
import Link from "next/link";
import { listStudioTextRuns } from "@/lib/studio/idea-review";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage, ListRow } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
export const dynamic = "force-dynamic";
export default async function ScriptBriefs({ params }: { params: Promise<{  }> }) {
  const { locationId } = await studioRouteParams(params); const timeZone = (await getStudioAccess(locationId))?.timeZone; const history = await listStudioTextRuns(locationId,"script_brief"); if (!history) notFound();
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: "Script briefs" }]}>
      <h1 className="fm-title fm-title--compact">Script briefs</h1>
      <p className="fm-lead">A brief is an advisory draft built from an idea and its saved research. Generating one never changes the content record.</p>
    </StudioPageHeader>
    {history.reviews.length ? <div className="fm-list">{history.reviews.map(r => <ListRow key={r.id} href={`/studio/content/script-briefs/${r.id}`} title={<StudioTime value={r.created_at} timeZone={timeZone} />} sub={r.completed_at ? "Draft saved" : "Open to see its status"} />)}</div>
      : <EmptyState title="No script briefs yet" action={<Link href="/studio/content/idea-reviews" className={formButtonClass({ variant: "secondary" })}>Review ideas first</Link>}>Open an idea in the pipeline and choose Generate a source-backed script brief.</EmptyState>}
  </FormPage>;
}
