"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton } from "@/components/form";
import { readWithLibraryCheck, type CheckedRead } from "@/lib/build/library-owner-check-api";
import { featureCommentPageFor, type FeatureCommentPage } from "@/lib/build/feature-comments-api";
import { ownerOverview, type OwnerOverview } from "@/lib/build/product-overview-api";
import { reviewNoteDetail, type ReviewNoteDetail } from "@/lib/build/review-history-api";
import { associationReviewFor, type LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import type { ProductMemorySession } from "./product-memory";
import { FiledFeatureWork, type FiledWorkAccess } from "./filed-feature-work";
import { OverviewGuidance } from "./product-overview";
import type { FilingSession } from "./use-comment-filing";

type Reference = FeatureCommentPage["items"][number];
type Path = readonly (string | null)[];
type Result = CheckedRead<OwnerOverview> & { page: FeatureCommentPage; path: Path; original?: NonNullable<ReviewNoteDetail> };
type Read = { version: number; state: "loading" | "changed" | "failed" } |
  { version: number; state: "ready"; result: Result; pageTurn: boolean };
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
export type ContextSession = Pick<ProductMemorySession, "request" | "canRequest" | "filedComments"> & { work?: FiledWorkAccess };

export function FiledFeatureContext({ review, session, filing, missing }: {
  review: LibraryAssociationReview; session: ContextSession; filing: FilingSession; missing: () => void;
}) {
  const { productEvidence } = useBuildRequests();
  const { eventId, current } = review;
  const feature = review.choices.candidates.find(f => f.id === current?.target?.id && f.revision === current.target.revision);
  const observations = session.filedComments;
  const version = useSyncExternalStore(observations.subscribe, observations.version, observations.version);
  const [read, setRead] = useState<Read>();
  const operation = useRef<symbol | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const opened = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (trigger.current !== document.activeElement || read?.state !== "ready") return;
    if (opened.current) opened.current.focus();
    else if (read.pageTurn) heading.current?.focus();
  }, [read]);
  useLayoutEffect(() => () => { operation.current = null; }, []);
  if (!current?.target || !feature || review.comparison !== "matched") return null;
  const target = { id: feature.id, revision: feature.revision, app: "estio" } as const;
  const changed = current.revision < observations.minimum(eventId) || read?.state === "changed" ||
    (!!read && read.version !== version);
  const result = !changed && read?.state === "ready" ? read.result : undefined;
  const related = result?.page.items.filter(item => item.eventId !== eventId && item.disposition === "request");

  function close() {
    operation.current = null;
    setRead(undefined);
    trigger.current?.focus();
  }

  // Fetch private prose only for an explicitly selected request. Recheck
  // its membership after reading it, then recheck the original filing last.
  async function check(boundaries?: Path, selected?: Reference) {
    if (changed || !current || !feature || !session.canRequest() || !filing.available() || observations.pending()) return;
    const token = Symbol();
    operation.current = token;
    const active = () => operation.current === token && session.canRequest() && filing.available() &&
      observations.version() === version && !observations.pending();
    const stale = () => setRead({ version, state: "changed" });
    setRead({ version, state: "loading" });
    trigger.current?.focus();
    try {
      const context = readWithLibraryCheck(ownerOverview, await productEvidence({ action: "overview", target }));
      if (!active()) return;
      const { subject } = context.guidance;
      if (subject.id !== target.id || subject.revision !== target.revision || subject.app !== target.app ||
          subject.kind !== "feature" || subject.scope !== feature.app || subject.name !== feature.name) return stale();

      let original: Result["original"];
      if (selected) {
        const note = reviewNoteDetail.parse(await session.request({ action: "read-review-note", eventId: selected.eventId }));
        if (!active()) return;
        if (!note || note.eventId !== selected.eventId || note.recordedAt !== selected.recordedAt) return stale();
        original = note;
      }
      const path = boundaries ?? [null];
      const after = path.at(-1) ?? null;
      const page = featureCommentPageFor(target, after).parse(await session.request({ action: "feature-comments", target, after }));
      if (!active()) return;
      if (page.next && path.includes(page.next)) return stale();
      for (const item of page.items) {
        if (item.classificationRevision < observations.minimum(item.eventId)) return stale();
        observations.remember(item.eventId, item.classificationRevision);
      }
      if (selected && !featureCommentPageFor(target, after, selected).safeParse(page).success) return stale();
      const row = page.items.find(item => item.eventId === eventId);
      if (row ? row.classificationRevision !== current.revision || row.featureRevision !== target.revision ||
          row.disposition !== current.disposition : after === null && !page.next && !page.incomplete) return stale();

      const value = await filing.send({ action: "review", compare: true, eventId });
      if (!active()) return;
      const latest = associationReviewFor(eventId, observations.minimum(eventId)).parse(value);
      if (!latest) return missing();
      if (latest.comparison !== "matched" || latest.current?.revision !== current.revision || latest.current.target?.id !== target.id ||
          latest.current.target.revision !== target.revision || !latest.choices.candidates.some(f =>
            f.id === feature.id && f.revision === feature.revision && f.name === feature.name && f.app === feature.app) ||
          page.items.some(item => item.classificationRevision < observations.minimum(item.eventId))) return stale();
      setRead({ version, state: "ready", pageTurn: !!boundaries && !selected, result: { ...context, page, path, original } });
    } catch (error) {
      if (!active()) return;
      if (error instanceof BuildRequestError && error.status === 409) return stale();
      setRead({ version, state: "failed" });
    }
  }

  const work = session.work;
  const product = work?.products.find(item => item.kind === "feature" && item.id === feature.id &&
    item.revision === feature.revision && item.app === feature.app && item.name === feature.name);
  return <section aria-label="Feature guidance and requests" className="space-y-2">
    {!changed && work && product && !review.choices.partial && !observations.pending() &&
      <FiledFeatureWork key={[eventId, current.revision, version].join("/")} product={product}
        work={work} review={review} missing={missing} session={session} filing={filing} />}
    <FormButton ref={trigger} size="sm" aria-expanded={!!read} onClick={read ? close : () => void check()}
      disabled={!read && changed}>{read ? "Hide guidance and requests" : "Check guidance and requests"}</FormButton>
    {changed ? <p role="alert">The filing or feature changed. Refresh filing to check again.</p> : <>
      {read?.state === "failed" && <p role="alert">Couldn’t check guidance and requests.</p>}
      {read?.state === "loading" && <p role="status">Checking the feature and filings…</p>}
      {read && read.state !== "loading" && <FormButton size="sm" onClick={() => void check()}>Check again</FormButton>}
      {result && related && <>
        <p className="fm-meta">At last check · {feature.name} · Estio</p>
        <OverviewGuidance overview={result.guidance} check={result.check} heading="h4" />
        <h4 className="font-medium" ref={heading} tabIndex={-1}>Other requests for this feature</h4>
        {(result.path.length > 1 || result.page.next) && <div className="flex flex-wrap items-center gap-2">
          <span className="fm-meta">Filings · Page {result.path.length}</span>
          {result.path.length > 1 && <FormButton size="sm"
            onClick={() => void check(result.path.slice(0, -1))}>Newer filings</FormButton>}
          {result.page.next && <FormButton size="sm"
            onClick={() => void check([...result.path, result.page.next])}>Older filings</FormButton>}
        </div>}
        {!related.length && <p>No other requests found on this page.</p>}
        {result.page.incomplete && <p>Some filings could not be verified.</p>}
        {related.map((item, index) => <div key={item.eventId} className="space-y-1">
          <FormButton size="sm" onClick={() => void check(result.path, item)}>Read request {index + 1}</FormButton>
          <p className="fm-meta"><time dateTime={item.recordedAt}>{date.format(new Date(item.recordedAt))}</time>
            {item.relation === "historical" && " · Earlier feature revision"}</p>
          {result.original?.eventId === item.eventId && <div ref={opened} tabIndex={-1} role="group"
            aria-label={"Request " + (index + 1)} className="space-y-1 whitespace-pre-wrap rounded-lg bg-form-soft p-2">
            <p>{result.original.comment}</p>
            {result.original.goal && <p>Goal · {result.original.goal}</p>}
          </div>}
        </div>)}
      </>}
    </>}
  </section>;
}
