import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStudioLibraryRecord } from "@/lib/studio/library";
import { getKnowledgeExtractionInputs, getLatestKnowledgeOutline } from "@/lib/studio/knowledge-extraction";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { ExtractionStartForm } from "../../../knowledge/extractions/extraction-forms";
export const dynamic = "force-dynamic";
export default async function StartExtraction({ params }: { params: Promise<{ recordId: string }> }) {
  const { locationId, recordId } = await studioRouteParams(params);
  const found = await getStudioLibraryRecord(locationId, recordId);
  if (found?.record.kind === "reference" && !found.record.archived) redirect(`/studio/library/${recordId}#knowledge`);
  const data = await getKnowledgeExtractionInputs(locationId, recordId);
  if (!data) notFound();
  const latest = await getLatestKnowledgeOutline(locationId, recordId);
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Knowledge extractions", href: "/studio/knowledge/extractions" }, { label: "Extract knowledge" }]}>
      <h1 className="fm-title fm-title--compact">Extract knowledge: {data.source.title}</h1>
      <p className="fm-lead">Turn saved source evidence into topics and cited takeaways that you can review.</p>
    </StudioPageHeader>
    {latest ? <div><Link className={formButtonClass({ size: "sm" })} href={`/studio/knowledge/extractions/${latest.id}`}>Open latest knowledge review</Link></div> : null}
    {data.inputs.length ? <ExtractionStartForm source={data.source} inputs={data.inputs} />
      : <EmptyState title="Nothing to extract from yet">Save source text, import source units, or finish an authorized upload transcription. Then you can extract knowledge.</EmptyState>}
  </FormPage>;
}
