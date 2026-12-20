import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudioContentRecord } from "@/lib/studio/content";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { IdeaReviewStartForm } from "../../idea-reviews/start-form";
export const dynamic = "force-dynamic";
export default async function StartScriptBrief({ params }: { params: Promise<{ recordId: string }> }) {
  const { locationId, recordId } = await studioRouteParams(params); const data = await getStudioContentRecord(locationId, recordId);
  if (!data) notFound(); const { record } = data;
  const eligible = record.payload.stage === "idea" && !record.archived;
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: record.title, href: `/studio/content/${recordId}` }, { label: "Script brief" }]}>
      <h1 className="fm-title fm-title--compact">Script brief</h1>
      <p className="fm-lead">Generate an advisory brief and first script from this idea and its linked research. At least one linked record must have saved research text. Applying the draft is a separate step. It clears approval and moves the piece to the script stage.</p>
    </StudioPageHeader>
    {eligible ? <IdeaReviewStartForm locationId={locationId} workflow="script_brief" ideas={[record]} />
      : <EmptyState title="This piece cannot have a brief" action={<Link href={`/studio/content/${recordId}`} className={formButtonClass({ variant: "secondary" })}>Back to the piece</Link>}>A brief needs an unarchived piece at the idea stage.</EmptyState>}
    <div><Link href="/studio/content/script-briefs" className={formButtonClass({ variant: "ghost", size: "sm" })}>Recent script briefs</Link></div>
  </FormPage>;
}
