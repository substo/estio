"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { FormButton, FormDialog, ListRowButton } from "@/components/form";
import { isPlacementKey, type LibraryPinPlacement } from "@/lib/build/library-pin-resolution";
import type { OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { recentReviewNotes, reviewNoteDetail, type RecentReviewNotes, type ReviewNoteDetail } from "@/lib/build/review-history-api";
import { BuildRequestError } from "./access-boundary";
import { LocateSavedComment, type SavedPinCapability } from "./locate-saved-comment";
import type { ProductMemorySession } from "./product-memory";
import { useFilingSession } from "./use-comment-filing";
import type { RoutingClarificationAdapter } from "./review-note-delivery";
import { ReviewNoteFeaturesView } from "./review-note-features-view";
import { ReviewNoteGuidance, type GuidanceCapability } from "./review-note-guidance";
import { useGuidanceSession } from "./use-comment-guidance";

type Read<T> = { state: "loading" | "failed" | "invalid" } | { state: "ready"; data: T };
type Detail = { eventId: string; result: Read<ReviewNoteDetail> };
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const savedPlacementNames: Record<LibraryPinPlacement["key"], string> = {
  "studio.library.add-source": "Add source in the Library header",
  "studio.library.add-source-empty": "Add first source in the empty Library",
  "studio.library.search": "Submit Library search",
};

function RecordedTime({ at }: { at: string }) {
  return <time dateTime={at}>{dateTime.format(new Date(at))}</time>;
}

function targetName(kind: "element" | "region" | "page", placementKey?: string | null) {
  if (kind === "page") return "Library page";
  if (kind === "region") return "Area of the Library page";
  return isPlacementKey(placementKey) ? savedPlacementNames[placementKey] : "Library control";
}

export function SavedComments({ session, savedPin, guidance, clarification }: {
  session: ProductMemorySession; savedPin?: SavedPinCapability; guidance?: GuidanceCapability;
  clarification?: RoutingClarificationAdapter;
}) {
  const [list, setList] = useState<Read<RecentReviewNotes> | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [closedByServer, setClosedByServer] = useState(false);
  const requestVersion = useRef(0);
  const refresh = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previousRow = useRef<HTMLButtonElement | null>(null);
  const cancelLocate = useRef<(() => void) | null>(null);
  const selected = detail?.eventId;
  const unavailable = session.disabled || closedByServer;
  const filing = useFilingSession(unavailable);
  const guidanceSession = useGuidanceSession(unavailable || guidance?.authority !== "owner");
  const open = list !== null && !unavailable;
  useLayoutEffect(() => () => { requestVersion.current++; }, []);
  useLayoutEffect(() => {
    if (selected) back.current?.focus();
    else if (previousRow.current) {
      previousRow.current.focus();
      previousRow.current = null;
    }
  }, [selected]);

  const close = useCallback(() => {
    cancelLocate.current?.();
    requestVersion.current++;
    previousRow.current = null;
    setList(null);
    setDetail(null);
  }, []);
  const disable = useCallback(() => {
    close();
    setClosedByServer(true);
  }, [close]);
  useLayoutEffect(() => {
    if (unavailable) close();
  }, [close, unavailable]);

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

  function loadList() {
    if (unavailable || !session.canRequest() || list?.state === "invalid") return;
    cancelLocate.current?.();
    setList({ state: "loading" });
    setDetail(null);
    void read<RecentReviewNotes>({ action: "recent-review-notes" }, value => {
      const result = recentReviewNotes.safeParse(value);
      return result.success ? { state: "ready", data: result.data } : { state: "failed" };
    }, setList);
  }

  function loadDetail(eventId: string) {
    if (!session.canRequest()) return;
    cancelLocate.current?.();
    setDetail({ eventId, result: { state: "loading" } });
    void read<ReviewNoteDetail>({ action: "read-review-note", eventId }, value => {
      const result = reviewNoteDetail.safeParse(value);
      if (!result.success || (result.data !== null && result.data.eventId !== eventId)) return { state: "failed" };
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
    const original = (visible: boolean) => <ReviewNoteFeaturesView key={eventId} eventId={eventId} session={session}
      disable={disable} filing={filing} missing={missing} visible={visible} clarification={clarification}>
      <OriginalComment note={note} />
      {savedPin && <LocateSavedComment capability={savedPin} original={note} canRequest={session.canRequest} cancelRef={cancelLocate} />}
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

  return <>
    <FormDialog open={open} onOpenChange={next => next ? loadList() : close()} title="Saved comments"
      description="Your saved observations from Studio Library." initialFocus={refresh}
      trigger={<FormButton size="sm" aria-disabled={unavailable}>Saved comments</FormButton>}>
      {open && <>
        <section hidden={!!detail} aria-label="Recent comments" className="min-w-0 space-y-3">
          <FormButton ref={refresh} size="sm" aria-disabled={list.state === "invalid"} onClick={loadList}>Refresh comments</FormButton>
          {list.state === "loading" && <p role="status">Loading recent comments…</p>}
          {list.state === "invalid" && <p role="alert">DearBuild couldn’t request the saved comments.</p>}
          {list.state === "failed" && <p role="alert">Couldn’t load saved comments. Use Refresh comments to try again.</p>}
          {list.state === "ready" && (list.data.items.length === 0
            ? <p role="status">You have no saved comments for Studio Library.</p>
            : <>
              {list.data.partial && <p role="status" className="fm-meta">Showing the 20 most recent comments. Older comments exist.</p>}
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
          }}>Back to recent comments</FormButton>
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

function OriginalComment({ note }: { note: NonNullable<ReviewNoteDetail> }) {
  const { selection } = note;
  const placement = selection.kind === "element" ? selection.placement : null;
  const viewport = selection.kind === "element" ? selection.placement.viewportClass : selection.viewportClass;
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
        <div><dt className="fm-meta">Studio Library target</dt><dd>{targetName(selection.kind, placement?.key)} · {viewport === "narrow" ? "Narrow view" : "Wide view"}</dd></div>
        <div><dt className="fm-meta">Recorded</dt><dd><RecordedTime at={note.recordedAt} /></dd></div>
        <div><dt className="fm-meta">Edition and environment</dt><dd>Estio · Production</dd></div>
        <div><dt className="fm-meta">Release revision</dt><dd>{note.release.revision}</dd></div>
        <div><dt className="fm-meta">Build ID</dt><dd>{note.release.buildId}</dd></div>
      </dl>
      <p className="fm-meta">Check Product for current behavior and work status.</p>
    </div>
  </>;
}
