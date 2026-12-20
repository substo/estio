import { auth } from "@clerk/nextjs/server";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { studioRouteParams } from "@/lib/studio/route-context";
import { getVideoTemplateReview } from "@/lib/studio/video-template";
import { reusableVideoTemplate } from "@/lib/studio/video-template-policy";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { AutoRefresh } from "../../../../../_components/auto-refresh";
import { saveExtractedScriptTemplateAction } from "../../actions";
import { ScriptTemplateForm } from "../../template-form";
import { VideoTemplateEvidence } from "../video-template-evidence";

export const dynamic = "force-dynamic";

export default async function VideoTemplateReviewPage({ params }: { params: Promise<{ reviewId: string }> }) {
  const { locationId, reviewId } = await studioRouteParams(params);
  const [review, state] = await Promise.all([getVideoTemplateReview(locationId, reviewId), auth()]);
  if (!review) notFound();
  const source = review.snapshot.source;
  const working = ["queued", "running"].includes(review.status);
  const path = "/studio/content/templates";
  return <FormPage width="narrow">
    <AutoRefresh active={working} />
    <StudioPageHeader items={[{ label: "Script templates", href: path }, { label: "Video template review" }]}>
      <h1 className="fm-title fm-title--compact">Video template review</h1>
      <p className="fm-lead" style={{ overflowWrap: "anywhere" }}>{source.title}</p>
      <div className="fm-decision">
        <Link href={`/studio/library/${source.id}`} className={formButtonClass({ variant: "surface", size: "sm" })}>Saved video source</Link>
        {review.template_id ? <Link href={`${path}/${review.template_id}`} className={formButtonClass({ variant: "primary", size: "sm" })}>Open saved template</Link> : null}
      </div>
    </StudioPageHeader>
    {review.stale ? <p role="status" className="fm-panel fm-body">The video source changed after this extraction. Review the historical evidence below, or <Link className="fm-link" href={`/studio/library/${source.id}#script`}>start a new extraction</Link>.</p> : null}
    {review.result ? <>
      <VideoTemplateEvidence result={review.result} snapshot={review.snapshot} />
      {!review.template_id && !review.stale && !state.actor && review.result.beats.length ? <section style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="edit-draft">
        <h2 id="edit-draft" className="fm-h3">Edit the template draft</h2>
        <p className="fm-meta">Save the reusable guidance for Location Admin review. Citations stay in this review.</p>
        <ScriptTemplateForm initial={reusableVideoTemplate(review.result)}
          action={saveExtractedScriptTemplateAction.bind(null, locationId, reviewId, randomUUID(), randomUUID())} />
      </section> : null}
    </> : <section className="fm-panel fm-body" style={{ padding: "1.25rem" }} aria-label="Extraction status">
      {working ? <p role="status">{review.status === "queued" ? "Template extraction is queued." : "Template extraction is running. This page refreshes by itself."}</p> :
        <p role="alert" className={review.last_error_message ? "fm-note" : undefined}>{review.last_error_message ?? "The extraction ended without a proposal."}</p>}
      {!working ? <div><Link className={formButtonClass({ variant: "secondary", size: "sm" })} href={`/studio/library/${source.id}#script`}>Back to extraction options</Link></div> : null}
    </section>}
  </FormPage>;
}
