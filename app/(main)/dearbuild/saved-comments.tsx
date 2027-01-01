"use client";

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton, FormDialog, ListRowButton } from "@/components/form";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import {
  recentReviewNotes, reviewNoteDetail, reviewNotePageFor, unfiledNotesFor,
  type RecentReviewNotes, type ReviewNoteDetail, type ReviewNotePageRequest,
} from "@/lib/build/review-history-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import { SavedCommentActions, type SavedCommentDraft } from "./saved-comment-draft";
import { LibraryPickerLink } from "./library-target-draft";
import { CorrectSavedPin } from "./correct-saved-pin";
import { LocateSavedComment, type SavedPinCapability } from "./locate-saved-comment";
import { OriginalReviewTarget, targetName } from "./original-review-target";
import type { ProductMemorySession } from "./product-memory";
import type { LookupProduct } from "./owner-lookup-read";
import type { ContextSession } from "./filed-feature-context";
import { CommentFiling } from "./review-note-filing";
import { useFilingSession } from "./use-comment-filing";
import type { PlanningOffer } from "@/lib/build/routing-clarification-api";
import { CommentDelivery, useCommentDelivery, type RoutingClarificationAdapter } from "./review-note-delivery";
import { ReviewNoteFeaturesView } from "./review-note-features-view";
import { ReviewNoteGuidance, type GuidanceCapability } from "./review-note-guidance";
import { useGuidanceSession } from "./use-comment-guidance";

type Read<T> = { state: "loading" | "failed" | "invalid" } | { state: "ready"; data: T };
type HistoryPage = { items: RecentReviewNotes["items"]; older: boolean; newer: boolean; filingVersion?: number };
type Detail = { eventId: string; result: Read<ReviewNoteDetail> };
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";

function RecordedTime({ at }: { at: string }) {
  return <time dateTime={at}>{dateTime.format(new Date(at))}</time>;
}

type HistorySession = Pick<ProductMemorySession, "request" | "disabled" | "canRequest">;
export function SavedComments(props: {
  clarification?: RoutingClarificationAdapter;
  draftPlan?: (offer:PlanningOffer, eventId:string)=>void;
  visible?: boolean;
  work?: ContextSession["work"];
  discussTarget?: boolean;
  prepareDraft?: (draft: SavedCommentDraft) => void;
  feedback?: boolean;
  products?: LookupProduct[];
  historyOnly: true; pinCorrections?: boolean; session: HistorySession; savedPin?: SavedPinCapability; routing?: ProductMemorySession["filedComments"];
  ownerFiling?: ProductMemorySession["filedComments"]; guidance?: GuidanceCapability;
} | {
  historyOnly?: false;
  session: ProductMemorySession; savedPin?: SavedPinCapability; guidance?: GuidanceCapability;
  clarification?: RoutingClarificationAdapter;
}) {
  const {session,guidance,savedPin} = props;
  const {clarification} = props;
  const [list, setList] = useState<Read<HistoryPage> | null>(null);
  const [unfiled, setUnfiled] = useState(false);
  const { filedComments } = useBuildRequests();
  const filingVersion = useSyncExternalStore(filedComments.subscribe, filedComments.version, filedComments.version);
  const stale = unfiled && list?.state === "ready" && list.data.filingVersion !== filingVersion;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [closedByServer, setClosedByServer] = useState(false);
  const requestVersion = useRef(0);
  const refresh = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const openingDraft = useRef(false);
  const previousRow = useRef<HTMLButtonElement | null>(null);
  const cancelLocate = useRef<(() => void) | null>(null);
  const selected = detail?.eventId;
  const unavailable = session.disabled || closedByServer;
  const filing = useFilingSession(unavailable);
  const guidanceSession = useGuidanceSession(unavailable || guidance?.authority !== "owner");
  // Dismiss the dialog when navigating to Chats, but retain the filing
  // session (including an unresolved receipt) until the owner leaves.
  const hidden = props.historyOnly && props.visible === false;
  const open = list !== null && !unavailable && !hidden;
  useLayoutEffect(() => () => { requestVersion.current++; }, []);
  useLayoutEffect(() => {
    if (selected) back.current?.focus();
    else if (stale) refresh.current?.focus();
    else if (previousRow.current) {
      previousRow.current.focus();
      previousRow.current = null;
    }
  }, [selected, stale]);

  const close = useCallback(() => {
    cancelLocate.current?.();
    requestVersion.current++;
    previousRow.current = null;
    setUnfiled(false);
    setList(null);
    setDetail(null);
  }, []);
  const disable = useCallback(() => {
    close();
    setClosedByServer(true);
  }, [close]);
  useLayoutEffect(() => {
    if (unavailable || hidden) close();
  }, [close, unavailable, hidden]);

  async function read<T>(input: OwnerMemoryRequest, parse: (value: unknown) => Read<T>, show: (result: Read<T>) => void) {
    if (!session.canRequest()) return;
    const version = ++requestVersion.current;
    const isCurrent = () => version === requestVersion.current && session.canRequest();
    try {
      // Obsolete reads still share the page boundary so a late denial wins.
      const value = await session.request(input);
      if (isCurrent()) show(parse(value));
    } catch (error) {
      // The session handles the canonical disabled response for all memory surfaces.
      if (error instanceof BuildRequestError && error.status === 404) {
        disable();
      } else if (isCurrent()) {
        show({ state: error instanceof BuildRequestError && error.status === 400 ? "invalid" : "failed" });
      }
    }
  }

  function loadList(direction?: ReviewNotePageRequest["direction"], onlyUnfiled = unfiled) {
    if (unavailable || !session.canRequest() || list?.state === "invalid") return;
    const edge = list?.state === "ready" && direction && list.data[direction]
      ? list.data.items.at(direction === "older" ? -1 : 0) : undefined;
    if (direction && !edge) return;
    cancelLocate.current?.();
    previousRow.current = null;
    refresh.current?.focus();
    setUnfiled(onlyUnfiled);
    setList({ state: "loading" });
    setDetail(null);
    if (onlyUnfiled) {
      const input = {
        action: "unfiled-review-notes",
        from: direction && edge ? {direction, boundary:{ eventId:edge.eventId, recordedAt:edge.recordedAt }} : null,
      } as const;
      void read<HistoryPage>(input, value => {
        const result = unfiledNotesFor(input).safeParse(value);
        if (!result.success || !result.data || filedComments.pending() || filingVersion !== filedComments.version())
          return { state: "failed" };
        const {items, partial} = result.data;
        if (items.some(row => row.filingRevision < filedComments.minimum(row.eventId))) return { state: "failed" };
        for (const row of items) filedComments.remember(row.eventId,row.filingRevision);
        return {state:"ready", data:{items, filingVersion,
          older:direction === "newer" || partial, newer:direction === "older" || (!!direction && partial)}};
      }, result => setList(result.state === "invalid" ? { state: "failed" } : result));
      return;
    }
    if (!direction || !edge) {
      void read<HistoryPage>({ action: "recent-review-notes" }, value => {
        const result = recentReviewNotes.safeParse(value);
        return result.success
          ? { state: "ready", data: { items: result.data.items, older: result.data.partial, newer: false } }
          : { state: "failed" };
      }, setList);
      return;
    }
    const input = {
      action: "page-review-notes", direction, boundary: { eventId: edge.eventId, recordedAt: edge.recordedAt },
    } as const;
    void read<HistoryPage>(input, value => {
      const result = reviewNotePageFor(input).safeParse(value);
      if (!result.success || !result.data) return { state: "failed" };
      const { items, partial } = result.data.page;
      return { state: "ready", data: {
        items, older: direction === "newer" || partial, newer: direction === "older" || partial,
      } };
    }, result => {
      // An older server may only support the original index. Keep Refresh usable.
      setList(result.state === "invalid" ? { state: "failed" } : result);
    });
  }

  function loadDetail(eventId: string) {
    const selectedRow = list?.state === "ready" && list.data.items.find(row => row.eventId === eventId);
    if (!selectedRow || !session.canRequest()) return;
    cancelLocate.current?.();
    setDetail({ eventId, result: { state: "loading" } });
    void read<ReviewNoteDetail>({ action: "read-review-note", eventId }, value => {
      const result = reviewNoteDetail.safeParse(value);
      if (!result.success) return { state: "failed" };
      if (result.data) {
        const { selection, recordedAt } = result.data;
        const key = selection.kind === "element" ? selection.placement.key : null;
        if (result.data.eventId !== eventId || recordedAt !== selectedRow.recordedAt ||
            selection.kind !== selectedRow.kind || key !== selectedRow.placementKey) return { state: "failed" };
      }
      return { state: "ready", data: result.data };
    }, result => setDetail({ eventId, result }));
  }

  function showOriginal(note: NonNullable<ReviewNoteDetail>) {
    const { eventId } = note;
    const missing = () => {
      cancelLocate.current?.();
      back.current?.focus();
      setDetail({ eventId, result: { state: "ready", data: null } });
    };
    const pin = props.historyOnly && props.pinCorrections
      ? <CorrectSavedPin feedback={props.feedback} key={"pin-" + eventId} original={note} capability={savedPin} canRequest={session.canRequest} cancelRef={cancelLocate} />
      : savedPin && <LocateSavedComment capability={savedPin} original={note} canRequest={session.canRequest} cancelRef={cancelLocate} />;
    const original = (visible: boolean) => props.historyOnly ? <>
      <OriginalComment note={note} discuss={props.discussTarget} feedback={props.feedback} />
      {props.discussTarget && <SavedCommentActions key={"draft-" + eventId} note={note}
        read={async id => reviewNoteDetail.parse(await session.request({ action: "read-review-note", eventId: id }))}
        prepare={props.prepareDraft && (draft => {
          if (!visible || !session.canRequest()) return;
          openingDraft.current = true;
          close();
          props.prepareDraft?.(draft);
        })} />}
      {pin}
      {(props.ownerFiling || props.routing) && <HistoryDelivery products={props.products} key={eventId} eventId={eventId} filing={filing}
        draftPlan={props.draftPlan && (offer=>{ close(); props.draftPlan?.(offer,eventId); })}
        visible={visible} clarification={clarification} allowFiling={!!props.ownerFiling} allowDelivery={!!props.routing}
        session={{...session,filedComments:props.ownerFiling ?? props.routing!,
          work:props.work && {...props.work, open:(product, row) => {
            close();
            props.work?.open(product, row);
          }}}} missing={missing} disable={disable} />}
    </> : <ReviewNoteFeaturesView key={eventId} eventId={eventId} session={props.session}
      disable={disable} filing={filing} missing={missing} visible={visible} clarification={clarification}>
      <OriginalComment note={note} />
      {pin}
    </ReviewNoteFeaturesView>;
    if (guidance?.authority !== "owner") return original(true);
    return <ReviewNoteGuidance key={eventId} eventId={eventId} session={guidanceSession}
      missing={missing} restoreFocus={() => back.current?.focus()} authorize={async () => {
        const value = await session.request({ action: "read-review-note", eventId });
        const verified = reviewNoteDetail.parse(value);
        if (verified && verified.eventId !== eventId) throw new Error("Unexpected saved comment");
        return verified !== null;
      }}>
      {original}
    </ReviewNoteGuidance>;
  }

  const leaveFeedback=props.historyOnly && props.feedback && !unavailable &&
    <a className="inline-block py-2 text-sm font-medium text-form-accent" href="/studio/library?dearbuild=feedback"
      target="_blank" rel="noopener noreferrer">Leave feedback</a>;
  return <>
    {!open && leaveFeedback}
    <FormDialog open={open} onOpenChange={next => next ? loadList() : close()} title="Saved comments"
      description="Your saved observations from Studio Library." initialFocus={refresh}
      onCloseAutoFocus={event => {
        // The composer now owns focus. Returning to the opener can scroll the draft off screen.
        if (openingDraft.current) event.preventDefault();
        openingDraft.current = false;
      }}
      trigger={<FormButton size="sm" aria-disabled={unavailable}>Saved comments</FormButton>}>
      {open && <>
        {!detail && leaveFeedback}
        <section hidden={!!detail} aria-label="Recent comments" className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-2">
            <FormButton ref={refresh} size="sm" aria-disabled={list.state === "invalid"} onClick={() => loadList()}>Refresh comments</FormButton>
            {(!props.historyOnly || props.ownerFiling) && (unfiled || (list.state === "ready" && list.data.items.length > 0)) &&
              <FormButton size="sm" aria-pressed={unfiled} variant={unfiled ? "primary" : undefined}
                onClick={() => loadList(undefined,!unfiled)}>Unfiled only</FormButton>}
          </div>
          {list.state === "loading" && <p role="status">Loading recent comments…</p>}
          {list.state === "invalid" && <p role="alert">DearBuild couldn’t request the saved comments.</p>}
          {list.state === "failed" && <p role="alert">Couldn’t load saved comments. Use Refresh comments to try again.</p>}
          {stale && <p role="status">Filing changed. Refresh comments to check the unfiled list.</p>}
          {!stale && list.state === "ready" && (list.data.items.length === 0
            ? <>
              <p role="status">{unfiled ? "No unfiled comments in Studio Library." : "You have no saved comments for Studio Library."}</p>
              {!unfiled && props.historyOnly && props.discussTarget && <div className="space-y-1">
                {!props.feedback && <p className="fm-meta">Saving a comment requires a private Review session on your Mac.</p>}
                <p className="text-sm">You can draft a change from this device. Choose a control or area in Estio Library, then describe the change in DearBuild.</p>
                <LibraryPickerLink />
              </div>}
            </>
            : <>
              {unfiled && <p className="fm-meta">Comments without a feature at the last check, including removed assignments.</p>}
              {(list.data.newer || list.data.older) && <>
                <p role="status" className="fm-meta">{list.data.newer
                  ? "Showing earlier comments. Refresh to see the latest."
                  : unfiled ? "Showing the 20 most recent unfiled comments. Older comments exist."
                    : "Showing the 20 most recent comments. Older comments exist."}</p>
                <div className="flex flex-wrap gap-2">
                  {list.data.newer && <FormButton size="sm" onClick={() => loadList("newer")}>Newer comments</FormButton>}
                  {list.data.older && <FormButton size="sm" onClick={() => loadList("older")}>Older comments</FormButton>}
                </div>
              </>}
              <ul className="fm-list">
                {list.data.items.map(item => <li key={item.eventId}>
                  <ListRowButton title={targetName(item.kind, item.placementKey)} sub={<RecordedTime at={item.recordedAt} />}
                    onClick={event => {
                      previousRow.current = event.currentTarget;
                      loadDetail(item.eventId);
                    }} />
                </li>)}
              </ul>
            </>)}
        </section>
        {detail && <section aria-label="Saved comment" className="min-w-0 space-y-3">
          <FormButton ref={back} size="sm" onClick={() => {
            cancelLocate.current?.();
            requestVersion.current++;
            setDetail(null);
          }}>{list.state === "ready" && list.data.newer ? "Back to comments" : "Back to recent comments"}</FormButton>
          {detail.result.state === "loading" && <p role="status">Loading the saved comment…</p>}
          {detail.result.state === "invalid" && <p role="alert">DearBuild couldn’t request this comment.</p>}
          {detail.result.state === "failed" && <>
            <p role="alert">Couldn’t load this comment.</p>
            <FormButton size="sm" onClick={() => { back.current?.focus(); loadDetail(detail.eventId); }}>Retry comment</FormButton>
          </>}
          {detail.result.state === "ready" && (detail.result.data
            ? showOriginal(detail.result.data)
            : <p role="status">This saved comment is unavailable.</p>)}
        </section>}
      </>}
    </FormDialog>
    {unavailable && <span role="status" className="fm-meta">Saved comments are unavailable.</span>}
  </>;
}

function OriginalComment({ note, discuss, feedback }: { feedback?: boolean; note: NonNullable<ReviewNoteDetail>; discuss?: boolean }) {
  return <>
    <div className="space-y-1">
      <h3 className="font-medium">Original comment</h3>
      <p className={prose}>{note.comment}</p>
    </div>
    {note.goal !== undefined && <div className="space-y-1">
      <h3 className="font-medium">Original goal</h3>
      <p className={prose}>{note.goal}</p>
    </div>}
    <div className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-medium">At the time of the comment</h3>
      <dl className="space-y-2">
        <OriginalReviewTarget note={note} discuss={discuss} feedback={feedback} />
        <div><dt className="fm-meta">Recorded</dt><dd><RecordedTime at={note.recordedAt} /></dd></div>
        <div><dt className="fm-meta">Edition and environment</dt><dd>Estio · Production</dd></div>
        <div><dt className="fm-meta">Release revision</dt><dd>{note.release.revision}</dd></div>
        <div><dt className="fm-meta">Build ID</dt><dd>{note.release.buildId}</dd></div>
      </dl>
      <p className="fm-meta">Check Product for current behavior and work status.</p>
    </div>
  </>;
}

function HistoryDelivery(props: Pick<Parameters<typeof useCommentDelivery>[0],"eventId"|"filing"|"session"|"missing"|"disable"|"visible"|"clarification"> &
  {session: ContextSession;products?:LookupProduct[];allowFiling:boolean;allowDelivery:boolean;draftPlan?:(offer:PlanningOffer)=>void}) {
  const delivery = useCommentDelivery({...props,comparisonPending:false,conflict:()=>{}});
  const status = props.allowDelivery ? <CommentDelivery delivery={delivery} draftPlan={props.draftPlan}
    catalog={{products:props.products ?? [],canReview:props.allowFiling && !props.filing.disabled}} /> : null;
  if (!props.allowFiling) return status;
  return <CommentFiling session={props.visible ? props.session : undefined} eventId={props.eventId} filing={props.filing} missing={props.missing}
    canRequest={props.session.canRequest} onReview={delivery.invalidate} delivery={status}>
    <p className="fm-meta">Choose or correct the Library feature. Filing keeps the original comment private.</p>
  </CommentFiling>;
}
