"use client";

import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton } from "@/components/form";
import type { ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import { describeRoutingPreview, routingPreviewFor, routingPreviewRequest, type OwnerRoutingPreview } from "@/lib/build/routing-owner-preview-api";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest, type RoutingStatus } from "@/lib/build/routing-owner-status-api";
import { BuildRequestError } from "./access-boundary";
import type { ProductMemorySession } from "./product-memory";
import type { FilingSession } from "./use-comment-filing";

type Check = { state: "loading" | "changed" | "conflict" | "invalid" | "unavailable" | "preview-invalid" | "preview-unavailable" }
  | { state: "ready" | "previewing"; data: RoutingStatus; version: number; advice?: OwnerRoutingPreview["advice"] };
const disableOn404 = { disableOn404: true };

export function useCommentDelivery({ eventId, session, filing, visible, comparisonPending, disable, missing, conflict }: {
  eventId: string;
  session: ProductMemorySession;
  filing: FilingSession;
  visible: boolean;
  comparisonPending: boolean;
  disable: () => void;
  missing: () => void;
  conflict: () => void;
}) {
  const [check, setCheck] = useState<Check>();
  const pending = useRef<symbol | null>(null);
  const filingPending = filing.pending(eventId);
  const { filedComments } = session;
  const readMinimum = () => filedComments.minimum(eventId);
  const version = useSyncExternalStore(filedComments.subscribe, filedComments.version, filedComments.version);
  const minimum = useSyncExternalStore(filedComments.subscribe, readMinimum, readMinimum);
  const blocked = !visible || comparisonPending || filingPending || filedComments.pending();
  const stale = check && "data" in check &&
    (check.version !== version || (check.data.current?.revision ?? 0) < minimum);
  useLayoutEffect(() => () => { pending.current = null; }, []);
  useLayoutEffect(() => {
    // Let an existing delivery read update the shared filing floor while guidance is open.
    if (stale || (!visible && check && "data" in check)) {
      pending.current = null;
      setCheck({ state: "changed" });
    }
  }, [visible, check, stale]);

  function invalidate() {
    pending.current = null;
    setCheck(previous => previous && { state: "changed" });
  }

  function close() {
    pending.current = null;
    setCheck(undefined);
  }

  async function run(kind: "delivery" | "preview") {
    if (blocked || filedComments.pending() || !session.canRequest() || check?.state === "invalid") return;
    const previous = kind === "preview" && check?.state === "ready" ? check : undefined;
    if (kind === "preview" && (!previous || pending.current || previous.version !== filedComments.version()
      || (previous.data.current?.revision ?? 0) < readMinimum())) return;
    const token = Symbol();
    pending.current = token;
    const started = filedComments.version();
    const active = () => pending.current === token && session.canRequest();
    const changed = () => filedComments.version() !== started || filedComments.pending();
    setCheck(previous ? { ...previous, advice: undefined, state: "previewing" } : { state: "loading" });
    try {
      // Keep obsolete reads under the shared access signal so late denials still apply.
      if (previous) {
        const classificationRevision = previous.data.current?.revision ?? 0;
        const input = routingPreviewRequest.parse({ action: "preview-review-note-routing", eventId, classificationRevision });
        const value = await session.request(input, disableOn404);
        if (!active()) return;
        if (changed() || classificationRevision < readMinimum()) return setCheck({ state: "changed" });
        const result = routingPreviewFor(eventId, classificationRevision).parse(value);
        if (result === null) return missing();
        setCheck({ ...previous, state: "ready", advice: result.advice, data: { ...previous.data, delivery: result.delivery } });
        return;
      }
      const input = routingStatusRequest.parse({ action: "read-review-note-routing", eventId });
      const value = await session.request(input);
      if (!active()) return;
      const needsRefresh = changed();
      const data = routingStatusFor(eventId, readMinimum()).parse(value);
      if (data?.current) filedComments.remember(eventId, data.current.revision, true);
      if (needsRefresh) return setCheck({ state: "changed" });
      if (data === null) return missing();
      setCheck({ state: "ready", data, version: filedComments.version() });
    } catch (error) {
      if (error instanceof BuildRequestError && error.status === 404) disable();
      else if (active()) {
        if (error instanceof BuildRequestError && error.status === 409) {
          conflict();
          setCheck({ state: "conflict" });
        } else {
          const invalid = error instanceof BuildRequestError && error.status === 400;
          setCheck({ state: kind === "preview" ? (invalid ? "preview-invalid" : "preview-unavailable")
            : (invalid ? "invalid" : "unavailable") });
        }
      }
    } finally {
      if (pending.current === token) pending.current = null;
    }
  }

  return { check: stale ? { state: "changed" } as const : check, blocked, filingPending, close, invalidate,
    refresh: () => void run("delivery"), preview: () => void run("preview") };
}

export function CommentDelivery({ delivery, comparison }: {
  delivery: ReturnType<typeof useCommentDelivery>;
  comparison?: ReviewNoteFeatures;
}) {
  const content = useId();
  const { check, blocked, refresh, preview, close } = delivery;
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <FormButton size="sm" aria-expanded={!!check} aria-controls={check ? content : undefined}
        aria-disabled={!check && blocked} onClick={check ? close : refresh}>
        {check ? "Hide delivery check" : "Check delivery"}
      </FormButton>
      {check && <FormButton size="sm" aria-controls={content} aria-disabled={blocked || check.state !== "ready"}
        onClick={preview}>Preview routing</FormButton>}
    </div>
    {delivery.filingPending && <p role="status" className="fm-meta">Waiting for the filing request to finish.</p>}
    {check && <section id={content} aria-label="Delivery check"
      className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      <div role="status">
        {check.state === "loading" && <p>Checking delivery…</p>}
        {check.state === "previewing" && <p>Checking routing advice…</p>}
        {check.state === "changed" && <p>Refresh delivery to check the latest assignment and delivery evidence.</p>}
        {check.state === "ready" && <DeliveryResult status={check.data} comparison={comparison} advice={check.advice} />}
      </div>
      {check.state === "conflict" && <p role="alert">A change was in progress. Refresh delivery to check again.</p>}
      {check.state === "invalid" && <p role="alert">DearBuild couldn’t request the delivery check. Reopen this comment to try again.</p>}
      {check.state === "unavailable" && <p role="alert">Couldn’t check delivery. Use Refresh delivery to try again.</p>}
      {check.state === "preview-invalid" && <p role="alert">DearBuild couldn’t request routing advice. Refresh delivery before trying again.</p>}
      {check.state === "preview-unavailable" && <p role="alert">Routing advice is unavailable. Refresh delivery before trying again.</p>}
      {check.state !== "invalid" && <FormButton size="sm" aria-disabled={blocked} onClick={refresh}>Refresh delivery</FormButton>}
    </section>}
  </div>;
}

const disposition = { idea: "Idea", request: "Request", undecided: "Undecided" };

function DeliveryResult({ status, comparison, advice }: {
  status: RoutingStatus; comparison?: ReviewNoteFeatures; advice?: OwnerRoutingPreview["advice"];
}) {
  const { current } = status;
  const target = current?.target;
  const feature = target?.comparison === "matched" && comparison?.eventId === status.eventId && !comparison.partial
    ? comparison.candidates.find(candidate => candidate.id === target.id && candidate.revision === target.revision)
    : undefined;
  return <dl className="space-y-2">
    <div>
      <dt className="font-medium">Current assignment at last check</dt>
      <dd>
        {current ? <>
          <p>Change {current.revision} · {disposition[current.disposition]}</p>
          {target ? <>
            <p>{feature?.name ?? target.id} · Product revision {target.revision}</p>
            {target.comparison !== "matched" && <p>Review the filing. {target.comparison === "stale"
              ? "The feature comparison changed." : "DearBuild couldn’t verify the feature comparison."}</p>}
            {target.comparison === "matched" && !feature && <p>Use Compare features to check the feature name.</p>}
          </> : <p>Unfiled · Assignment removed</p>}
        </> : <p>Unfiled · No changes yet</p>}
      </dd>
    </div>
    {advice && <div>
      <dt className="font-medium">Routing advice</dt>
      <dd>{describeRoutingPreview({ advice })}</dd>
    </div>}
    <div>
      <dt className="font-medium">Delivery evidence</dt>
      <dd>{describeRoutingDelivery(status)}</dd>
    </div>
  </dl>;
}
