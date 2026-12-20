import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioTime } from "../../../_components/studio-time";
import { getStudioAccess } from "@/lib/studio/access";
import { notFound } from "next/navigation";
import { listStudioContent } from "@/lib/studio/content";
import { listStudioIdeaReviews } from "@/lib/studio/idea-review";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage, ListRow } from "@/components/form/content";
import { IdeaReviewStartForm } from "./start-form";
export const dynamic = "force-dynamic";
export default async function IdeaReviewsPage({ params }: { params: Promise<{  }> }) {
  const { locationId } = await studioRouteParams(params); const timeZone = (await getStudioAccess(locationId))?.timeZone;
  const [content, history] = await Promise.all([listStudioContent(locationId), listStudioIdeaReviews(locationId)]);
  if (!content || !history) notFound();
  const candidates = content.records.filter(r => r.stage === "idea" && !r.archived);
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: "Idea review" }]}>
      <h1 className="fm-title fm-title--compact">Idea review</h1>
      <p className="fm-lead">Compare audience relevance, evidence, timeliness, differentiation and production ease. You get one recommendation and its main verification gap. A person decides what happens next.</p>
    </StudioPageHeader>
    <section aria-labelledby="start-review" style={{ display: "grid", gap: "0.75rem" }}>
      <h2 id="start-review" className="fm-h3">Review ideas</h2>
      <p className="fm-meta">{candidates.length > 50 ? "Choose from the 50 most recently updated ideas. " : ""}Recommendations are advisory. They do not change content or approvals.</p>
      <IdeaReviewStartForm locationId={locationId} ideas={candidates.slice(0, 50)} />
    </section>
    <section aria-labelledby="recent-reviews" style={{ display: "grid", gap: "0.5rem" }}>
      <h2 id="recent-reviews" className="fm-h3">Recent reviews</h2>
      {history.reviews.length ? <div className="fm-list">{history.reviews.map(r => <ListRow key={r.id} href={`/studio/content/idea-reviews/${r.id}`} title={<StudioTime value={r.created_at} timeZone={timeZone} />} sub={r.completed_at ? "Result saved" : "Open to see its status"} />)}</div>
        : <EmptyState title="No reviews yet">Choose one or more ideas above to compare them.</EmptyState>}
    </section>
  </FormPage>;
}
