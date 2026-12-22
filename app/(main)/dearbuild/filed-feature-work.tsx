"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { associationReviewFor, type LibraryAssociationReview } from "@/lib/build/review-note-association-api";
import type { ContextSession } from "./filed-feature-context";
import { RecentChanges } from "./owner-change-history";
import { ProductTasks, type ProductTaskAccess } from "./owner-chat-pages";
import type { ChatSummary } from "./owner-chat-session";
import type { LookupProduct } from "./owner-lookup-read";
import type { FilingSession } from "./use-comment-filing";

export type FiledWorkAccess = {
  access: ProductTaskAccess;
  products: LookupProduct[];
  open: (product: LookupProduct, row: ChatSummary) => void;
};

type Props = {
  product: LookupProduct; work: FiledWorkAccess; review: LibraryAssociationReview;
  missing: () => void; session: ContextSession; filing: FilingSession;
};

export function FiledFeatureWork(props: Props) {
  const [expanded, setExpanded] = useState(false);
  return <div className="space-y-2">
    <FormButton size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "Hide work and releases" : "Check work and releases"}
    </FormButton>
    {expanded && <FeatureWork {...props} />}
  </div>;
}

function FeatureWork({ product, work, review, missing, session, filing }: Props) {
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Bind the pages to this disclosure. Chat polling must not keep fetching the
  // filing. The parent remounts on a filing change or withdrawal of access.
  const [{ snapshot, read }] = useState(() => {
    const { eventId, current } = review;
    const observations = session.filedComments;
    const version = observations.version();
    const read: ProductTaskAccess["read"] = async (input, signal) => {
      const active = () => mounted.current && !signal.aborted && session.canRequest() && filing.available() &&
        !observations.pending() && observations.version() === version;
      if (!active()) throw Error("Filing unavailable");
      // Let the access boundary handle late denials even after closing the panel.
      const data = await work.access.read(input, new AbortController().signal);
      if (!active()) throw Error("Filing unavailable");
      try {
        const value = await filing.send({ action: "review", eventId });
        if (!active()) throw Error("Filing unavailable");
        const latest = associationReviewFor(eventId, observations.minimum(eventId)).parse(value);
        if (!latest) missing();
        if (!latest || !current || latest.current?.revision !== current.revision ||
            latest.current.disposition !== current.disposition || latest.current.target?.id !== product.id ||
            latest.current.target.revision !== product.revision || latest.choices.partial ||
            !latest.choices.candidates.some(f => f.id === product.id && f.revision === product.revision &&
              f.name === product.name && f.app === product.app)) throw Error("Filing changed");
        return data;
      } catch (error) {
        if (active()) setFailed(true);
        throw error;
      }
    };
    return { snapshot: work.access.snapshot, read };
  });

  async function open(id: string, revision: number) {
    if (pending.current || work.access.busy) return;
    pending.current = true;
    setOpening(true);
    try {
      const data = await read({ action: "read", threadId: id }, new AbortController().signal);
      const row = data.threads.find(item => item.id === id);
      if (!row?.task || data.thread?.id !== id || row.app !== "estio" ||
          row.productId !== product.id || row.productRevision !== revision) throw Error("Task unavailable");
      if (mounted.current) work.open(product, row);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      pending.current = false;
      if (mounted.current) setOpening(false);
    }
  }

  if (failed) return <p role="alert">Couldn’t verify this work. Refresh filing to check again.</p>;
  const busy = work.access.busy || opening;
  const refreshTasks = () => setRefresh(previous => previous + 1);
  return <section aria-label="Feature work and releases" className="min-w-0 space-y-3">
    <p className="fm-meta">Work linked to {product.name} in Estio. This does not confirm delivery of your comment.</p>
    {opening && <p role="status">Checking the task and filing…</p>}
    <ProductTasks key={refresh} access={{ snapshot, read, busy }} product={product} app="estio"
      open={row => row.productRevision && void open(row.id, row.productRevision)} />
    <RecentChanges title={title} snapshot={snapshot} app="estio" product={product}
      read={read} busy={busy} refresh={refreshTasks} refreshTasks={refreshTasks} open={change => {
        if (change.thread && change.product) void open(change.thread, change.product.revision);
      }} />
  </section>;
}
