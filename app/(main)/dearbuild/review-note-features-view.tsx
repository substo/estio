"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import { reviewNoteFeaturesFor, reviewNoteFeaturesRequest, type ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import { BuildRequestError } from "./access-boundary";
import type { ProductMemorySession } from "./product-memory";
import type { FilingSession } from "./use-comment-filing";
import { CommentDelivery, useCommentDelivery, type RoutingClarificationAdapter } from "./review-note-delivery";
import { CommentFiling } from "./review-note-filing";
import { readReviewOverview, reviewFeatureIsCurrent, ReviewNoteOverview, type ReviewFeature, type ReviewOverview } from "./review-note-overview";

type Comparison = { status: "loading" | "unavailable" | "invalid" | "missing" | "changed" }
  | { status: "ready"; result: ReviewNoteFeatures };

const reasons = {
  "linked-name": "Suggested feature. The comment or goal names it, and the saved control fits the action.",
  "linked-alias": "Suggested feature. The comment or goal uses an approved alternate name, and the saved control fits the action.",
  "multiple-features": "Several features fit this Library page. Compare their purposes.",
  "page-or-region": "The comment covers the page or an area. It gives no specific Library control to check.",
  "placement-uncertain": "The saved control conflicts with the feature’s action or gives too little evidence to match it.",
  "weak-text": "The comment and goal give too little evidence to match the feature by name.",
  "competing-actions": "The saved control and the text point to competing Library actions.",
  "changed-revision": "The Product scan and the saved comment have different revisions. Check the current feature.",
  "library-unavailable": "Results are incomplete. DearBuild couldn’t verify the Library page in Product.",
  "incomplete-links": "Results are incomplete. Some Library links need review.",
  "limit": "Results are incomplete. The comparison reached its limit.",
  "no-feature": "DearBuild found no eligible feature for this Library page.",
} satisfies Record<ReviewNoteFeatures["reason"], string>;

const matches = {
  name: "Uses the current feature name.",
  alias: "Uses an approved alternate name.",
  "weak-name": "Uses a short or common feature name.",
  "weak-alias": "Uses a short or common alternate name.",
  none: "No feature name or approved alternate name found.",
} satisfies Record<ReviewFeature["match"], string>;

const placements = {
  consistent: "The saved control fits this type of action.",
  conflict: "The saved control points to a different type of action.",
  unknown: "The saved target gives no clear match.",
} satisfies Record<ReviewFeature["placement"], string>;

export function ReviewNoteFeaturesView({ eventId, session, disable, filing, missing, visible, clarification, children }: {
  eventId: string;
  session: ProductMemorySession;
  disable: () => void;
  filing: FilingSession;
  missing: () => void;
  visible: boolean;
  clarification?: RoutingClarificationAdapter;
  children: ReactNode;
}) {
  const [comparison, setComparison] = useState<Comparison>();
  const [overview, setOverview] = useState<ReviewOverview>();
  const pending = useRef<symbol | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const compareButton = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const inspecting = !!overview;
  const delivery = useCommentDelivery({
    eventId, session, filing, disable, missing, visible, clarification, comparisonPending: comparison?.status === "loading",
    conflict: () => setComparison(previous => previous && { status: "changed" }),
  });
  const changed = overview && (overview.status === "loading" || overview.status === "ready") &&
    !reviewFeatureIsCurrent(session, overview.feature);

  useLayoutEffect(() => () => { pending.current = null; }, []);
  useLayoutEffect(() => {
    if (changed) {
      pending.current = null;
      setOverview({ feature: overview.feature, status: "changed" });
    }
  }, [changed, overview]);
  useLayoutEffect(() => {
    if (!inspecting && opener.current) {
      const restore = opener.current.isConnected ? opener.current : compareButton.current;
      restore?.focus();
      opener.current = null;
    }
  }, [inspecting]);

  async function compare() {
    if (pending.current || !session.canRequest() || comparison?.status === "invalid") return;
    delivery.invalidate();
    const token = Symbol();
    pending.current = token;
    const current = () => pending.current === token && session.canRequest();
    setComparison({ status: "loading" });
    try {
      const input = reviewNoteFeaturesRequest.parse({ action: "suggest-review-note-features", eventId });
      const value = await session.request(input);
      if (!current()) return;
      const result = reviewNoteFeaturesFor(eventId).parse(value);
      setComparison(result ? { status: "ready", result } : { status: "missing" });
    } catch (error) {
      if (error instanceof BuildRequestError && error.status === 404) disable();
      else if (current()) setComparison({ status: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "unavailable" });
    } finally {
      if (pending.current === token) pending.current = null;
    }
  }

  async function inspect(feature: ReviewFeature, button?: HTMLButtonElement) {
    if (pending.current || !session.canRequest()) return;
    delivery.invalidate();
    if (button) opener.current = button;
    const token = Symbol();
    pending.current = token;
    const active = () => pending.current === token && session.canRequest();
    try {
      await readReviewOverview(feature, session, disable, active, setOverview);
    } finally {
      if (pending.current === token) pending.current = null;
    }
  }

  function back() {
    pending.current = null;
    if (changed || overview?.status === "changed") setComparison({ status: "changed" });
    setOverview(undefined);
  }

  return <>
    <div hidden={inspecting}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-3">{children}</div>
        <CommentFiling session={visible && !inspecting ? session : undefined} eventId={eventId} filing={filing} canRequest={session.canRequest} missing={missing}
          onReview={delivery.invalidate} delivery={<CommentDelivery delivery={delivery}
            comparison={comparison?.status === "ready" ? comparison.result : undefined} />}>
          <section aria-labelledby={heading} className="space-y-3">
            <h3 id={heading} className="font-medium">Library features</h3>
            <FormButton ref={compareButton} size="sm" onClick={() => void compare()}
              aria-disabled={comparison?.status === "loading" || comparison?.status === "invalid"}>Compare features</FormButton>
            {comparison?.status === "loading" && <p role="status">Checking Library features…</p>}
            {comparison?.status === "invalid" && <p role="alert">DearBuild couldn’t request the feature comparison.</p>}
            {comparison?.status === "unavailable" && <p role="alert">Couldn’t load the feature comparison. Use Compare features to try again.</p>}
            {comparison?.status === "missing" && <p role="status">Feature comparison is unavailable for this saved comment.</p>}
            {comparison?.status === "changed" && <p role="status">Product changed. Use Compare features to check the latest choices.</p>}
            {comparison?.status === "ready" && <>
              <p role="status">{reasons[comparison.result.reason]}</p>
              {comparison.result.candidates.length > 0 && <>
                <p className="fm-meta">Viewing a feature leaves the filing unchanged.</p>
                <ul className="space-y-2">
                  {comparison.result.candidates.map(feature => <FeatureChoice key={feature.id} feature={feature}
                    inspect={button => void inspect(feature, button)} />)}
                </ul>
              </>}
            </>}
          </section>
        </CommentFiling>
      </div>
    </div>
    {overview && <ReviewNoteOverview read={changed ? { feature: overview.feature, status: "changed" } : overview}
      back={back} retry={() => void inspect(overview.feature)} />}
  </>;
}

function FeatureChoice({ feature, inspect }: { feature: ReviewFeature; inspect: (button: HTMLButtonElement) => void }) {
  const id = useId();
  return <li className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    <h4 id={id} className="font-medium">{feature.name}</h4>
    <p className="whitespace-pre-wrap">{feature.purpose}</p>
    <dl className="space-y-1">
      <div><dt className="fm-meta">Library link</dt><dd>{feature.link === "verified" ? "Verified in Product." : "Described by the owner."}</dd></div>
      <div><dt className="fm-meta">Comment and goal</dt><dd>{matches[feature.match]}</dd></div>
      <div><dt className="fm-meta">Saved target</dt><dd>{placements[feature.placement]}</dd></div>
    </dl>
    <FormButton size="sm" aria-describedby={id} onClick={event => inspect(event.currentTarget)}>View Product overview</FormButton>
  </li>;
}
