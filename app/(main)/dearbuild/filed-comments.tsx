"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton, FormDialog, ListRowButton } from "@/components/form";
import { featureCommentsFor, featureCommentsRequest, type FeatureComments } from "@/lib/build/feature-comments-api";
import { readReviewNoteRequest, reviewNoteDetail, type ReviewNoteDetail } from "@/lib/build/review-history-api";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest, type RoutingStatus } from "@/lib/build/routing-owner-status-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError } from "./access-boundary";
import { memoryTarget } from "./memory-page";
import type { ProductMemorySession } from "./product-memory";
import { selectTalkSubject } from "./talk-selection";

type Reference = FeatureComments["items"][number];
type OpenComment = { reference: Reference; note: NonNullable<ReviewNoteDetail>; routing: RoutingStatus };
type View =
  | { kind: "loading" | "unavailable" | "invalid" | "product-changed" }
  | { kind: "list"; index: FeatureComments; changed?: boolean }
  | { kind: "checking"; index: FeatureComments }
  | { kind: "detail"; index: FeatureComments; comment: OpenComment };
type Read = { version: number; view: View };

const disposition = { idea: "Idea", request: "Request", undecided: "Undecided" };
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const disableOn404 = { disableOn404: true };
const reviewLabel = ({ relation }: Reference) => relation === "historical"
  ? "Historical revision · Review required" : "Review required";

function RecordedTime({ at }: { at: string }) {
  return <time dateTime={at}>{dateTime.format(new Date(at))}</time>;
}

function sameReference(a: Reference, b: Reference) {
  return a.eventId === b.eventId && a.recordedAt === b.recordedAt && a.classificationRevision === b.classificationRevision &&
    a.disposition === b.disposition && a.featureRevision === b.featureRevision && a.relation === b.relation;
}

export function FiledComments({ node, app, session, navigation }: {
  node: WorkspaceNode;
  app?: "estio" | "substo";
  session: ProductMemorySession;
  navigation: symbol;
}) {
  const subject = selectTalkSubject(node, app);
  const memory = memoryTarget(node, "estio");
  const eligible = subject?.edition === "estio" && node.spec.kind === "feature" && node.spec.primaryArea === "Studio";
  const input = featureCommentsRequest.safeParse({
    action: "feature-comments", target: { id: node.id, revision: node.revision, app: "estio" },
  });
  const key = eligible ? JSON.stringify([node.id, node.revision, node.spec.name, node.spec.app, app]) : undefined;
  const observations = session.filedComments;
  const version = useSyncExternalStore(observations.subscribe, observations.version, observations.version);
  const [opened, setOpened] = useState<{ key: string; navigation: symbol }>();
  const [read, setRead] = useState<Read>();
  const [refreshing, setRefreshing] = useState<string>();
  const request = useRef<symbol | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previousRow = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<HTMLButtonElement[]>([]);
  const open = !!opened && opened.navigation === navigation && !!key && !session.disabled;
  const productChanged = open && (opened.key !== key || read?.view.kind === "product-changed");
  const filingChanged = read?.version !== version;
  const view = open && !productChanged && !filingChanged ? read?.view : undefined;
  const inComment = view?.kind === "checking" || view?.kind === "detail";
  const index = view && "index" in view ? view.index : undefined;

  function close() {
    request.current = undefined;
    previousRow.current = null;
    setOpened(undefined);
    setRead(undefined);
    setRefreshing(undefined);
  }
  useLayoutEffect(() => () => { request.current = undefined; }, [key, navigation]);
  useLayoutEffect(() => {
    if (!open && opened) close();
  }, [open, opened]);
  useLayoutEffect(() => {
    if (read && (filingChanged || (opened && opened.key !== key))) setRead(undefined);
  }, [read, filingChanged, opened, key]);
  useLayoutEffect(() => {
    if (!open) return;
    if (inComment) back.current?.focus();
    else if (previousRow.current || productChanged || filingChanged) {
      const row = view?.kind === "list" && !view.changed ? previousRow.current : null;
      if (row?.isConnected) row.focus();
      else refresh.current?.focus();
      previousRow.current = null;
    }
  }, [open, inComment, productChanged, filingChanged, view]);

  if (!subject || !memory || !key || !input.success || session.disabled) return null;
  const expected = { ...subject, primaryArea: "Studio" } as const;
  const command = input.data;
  const { target } = command;
  const canRead = () => session.canRequest() && session.targetIsCurrent(memory, expected) && !observations.pending();

  async function load(reference?: Reference) {
    if (!canRead()) return;
    const token = Symbol();
    const version = observations.version();
    request.current = token;
    const selected = () => request.current === token && session.canRequest();
    const current = () => selected() && canRead() && observations.version() === version;
    const show = (view: View) => setRead({ version, view });
    if (reference && index) show({ kind: "checking", index });
    else show({ kind: "loading" });

    async function readIndex() {
      const value = await session.request(command, disableOn404);
      if (!current()) return;
      const result = featureCommentsFor(target).parse(value);
      const items = result.items.filter(item => item.classificationRevision >= observations.minimum(item.eventId));
      for (const item of items) observations.remember(item.eventId, item.classificationRevision);
      return items.length === result.items.length ? result : {
        ...result, items, partial: true, status: items.length ? "filed" : "unknown",
      } satisfies FeatureComments;
    }

    async function refreshChanged() {
      show({ kind: "loading" });
      const latest = await readIndex();
      if (latest) show({ kind: "list", index: latest, changed: true });
    }

    try {
      const fresh = await readIndex();
      if (!fresh) return;
      if (!reference || !fresh.items.some(item => sameReference(item, reference))) {
        show({ kind: "list", index: fresh, changed: !!reference });
        return;
      }

      const { eventId, recordedAt, classificationRevision, featureRevision } = reference;
      const detail = await session.request(readReviewNoteRequest.parse({ action: "read-review-note", eventId }), disableOn404);
      if (!current()) return;
      const note = reviewNoteDetail.safeParse(detail);
      if (!note.success || note.data?.eventId !== eventId || note.data.recordedAt !== recordedAt)
        return await refreshChanged();

      const status = await session.request(routingStatusRequest.parse({ action: "read-review-note-routing", eventId }), disableOn404);
      if (!current()) return;
      const parsed = routingStatusFor(eventId, observations.minimum(eventId)).safeParse(status);
      const routing = parsed.success ? parsed.data : null;
      const head = routing?.current;
      if (head) observations.remember(eventId, head.revision);
      if (!routing || head?.revision !== classificationRevision || head.disposition !== reference.disposition ||
          head.target?.id !== target.id || head.target.revision !== featureRevision)
        return await refreshChanged();

      show({ kind: "detail", index: fresh, comment: { reference, note: note.data, routing } });
    } catch (error) {
      // The session and boundary handle disabled memory and denial even after close.
      if (current()) {
        if (error instanceof BuildRequestError && error.status === 409) {
          show({ kind: "product-changed" });
          setRefreshing(key);
          await session.refreshProduct();
          if (selected()) setRefreshing(undefined);
        } else {
          show({ kind: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "unavailable" });
        }
      }
    }
  }

  return <div data-filed-comments="">
    <FormDialog open={open} title="Filed comments" description={node.spec.name + " · Estio"}
      initialFocus={refresh} trigger={<FormButton ref={opener} size="sm">Filed comments</FormButton>}
      onOpenChange={next => {
        if (!next) return close();
        if (!session.canRequest()) return;
        const row = opener.current?.closest("li")?.querySelector("button");
        returnFocus.current = [opener.current, row].filter((button): button is HTMLButtonElement => !!button);
        setOpened({ key, navigation });
        void load();
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        returnFocus.current.find(button => button.isConnected)?.focus();
      }}>
      {open && <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <section hidden={inComment} aria-label="Filed comment references" className="space-y-3">
          {productChanged
            ? <FormButton ref={refresh} size="sm" onClick={close}>Return to Product</FormButton>
            : <FormButton ref={refresh} size="sm" aria-disabled={observations.pending() || view?.kind === "invalid"}
                onClick={() => { if (view?.kind !== "invalid") void load(); }}>Refresh filed comments</FormButton>}
          {productChanged ? <p role="status">{refreshing === key ? "Product changed. Refreshing Product…" :
            "Product changed. Return to Product and open Filed comments again."}</p>
            : observations.pending() ? <p role="status">Wait for the filing check to finish, then refresh.</p>
            : filingChanged ? <p role="status">Refresh filed comments to check for filing changes.</p>
            : view?.kind === "loading" ? <p role="status">Loading filed comments…</p>
            : view?.kind === "invalid" ? <p role="alert">DearBuild couldn’t request these comments. Check the Product record and edition before selecting again.</p>
            : view?.kind === "unavailable" ? <p role="alert">Couldn’t load filed comments. Refresh to try again.</p> : null}
          {view?.kind === "list" && view.changed &&
            <p role="status">Couldn’t verify the selected filing. Check this list and choose again.</p>}
          {index && <>
            {index.partial && <p role="status">The list may be incomplete due to the lookup limit or missing evidence.</p>}
            {index.status === "unknown" && <p role="status">No filed comments could be verified. Other comments may exist.</p>}
            {!!index.items.length && <ul className="fm-list">
              {index.items.map((item, position) => <li key={item.eventId}>
                <ListRowButton title={<>Comment {position + 1} · <RecordedTime at={item.recordedAt} /></>}
                  sub={<>{disposition[item.disposition]} · Saved feature revision {item.featureRevision}<br />{reviewLabel(item)}</>}
                  onClick={event => {
                    if (view?.kind !== "list") return;
                    previousRow.current = event.currentTarget;
                    void load(item);
                  }} />
              </li>)}
            </ul>}
          </>}
        </section>
        {inComment && <section aria-label="Original filed comment" className="min-w-0 space-y-3">
          <FormButton ref={back} size="sm" onClick={() => {
            request.current = undefined;
            setRead({ version, view: { kind: "list", index: view.index } });
          }}>Back to filed comments</FormButton>
          {view.kind === "checking" ? <p role="status">Checking the filing and original comment…</p>
            : <CommentDetail {...view.comment} />}
        </section>}
      </div>}
    </FormDialog>
  </div>;
}

function CommentDetail({ reference, note, routing }: OpenComment) {
  const comparison = routing.current?.target?.comparison;
  const filingLabel = reference.relation === "historical" || comparison !== "matched"
    ? reviewLabel(reference) : "Saved comparison matches this check";
  return <>
    <p className="fm-meta"><RecordedTime at={note.recordedAt} /> · {disposition[reference.disposition]} · Saved feature revision {reference.featureRevision}</p>
    <p>{filingLabel}</p>
    <div className="space-y-1">
      <h3 className="font-medium">Original comment</h3>
      <p className={prose}>{note.comment}</p>
    </div>
    {note.goal !== undefined && <div className="space-y-1">
      <h3 className="font-medium">Original goal</h3>
      <p className={prose}>{note.goal}</p>
    </div>}
    <details className="rounded-lg bg-form-soft p-2">
      <summary className="cursor-pointer">Delivery evidence</summary>
      <p className="mt-1">{describeRoutingDelivery(routing)}</p>
    </details>
  </>;
}
