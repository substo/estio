"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import type { ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest, type RoutingStatus } from "@/lib/build/routing-owner-status-api";
import { BuildRequestError } from "./access-boundary";
import type { ProductMemorySession } from "./product-memory";
import type { FilingSession } from "./use-comment-filing";

type Check = { state: "loading" | "changed" | "conflict" | "invalid" | "unavailable" }
  | { state: "ready"; data: RoutingStatus };

export function useCommentDelivery({ eventId, session, filing, comparisonPending, disable, missing, conflict }: {
  eventId: string;
  session: ProductMemorySession;
  filing: FilingSession;
  comparisonPending: boolean;
  disable: () => void;
  missing: () => void;
  conflict: () => void;
}) {
  const [check, setCheck] = useState<Check>();
  const pending = useRef<symbol | null>(null);
  const writing = filing.writing(eventId);
  const blocked = comparisonPending || writing;
  useLayoutEffect(() => () => { pending.current = null; }, []);

  function invalidate() {
    pending.current = null;
    setCheck(previous => previous && { state: "changed" });
  }

  function close() {
    pending.current = null;
    setCheck(undefined);
  }

  async function refresh() {
    if (blocked || !session.canRequest() || check?.state === "invalid") return;
    const token = Symbol();
    pending.current = token;
    const active = () => pending.current === token && session.canRequest();
    setCheck({ state: "loading" });
    try {
      const input = routingStatusRequest.parse({ action: "read-review-note-routing", eventId });
      // Keep obsolete reads under the shared access signal so late denials still apply.
      const value = await session.request(input);
      if (!active()) return;
      const { filedComments } = session;
      const data = routingStatusFor(eventId, filedComments.minimum(eventId)).parse(value);
      if (data === null) return missing();
      if (data.current) filedComments.remember(eventId, data.current.revision, true);
      setCheck({ state: "ready", data });
    } catch (error) {
      if (error instanceof BuildRequestError && error.status === 404) disable();
      else if (active()) {
        if (error instanceof BuildRequestError && error.status === 409) {
          conflict();
          setCheck({ state: "conflict" });
        } else {
          setCheck({ state: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "unavailable" });
        }
      }
    } finally {
      if (pending.current === token) pending.current = null;
    }
  }

  return { check, blocked, writing, refresh, close, invalidate };
}

export function CommentDelivery({ delivery, comparison }: {
  delivery: ReturnType<typeof useCommentDelivery>;
  comparison?: ReviewNoteFeatures;
}) {
  const content = useId();
  const { check, blocked, refresh, close } = delivery;
  return <div className="space-y-2">
    <FormButton size="sm" aria-expanded={!!check} aria-controls={check ? content : undefined}
      aria-disabled={!check && blocked} onClick={check ? close : refresh}>
      {check ? "Hide delivery check" : "Check delivery"}
    </FormButton>
    {delivery.writing && <p role="status" className="fm-meta">Waiting for the filing request to finish.</p>}
    {check && <section id={content} aria-label="Delivery check"
      className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      <div role="status">
        {check.state === "loading" && <p>Checking delivery…</p>}
        {check.state === "changed" && <p>Refresh delivery to check the latest assignment and delivery evidence.</p>}
        {check.state === "ready" && <DeliveryResult status={check.data} comparison={comparison} />}
      </div>
      {check.state === "conflict" && <p role="alert">A change was in progress. Refresh delivery to check again.</p>}
      {check.state === "invalid" && <p role="alert">DearBuild couldn’t request the delivery check. Reopen this comment to try again.</p>}
      {check.state === "unavailable" && <p role="alert">Couldn’t check delivery. Use Refresh delivery to try again.</p>}
      {check.state !== "invalid" && <FormButton size="sm" aria-disabled={blocked} onClick={refresh}>Refresh delivery</FormButton>}
    </section>}
  </div>;
}

const disposition = { idea: "Idea", request: "Request", undecided: "Undecided" };

function DeliveryResult({ status, comparison }: { status: RoutingStatus; comparison?: ReviewNoteFeatures }) {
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
    <div>
      <dt className="font-medium">Delivery evidence</dt>
      <dd>{describeRoutingDelivery(status)}</dd>
    </div>
  </dl>;
}
