"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton, FormDialog, ListRowButton } from "@/components/form";
import { featureCommentPageFor, featureCommentsRequest, featureIdeasRequest, type FeatureCommentPage } from "@/lib/build/feature-comments-api";
import { readReviewNoteRequest, reviewNoteDetail, type ReviewNoteDetail } from "@/lib/build/review-history-api";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest, type RoutingStatus } from "@/lib/build/routing-owner-status-api";
import type { SubjectNode } from "./talk-selection";
import { BuildRequestError } from "./access-boundary";
import { memoryTarget } from "./memory-page";
import { OriginalReviewTarget } from "./original-review-target";
import type { ProductMemorySession } from "./product-memory";
import { selectTalkSubject } from "./talk-selection";

type Boundary = FeatureCommentPage["after"];
type Reference = FeatureCommentPage["items"][number];
type OpenComment = { reference: Reference; note: NonNullable<ReviewNoteDetail>; routing?: RoutingStatus };
// Keep only the current page and the incoming boundaries needed to go back.
type Listing = { page: FeatureCommentPage; newer: Boundary[] };
type View =
  | { kind: "loading" | "unavailable" | "invalid" }
  | { kind: "list"; listing: Listing; changed?: boolean }
  | { kind: "checking"; listing: Listing }
  | { kind: "detail"; listing: Listing; comment: OpenComment };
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

export function FiledComments({ node, app, session, navigation, delivery = true, ideasOnly = false, discussTarget, feedback }: {
  feedback?: boolean;
  ideasOnly?: boolean;
  discussTarget?: boolean;
  node: SubjectNode;
  delivery?: boolean;
  app?: "estio" | "substo";
  session: Pick<ProductMemorySession, "request" | "disabled" | "canRequest" | "targetIsCurrent" | "filedComments"> & {
    refreshProduct(): Promise<unknown>;
  };
  navigation: symbol;
}) {
  const subject = selectTalkSubject(node, app);
  const memory = memoryTarget(node, "estio");
  const eligible = subject?.edition === "estio" && node.spec.kind === "feature" && node.spec.primaryArea === "Studio";
  const input = featureCommentsRequest.safeParse({
    action: "feature-comments", target: { id: node.id, revision: node.revision, app: "estio" }, after: null,
  });
  const key = eligible ? JSON.stringify([node.id, node.revision, node.spec.name, node.spec.app, app, delivery, ideasOnly]) : undefined;
  const observations = session.filedComments;
  const version = useSyncExternalStore(observations.subscribe, observations.version, observations.version);
  const [opened, setOpened] = useState<{ key: string; navigation: symbol }>();
  const [read, setRead] = useState<Read>();
  const [conflict, setConflict] = useState<"refreshing" | "reselect">();
  const request = useRef<symbol | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previousRow = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<HTMLButtonElement[]>([]);
  const open = !!opened && opened.navigation === navigation && !!key && !session.disabled;
  const selectionChanged = open && opened.key !== key;
  const productChanged = selectionChanged || (open && !!conflict);
  const filingChanged = read?.version !== version;
  const view = open && !productChanged && !filingChanged ? read?.view : undefined;
  const inComment = view?.kind === "checking" || view?.kind === "detail";
  const listing = view && "listing" in view ? view.listing : undefined;
  const canGoNewer = view?.kind === "list" && view.listing.newer.length > 0;
  const canGoOlder = view?.kind === "list" && view.listing.page.next !== null;

  function close() {
    request.current = undefined;
    previousRow.current = null;
    setOpened(undefined);
    setRead(undefined);
    setConflict(undefined);
  }
  useLayoutEffect(() => () => { request.current = undefined; }, [key, navigation]);
  useLayoutEffect(() => {
    if (!open && opened) close();
  }, [open, opened]);
  useLayoutEffect(() => {
    if (selectionChanged) setConflict("reselect");
    if (read && (filingChanged || selectionChanged)) setRead(undefined);
  }, [read, filingChanged, selectionChanged]);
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

  async function load(after: Boundary = null, newer: Boundary[] = [], reference?: Reference) {
    if (!canRead()) return;
    const pageRequest = ideasOnly
      ? featureIdeasRequest.parse({ action: "feature-ideas", target, after })
      : featureCommentsRequest.parse({ ...command, after });
    const token = Symbol();
    const version = observations.version();
    request.current = token;
    const selected = () => request.current === token && session.canRequest();
    const current = () => selected() && canRead() && observations.version() === version;
    const show = (view: View) => setRead({ version, view });
    if (reference && listing) show({ kind: "checking", listing });
    else show({ kind: "loading" });

    async function readPage(selected?: Reference) {
      const value = await session.request(pageRequest, disableOn404);
      if (!current()) return;
      const result = featureCommentPageFor(target, after, undefined, ideasOnly).parse(value);
      const matches = !!selected && featureCommentPageFor(target, after, selected, ideasOnly).safeParse(result).success &&
        selected.classificationRevision >= observations.minimum(selected.eventId);
      const items = result.items.filter(item => item.classificationRevision >= observations.minimum(item.eventId));
      for (const item of items) observations.remember(item.eventId, item.classificationRevision);
      const page: FeatureCommentPage = {
        ...result, items, incomplete: result.incomplete || items.length < result.items.length,
        status: items.length ? "filed" : "unknown",
      };
      return { listing: { page, newer }, matches };
    }

    async function refreshChanged() {
      show({ kind: "loading" });
      const latest = await readPage();
      if (latest && current()) show({ kind: "list", listing: latest.listing, changed: true });
    }

    try {
      const fresh = await readPage(reference);
      if (!fresh || !current()) return;
      if (!reference || !fresh.matches) {
        show({ kind: "list", listing: fresh.listing, changed: !!reference });
        return;
      }

      show({ kind: "checking", listing: fresh.listing });
      const { eventId, recordedAt, classificationRevision, featureRevision } = reference;
      const detail = await session.request(readReviewNoteRequest.parse({ action: "read-review-note", eventId }), disableOn404);
      if (!current()) return;
      const note = reviewNoteDetail.safeParse(detail);
      if (!note.success || note.data?.eventId !== eventId || note.data.recordedAt !== recordedAt)
        return await refreshChanged();

      // A history-only pilot cannot read delivery evidence. Recheck the
      // exact reference after loading the original, including any correction.
      if (!delivery) {
        const confirmed = await readPage(reference);
        if (!confirmed || !current()) return;
        if (!confirmed.matches) return show({ kind: "list", listing: confirmed.listing, changed: true });
        return show({ kind: "detail", listing: confirmed.listing, comment: { reference, note: note.data } });
      }
      const status = await session.request(routingStatusRequest.parse({ action: "read-review-note-routing", eventId }), disableOn404);
      if (!current()) return;
      const parsed = routingStatusFor(eventId, observations.minimum(eventId)).safeParse(status);
      const routing = parsed.success ? parsed.data : null;
      const head = routing?.current;
      if (head) observations.remember(eventId, head.revision);
      if (!routing || head?.revision !== classificationRevision || head.disposition !== reference.disposition ||
          head.target?.id !== target.id || head.target.revision !== featureRevision)
        return await refreshChanged();

      show({ kind: "detail", listing: fresh.listing, comment: { reference, note: note.data, routing } });
    } catch (error) {
      // The session and boundary handle disabled memory and denial even after close.
      if (current()) {
        if (error instanceof BuildRequestError && error.status === 409) {
          setRead(undefined);
          setConflict("refreshing");
          await session.refreshProduct();
          if (selected()) setConflict("reselect");
        } else {
          show({ kind: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "unavailable" });
        }
      }
    }
  }

  const title = ideasOnly ? "Saved ideas" : "Filed comments";
  const label = title.toLowerCase();
  return <div data-filed-comments="">
    <FormDialog open={open} title={title} description={node.spec.name + " · Estio"}
      initialFocus={refresh} trigger={<FormButton ref={opener} size="sm">{title}</FormButton>}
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
        <section hidden={inComment} aria-label={ideasOnly ? "Idea references" : "Filed comment references"} className="space-y-3">
          {ideasOnly && <p className="fm-meta">These are your Library comments filed as ideas. Opening one does not start work.</p>}
          {productChanged
            ? <FormButton ref={refresh} size="sm" onClick={close}>Return to Product</FormButton>
            : <FormButton ref={refresh} size="sm" aria-disabled={observations.pending() || view?.kind === "invalid"}
                onClick={() => { if (view?.kind !== "invalid") void load(); }}>Refresh {label}</FormButton>}
          {productChanged ? <p role="status">{!selectionChanged && conflict === "refreshing" ? "Product changed. Refreshing Product…" :
            `Product changed. Return to Product and open ${title} again.`}</p>
            : observations.pending() ? <p role="status">Wait for the filing check to finish, then refresh.</p>
            : filingChanged ? <p role="status">Refresh {label} to check for filing changes.</p>
            : view?.kind === "loading" ? <p role="status">Loading {label}…</p>
            : view?.kind === "invalid" ? <p role="alert">DearBuild couldn’t request these comments. Check the Product record and edition before selecting again.</p>
            : view?.kind === "unavailable" ? <p role="alert">Couldn’t load {label}. Refresh to try again.</p> : null}
          {view?.kind === "list" && view.changed &&
            <p role="status">Couldn’t verify the selected filing. Check this list and choose again.</p>}
          {!productChanged && <div role="group" aria-label={ideasOnly ? "Idea pages" : "Filed comment pages"} className="flex flex-wrap items-center gap-2">
            <FormButton size="sm" aria-disabled={!canGoNewer} onClick={() => {
              if (!canGoNewer) return;
              const { newer } = view.listing;
              void load(newer[newer.length - 1], newer.slice(0, -1));
            }}>{ideasOnly ? "Newer ideas" : "Newer comments"}</FormButton>
            <FormButton size="sm" aria-disabled={!canGoOlder} onClick={() => {
              if (!canGoOlder) return;
              const { page, newer } = view.listing;
              void load(page.next, [...newer, page.after]);
            }}>{ideasOnly ? "Older ideas" : "Older comments"}</FormButton>
            {listing && <span className="fm-meta" role="status">Page {listing.newer.length + 1}</span>}
          </div>}
          {listing && <>
            {listing.page.incomplete && <p role="status">Some filings on this page could not be verified.</p>}
            {listing.page.status === "unknown" && <p role="status">No {label} could be verified. Other comments may exist.</p>}
            {!!listing.page.items.length && <ul className="fm-list">
              {listing.page.items.map((item, position) => <li key={item.eventId}>
                <ListRowButton title={<>{ideasOnly ? "Idea" : "Comment"} {position + 1} · <RecordedTime at={item.recordedAt} /></>}
                  sub={<>{disposition[item.disposition]} · Saved feature revision {item.featureRevision}<br />{reviewLabel(item)}</>}
                  onClick={event => {
                    if (view?.kind !== "list") return;
                    previousRow.current = event.currentTarget;
                    void load(listing.page.after, listing.newer, item);
                  }} />
              </li>)}
            </ul>}
          </>}
        </section>
        {inComment && <section aria-label="Original filed comment" className="min-w-0 space-y-3">
          <FormButton ref={back} size="sm" onClick={() => {
            request.current = undefined;
            setRead({ version, view: { kind: "list", listing: view.listing } });
          }}>Back to {label}</FormButton>
          {view.kind === "checking" ? <p role="status">Checking the filing and original comment…</p>
            : <CommentDetail {...view.comment} discuss={discussTarget} feedback={feedback} />}
        </section>}
      </div>}
    </FormDialog>
  </div>;
}

function CommentDetail({ reference, note, routing, discuss, feedback }: OpenComment & { feedback?: boolean; discuss?: boolean }) {
  const comparison = routing?.current?.target?.comparison;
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
    {note.selectionSource === "reviewer-reported" && <dl className="rounded-lg bg-form-soft p-2 text-sm">
      <OriginalReviewTarget note={note} discuss={discuss} feedback={feedback} />
    </dl>}
    {routing && <details className="rounded-lg bg-form-soft p-2">
      <summary className="cursor-pointer">Delivery evidence</summary>
      <p className="mt-1">{describeRoutingDelivery(routing)}</p>
    </details>}
  </>;
}
