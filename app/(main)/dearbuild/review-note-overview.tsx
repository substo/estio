"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { FormButton } from "@/components/form";
import { ownerOverview, ownerOverviewRequest, type OwnerOverview } from "@/lib/build/product-overview-api";
import type { ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import { BuildRequestError } from "./access-boundary";
import { memoryKey } from "./memory-page";
import type { ProductMemorySession } from "./product-memory";
import { OverviewSections } from "./product-overview";

export type ReviewFeature = ReviewNoteFeatures["candidates"][number];
export type ReviewOverview = { feature: ReviewFeature } & (
  { status: "checking" | "loading" | "unavailable" | "invalid" | "changed" }
  | { status: "ready"; overview: OwnerOverview }
);

function target(feature: ReviewFeature) {
  return { subjectId: feature.id, nodeRevision: feature.revision, kind: "feature", app: "estio" } as const;
}

export function reviewFeatureIsCurrent(session: ProductMemorySession, feature: ReviewFeature) {
  return session.targetIsCurrent(target(feature), { name: feature.name, availableIn: feature.app });
}

export async function readReviewOverview(feature: ReviewFeature, session: ProductMemorySession, disable: () => void,
  active: () => boolean, show: (result: ReviewOverview) => void) {
  const display = (status: Exclude<ReviewOverview["status"], "ready">) => show({ feature, status });
  const exact = () => reviewFeatureIsCurrent(session, feature);
  const key = memoryKey(target(feature));
  if (!exact()) {
    display("checking");
    const nodes = await session.refreshProduct();
    if (!active()) return;
    if (!nodes && !exact()) return display("unavailable");
    if (!exact()) return display("changed");
  }
  if (session.rejectedOverviews.has(key)) return display("invalid");
  display("loading");
  try {
    const input = ownerOverviewRequest.parse({ action: "overview", target: { id: feature.id, revision: feature.revision, app: "estio" } });
    const value = await session.request(input);
    if (!active()) return;
    if (!exact()) return display("changed");
    const overview = ownerOverview.parse(value);
    const { subject } = overview;
    if (subject.id !== feature.id || subject.revision !== feature.revision || subject.app !== "estio" ||
        subject.kind !== "feature" || subject.scope !== feature.app || subject.name !== feature.name) return display("unavailable");
    show({ feature, status: "ready", overview });
  } catch (error) {
    // The shared boundary still sees denials after the owner leaves this view.
    if (error instanceof BuildRequestError && error.status === 404) return disable();
    if (!active()) return;
    if (!exact()) return display("changed");
    if (error instanceof BuildRequestError && error.status === 409) {
      display("changed");
      void session.refreshProduct();
    } else if (error instanceof BuildRequestError && error.status === 400) {
      session.rejectedOverviews.add(key);
      display("invalid");
    } else display("unavailable");
  }
}

export function ReviewNoteOverview({ read, back, retry }: {
  read: ReviewOverview;
  back: () => void;
  retry: () => void;
}) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  return <section aria-labelledby={title} className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
    <FormButton size="sm" onClick={back}>Back to saved comment</FormButton>
    <div>
      <h3 id={title} ref={heading} tabIndex={-1} className="font-semibold">Product overview</h3>
      {read.status === "ready" && <p>{read.overview.subject.name} · Estio · Product revision {read.overview.subject.revision}</p>}
    </div>
    {(read.status === "checking" || read.status === "loading") && <p role="status">Checking the current Product overview…</p>}
    {read.status === "changed" && <p role="alert">This feature no longer matches the current Product record. Return to the comment and compare features again.</p>}
    {read.status === "invalid" && <p role="alert">DearBuild couldn’t request this Product overview.</p>}
    {read.status === "unavailable" && <>
      <p role="alert">Couldn’t load the Product overview.</p>
      <FormButton size="sm" onClick={() => { heading.current?.focus(); retry(); }}>Retry overview</FormButton>
    </>}
    {read.status === "ready" && <OverviewSections overview={read.overview} level={4} />}
  </section>;
}
