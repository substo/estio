"use client";

import { useMemo, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FormButton } from "@/components/form";
import type { LookupProduct } from "./owner-lookup-read";
import type { ReviewNoteFeatures } from "@/lib/build/review-note-features-api";
import { routingOffer, describeClarification, routingClarification, type RoutingClarification, type PlanningOffer } from "@/lib/build/routing-clarification-api";
import { describeRoutingPreview, routingPreviewFor, routingPreviewRequest, type OwnerRoutingPreview, type RoutingPreviewRequest } from "@/lib/build/routing-owner-preview-api";
import { describeRoutingDelivery, routingStatusFor, routingStatusRequest, type RoutingStatus } from "@/lib/build/routing-owner-status-api";
import { RoutingFeedback } from "./routing-feedback";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import type { ProductMemorySession } from "./product-memory";
import type { FilingSession } from "./use-comment-filing";

type Check = { state: "loading" | "changed" | "conflict" | "clarification-conflict" | "invalid" | "unavailable" |
  "preview-invalid" | "preview-unavailable" | "reconciling" | "staging" | "wait-uncertain" | "wait-cancelled" | "held" }
  | { state: "queued" | "uncertain" | "unverified"; revision: number }
  | { state: "ready" | "previewing"; data: RoutingStatus; version: number;
      advice?: OwnerRoutingPreview["advice"]; clarification?: RoutingClarification };

// Owner adapter bound to the private owner entry by the caller. Each comparison
// opens its own short-lived instance. Denials use BuildRequestError.
export type RoutingClarificationAdapter = (() => {
  compare: (request: RoutingPreviewRequest) => Promise<unknown>;
  defer?: (request: RoutingPreviewRequest, answer: { reservation: string }) => Promise<unknown>;
  cancelWait?: (request: RoutingPreviewRequest, id: string) => Promise<unknown>;
  confirm?: (request: RoutingPreviewRequest, answer: { action: "confirm-reference"; confirmation: string }) => Promise<unknown>;
  choose: (request: RoutingPreviewRequest, answer: { choice: string }) => Promise<unknown>;
}) & { recover?: (eventId: string) => Promise<unknown> };

export function useRouteComment() {
  const {routing} = useBuildRequests();
  return useMemo(() => {
    const open: RoutingClarificationAdapter = () => ({
      compare: input => routing({ operation: "compare", input }),
      choose: (input, answer) => routing({ operation: "choose", input, answer }),
      defer: (input, answer) => routing({ operation: "defer", input, answer }),
      cancelWait: (input, id) => routing({ operation: "cancel-wait", input, id }),
      confirm: (input, answer) => routing({ operation: "confirm", input, answer }),
    });
    open.recover = eventId => routing({ operation: "recover", eventId });
    return open;
  }, [routing]);
}

const disableOn404 = { disableOn404: true };

export function useCommentDelivery({ eventId, session, filing, visible, comparisonPending, clarification, disable, missing, conflict }: {
  eventId: string;
  session: Pick<ProductMemorySession,'filedComments' | 'request' | 'canRequest'>;
  filing: FilingSession;
  visible: boolean;
  comparisonPending: boolean;
  clarification?: RoutingClarificationAdapter;
  disable: () => void;
  missing: () => void;
  conflict: () => void;
}) {
  const [check, setCheck] = useState<Check>();
  const pending = useRef<symbol | null>(null);
  const [watchUntil,setWatchUntil]=useState(0);
  const comparison = useRef<{ view: Extract<RoutingClarification, { advice: "outcome" | "wait" | "deferred" }>;
    reader: ReturnType<RoutingClarificationAdapter> } | null>(null);
  const offer = useRef<{ confirmation: string; input: RoutingPreviewRequest;
    reader: ReturnType<RoutingClarificationAdapter> } | null>(null);
  const filingPending = filing.pending(eventId);
  const { denyAccess } = useBuildRequests();
  const { filedComments } = session;
  const readMinimum = () => filedComments.minimum(eventId);
  const version = useSyncExternalStore(filedComments.subscribe, filedComments.version, filedComments.version);
  const minimum = useSyncExternalStore(filedComments.subscribe, readMinimum, readMinimum);
  const blocked = !visible || comparisonPending || filingPending || filedComments.pending();
  const stale = check && "data" in check &&
    (check.version !== version || (check.data.current?.revision ?? 0) < minimum);
  function discard() {
    offer.current = null;
    pending.current = null;
    comparison.current = null;
  }
  const previousReader = useRef(clarification);
  useLayoutEffect(() => {
    if (previousReader.current !== clarification) {
      previousReader.current = clarification;
      invalidate();
    }
  }, [clarification]);
  useLayoutEffect(() => discard, []);
  useLayoutEffect(() => {
    // Let an existing delivery read update the shared filing floor while guidance is open.
    if (stale || ((!visible || (clarification && blocked)) && check && "data" in check)) {
      discard();
      setCheck({ state: "changed" });
    }
  }, [visible, clarification, blocked, check, stale]);

  function invalidate() {
    discard();
    setCheck(previous => previous && { state: "changed" });
  }

  function close() {
    discard();
    setCheck(undefined);
  }

  async function changeWait() {
    const held=comparison.current;
    if (!held || blocked || pending.current || !session.canRequest() || check?.state!=="ready" ||
        check.clarification!==held.view || check.version!==filedComments.version() || filedComments.pending()) return;
    const {view,reader}=held;
    const revision=check.data.current?.revision ?? 0;
    if (revision<readMinimum()) return;
    const input=routingPreviewRequest.parse({action:"preview-review-note-routing",eventId,classificationRevision:revision});
    const send=view.advice==="wait" && view.reservation && reader.defer;
    const cancel=view.advice==="deferred" && reader.cancelWait;
    if (!send && !cancel) return;
    discard();
    setWatchUntil(0);
    const token=pending.current=Symbol();
    setCheck({state:"staging"});
    try {
      const result=view.advice==="wait" && view.reservation && send
        ? await send(input,{reservation:view.reservation})
        : view.advice==="deferred" && cancel ? await cancel(input,view.id) : null;
      if (pending.current!==token || !session.canRequest()) return;
      if (cancel && result==="cancelled") return setCheck({state:"wait-cancelled"});
      if (send && result==="held") return setCheck({state:"held"});
      const parsed=routingClarification.safeParse(result);
      if (!send || !parsed.success || parsed.data.advice!=="deferred" || parsed.data.revision!==revision ||
          parsed.data.until<=Date.now() || filedComments.version()!==check.version || filedComments.pending())
        return setCheck({state:"wait-uncertain"});
      comparison.current={view:parsed.data,reader};
      setCheck({...check,data:{...check.data,queue:undefined},clarification:parsed.data});
    } catch (error) {
      if (error instanceof BuildRequestError && (error.status===401 || error.status===403)) denyAccess();
      else if (pending.current===token) setCheck({state:"wait-uncertain"});
    } finally {
      if (pending.current===token) pending.current=null;
    }
  }

  // The archive can recover only the first attempt. Match both reads to
  // its original filing, even after the owner has corrected the assignment.
  async function checkReceipt(revision:number, fallback:"queued"|"uncertain"|"unverified",
    current:()=>boolean, changed:()=>boolean) {
    if(!clarification?.recover || document.hidden) return setCheck({state:fallback,revision});
    setCheck({state:"reconciling"});
    const result=await clarification.recover(eventId);
    if(!current()) return;
    if(changed()) return setCheck({state:"changed"});
    if(result!=="confirmed" && result!=="rejected") return setCheck({state:fallback,revision});
    const value=await session.request({action:"read-review-note-routing",eventId});
    if(!current()) return;
    if(changed()) return setCheck({state:"changed"});
    const data=routingStatusFor(eventId,readMinimum()).parse(value);
    if(!data) return missing();
    const delivery=data.delivery;
    if(delivery.state==="unknown" || delivery.state!==(result==="confirmed"?"confirmed":"verified-rejection") ||
      delivery.sequence!==1 || delivery.classificationRevision!==revision)
      return setCheck({state:"unverified",revision});
    if(data.current) filedComments.remember(eventId,data.current.revision,true);
    setCheck({state:"ready",data,version:filedComments.version()});
  }

  const receiptRevision=check && "revision" in check ? check.revision :
    check?.state==="ready" && check.data.delivery.state==="possible-send" && check.data.delivery.sequence===1
      ? check.data.delivery.classificationRevision : undefined;

  async function confirm() {
    const held = offer.current;
    if (!held?.reader.confirm || blocked || pending.current || !session.canRequest() ||
        check?.state !== "ready" || check.version !== filedComments.version() || filedComments.pending() ||
        held.input.eventId !== eventId || held.input.classificationRevision < readMinimum()) return;
    discard();
    const token = pending.current = Symbol();
    setCheck({state:"staging"});
    let fallback:"queued"|"uncertain"="uncertain";
    const current=()=>pending.current===token && session.canRequest();
    const changed=()=>filedComments.pending() || check.version!==filedComments.version() ||
      held.input.classificationRevision<readMinimum();
    try {
      try {
        const result=await held.reader.confirm(held.input,{action:"confirm-reference",confirmation:held.confirmation});
        if(!current()) return;
        if(result==="held") return setCheck({state:"held"});
        if(result==="queued") fallback="queued";
      } catch(error) {
        if(error instanceof BuildRequestError && (error.status===401 || error.status===403)) throw error;
      }
      if(!current()) return;
      if(changed()) return setCheck({state:"changed"});
      await checkReceipt(held.input.classificationRevision, fallback, current, changed);
    } catch(error) {
      if(error instanceof BuildRequestError && (error.status===401 || error.status===403)) denyAccess();
      else if(current()) setCheck({state:fallback, revision:held.input.classificationRevision});
    } finally {
      if(pending.current===token) pending.current=null;
    }
  }

  async function run(kind: "delivery" | "preview" | "recover" | "attempts", choice?: string, watching=false) {
    if (check?.state === "staging" || check?.state === "reconciling" || blocked || filedComments.pending() || !session.canRequest() || check?.state === "invalid") return;
    if (kind === "recover" && (pending.current || !clarification?.recover || !receiptRevision)) return;
    const prior=kind==="attempts" && check?.state==="ready" ? check.data.delivery : undefined;
    if (kind==="attempts" && (!prior || prior.state==="unknown" || pending.current || stale)) return;
    const previous = kind === "preview" && check?.state === "ready" ? check : undefined;
    if (kind === "preview" && (!previous || pending.current || previous.version !== filedComments.version()
      || (previous.data.current?.revision ?? 0) < readMinimum())) return;
    const offered = comparison.current;
    const selected = choice !== undefined && offered && offered.view === previous?.clarification ? offered.view : undefined;
    const option = selected?.advice==="outcome" ? selected.choices.find(row=>row.choice===choice)
      : selected?.advice==="wait" && selected.recheck && selected.recheck===choice ? {choice:selected.recheck,purpose:selected.purpose} : undefined;
    if (choice !== undefined && !option) return;
    if (!watching) setWatchUntil(0);
    offer.current = null;
    comparison.current = null;
    const token = Symbol();
    pending.current = token;
    const started = filedComments.version();
    const active = () => pending.current === token && session.canRequest();
    const changed = () => filedComments.version() !== started || filedComments.pending();
    setCheck(previous ? { ...previous, advice: undefined, clarification: undefined, state: "previewing" } : { state: "loading" });
    let offline = false;
    try {
      // Keep obsolete reads under the shared access signal so late denials still apply.
      if (previous) {
        const classificationRevision = previous.data.current?.revision ?? 0;
        const input = routingPreviewRequest.parse({ action: "preview-review-note-routing", eventId, classificationRevision });
        const obsolete = () => changed() || classificationRevision < readMinimum();
        let deliveryHold: RoutingClarification | undefined;
        if (clarification && previous.data.delivery.state === "unknown" && previous.data.delivery.reason !== "inconsistent") {
          offline = true;
          const reader = option && offered ? offered.reader : clarification();
          const response = option ? await reader.choose(input, { choice: option.choice }) : await reader.compare(input);
          if (!active()) return;
          if (obsolete()) return setCheck({ state: "changed" });
          if (response === null) return missing();
          if (response === "changed" || response === "busy") {
            conflict();
            return setCheck({ state: "clarification-conflict" });
          }
          const selected = routingOffer.safeParse(response);
          const view = selected.success && reader.confirm && option && selected.data.purpose === option.purpose
            ? routingClarification.parse({advice:"suggest", purpose:option.purpose}) : routingClarification.parse(response);
          if (view.advice==="deferred" && (option || view.revision>classificationRevision || !reader.cancelWait))
            throw new Error("Unexpected queued reference");
          if (view.advice==="wait" && view.reservation && (!view.recheck || view.reservation===view.recheck ||
              view.reservation===option?.choice || !reader.defer || !reader.cancelWait))
            throw new Error("Unexpected reservation");
          if (view.advice === "plan") {
            const filing = previous.data.current;
            if (option || view.classificationRevision !== classificationRevision ||
                filing?.disposition !== "request" || filing.target?.comparison !== "matched" ||
                view.product.id !== filing.target.id || view.product.revision !== filing.target.revision)
              throw new Error("Unexpected plan scope");
          }
          if (selected.success) offer.current = { confirmation:selected.data.confirmation, input, reader };
          if ((option && view.advice === "outcome") || ("purpose" in view && view.purpose !== option?.purpose) ||
              (view.advice==="wait" && view.recheck && view.recheck===option?.choice)) {
            throw new Error("Unexpected routing clarification");
          }
          if (view.advice !== "delivery") {
            if (view.advice === "outcome" || view.advice==="deferred" || (view.advice==="wait" && view.recheck)) comparison.current = { view, reader };
            setCheck({ ...previous, data:{...previous.data,queue:undefined},state: "ready", advice: undefined, clarification: view });
            return;
          }
          // Read the receipt through the existing preview. An earlier attempt
          // keeps its original classification.
          deliveryHold = view;
        }
        const value = await session.request(input, disableOn404);
        if (!active()) return;
        if (obsolete()) return setCheck({ state: "changed" });
        const result = routingPreviewFor(eventId, classificationRevision).parse(value);
        if (result === null) return missing();
        setCheck({ ...previous, state: "ready", advice: deliveryHold ? undefined : result.advice,
          clarification: deliveryHold, data: { ...previous.data, delivery: result.delivery, attempts:undefined, queue:undefined } });
        return;
      }
      if (kind === "recover" && receiptRevision) {
        offline = true;
        await checkReceipt(receiptRevision,"unverified",active,changed);
        return;
      }
      const input = routingStatusRequest.parse({ action: "read-review-note-routing", eventId,
        ...(kind==="attempts" ? {includeAttempts:true} : {}) });
      const value = await session.request(input);
      if (!active()) return;
      const needsRefresh = changed();
      const data = routingStatusFor(eventId, readMinimum(),kind==="attempts").parse(value);
      if (data && prior && prior.state!=="unknown") {
        const latest=data.delivery;
        const seen=data.attempts?.find(row=>row.sequence===prior.sequence);
        if (latest.state==="unknown") {
          if (latest.reason!=="inconsistent") throw Error("Missing delivery evidence");
        } else if (latest.sequence<prior.sequence || (prior.state==="confirmed" && latest.sequence!==prior.sequence) ||
            (seen && (seen.classificationRevision!==prior.classificationRevision ||
              (prior.state!=="possible-send" && prior.state!==seen.state)))) {
          throw Error("Delivery evidence changed");
        }
      }
      if (data?.current) filedComments.remember(eventId, data.current.revision, true);
      if (needsRefresh) return setCheck({ state: "changed" });
      if (data === null) return missing();
      setCheck({ state: "ready", data, version: filedComments.version() });
    } catch (error) {
      if (error instanceof BuildRequestError && offline && (error.status === 401 || error.status === 403)) denyAccess();
      else if (error instanceof BuildRequestError && error.status === 404) disable();
      else if (active()) {
        if (error instanceof BuildRequestError && error.status === 409) {
          conflict();
          setCheck({ state: offline ? "clarification-conflict" : "conflict" });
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

  // Only watch a purpose selected by the owner. Each response must supply a
  // new one-use token. Never repeat a lost request or submit a confirmation.
  const wait = check?.state==="ready" && check.clarification?.advice==="wait"
    ? check.clarification.recheck : undefined;
  useLayoutEffect(()=>{
    if (!watchUntil) return;
    const stop=()=>setWatchUntil(0);
    if (blocked || stale || document.hidden || Date.now()>=watchUntil ||
        (!wait && check?.state!=="previewing")) return stop();
    document.addEventListener("visibilitychange",stop);
    const timer=wait ? window.setTimeout(()=>{
      if (document.hidden || Date.now()>=watchUntil || !session.canRequest()) return stop();
      void run("preview",wait,true);
    },15_000) : undefined;
    return ()=>{
      document.removeEventListener("visibilitychange",stop);
      window.clearTimeout(timer);
    };
  },[watchUntil,blocked,stale,wait,check]);
  return { watch:wait && !blocked && !stale ? ()=>setWatchUntil(watchUntil ? 0 : Date.now()+180_000) : undefined,
    watching:!!watchUntil, check: stale ? { state: "changed" } as const : check, blocked, filingPending, close, invalidate,
    changeWait: !blocked && !stale && check?.state==="ready" &&
      (check.clarification?.advice==="deferred" || (check.clarification?.advice==="wait" && check.clarification.reservation))
      ? changeWait : undefined,
    confirm: !blocked && !stale && offer.current ? confirm : undefined,
    recover: clarification?.recover && !stale && receiptRevision
      ? () => void run("recover") : undefined,
    attempts: () => void run("attempts"), refresh: () => void run("delivery"), preview: () => void run("preview"), choose: (choice: string) => void run("preview", choice) };
}

type FilingCatalog = {products:LookupProduct[];canReview:boolean};

export function CommentDelivery({ delivery, comparison, draftPlan, catalog }: {
  catalog?: FilingCatalog;
  draftPlan?: (offer:PlanningOffer)=>void;
  delivery: ReturnType<typeof useCommentDelivery>;
  comparison?: ReviewNoteFeatures;
}) {
  const content = useId();
  const question = useId();
  const toggleButton = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const { check, blocked, refresh, preview, close } = delivery;
  const clarification = check?.state === "ready" ? check.clarification : undefined;
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <FormButton ref={toggleButton} size="sm" aria-expanded={!!check} aria-controls={check ? content : undefined}
        aria-disabled={!check && blocked} onClick={check ? close : refresh}>
        {check ? "Hide delivery check" : "Check delivery"}
      </FormButton>
      {check && <FormButton ref={previewButton} size="sm" aria-controls={content} aria-disabled={blocked || check.state !== "ready"}
        onClick={preview}>Preview routing</FormButton>}
    </div>
    {delivery.filingPending && <p role="status" className="fm-meta">Waiting for the filing request to finish.</p>}
    {check && <section id={content} aria-label="Delivery check"
      className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
      <div role="status">
        {check.state === "reconciling" && <p>Checking the delivery receipt…</p>}
        {check.state === "staging" && <p>Checking this request and discussion…</p>}
        {check.state === "wait-uncertain" && <p>Queue status unknown. Refresh delivery, then preview routing to check before trying again.</p>}
        {check.state === "wait-cancelled" && <p>Queue cancelled. This instruction will not send a reference.</p>}
        {check.state === "queued" && <p>Reference queued. Delivery is not confirmed.{!delivery.recover && " Refresh delivery to check the current status."}</p>}
        {check.state === "held" && <p>This confirmation did not queue a reference. Refresh delivery to check the current status.</p>}
        {check.state === "uncertain" && <p>Confirmation reply unavailable. The discussion may have received the reference.</p>}
        {check.state === "unverified" && <p>Could not verify the receipt. Delivery is unknown. Check again before you retry.</p>}
        {check.state === "loading" && <p>Checking delivery…</p>}
        {check.state === "previewing" && <p>Checking routing advice…</p>}
        {check.state === "changed" && <p>Refresh delivery to check the latest assignment and delivery evidence.</p>}
        {check.state === "ready" && <DeliveryResult catalog={catalog} status={check.data} comparison={comparison} advice={check.advice} pendingWait={clarification?.advice==="deferred"} />}
        {clarification && clarification.advice !== "outcome" && <div>
          {"purpose" in clarification && <>
            <p className="font-medium">Selected purpose</p>
            <p>{clarification.purpose}</p>
          </>}
          <p>{describeClarification(clarification)}</p>
          {clarification.advice==="deferred" && <p>Filing change {clarification.revision} · Wait until {new Date(clarification.until).toLocaleTimeString()}.
            {" "}Refresh delivery to check the result.</p>}
          {clarification.advice === "history-unknown" && <p>Check delivery first.</p>}
          {(clarification.advice === "purpose-unknown" || clarification.advice === "stale-choice" || clarification.advice === "stale") &&
            <p>Check the confirmed purposes before you preview routing again.</p>}
        </div>}
      </div>
      {check.state==="ready" && check.data.routingFeedback && !blocked && !delivery.watching &&
        <RoutingFeedback status={check.data} advice={clarification?.advice ?? check.advice} />}
      {check.state==="ready" && check.data.attempts && <DeliveryHistory status={check.data} trigger={toggleButton} />}
      {clarification?.advice === "wait" && delivery.watch && <div className="space-y-2">
        <p>{delivery.watching ? "Checking every 15 seconds while this view stays open." :
          "Check this discussion every 15 seconds for up to 3 minutes."} Nothing is sent without your confirmation.</p>
        <FormButton size="sm" onClick={delivery.watch}>{delivery.watching ? "Stop checking" : "Watch for availability"}</FormButton>
      </div>}
      {delivery.changeWait && <div className="space-y-2">
        {clarification?.advice==="wait" && <p>Allow one reference when this discussion is free within 10 minutes, even after you leave.
          Your comment and goal stay private. This starts no work.</p>}
        <FormButton size="sm" onClick={()=>{
          previewButton.current?.focus();
          void delivery.changeWait?.();
        }}>{clarification?.advice==="wait" ? "Queue when free" : "Cancel queued reference"}</FormButton>
      </div>}
      {clarification?.advice === "plan" && !blocked && draftPlan && <div className="space-y-2">
        <p>Write a separate request in Ask AI. Your comment and goal stay private.</p>
        <FormButton size="sm" onClick={()=>draftPlan(clarification)}>Draft a review plan</FormButton>
      </div>}
      {clarification?.advice === "suggest" && delivery.confirm && <div className="space-y-2">
        <p>Queue a reference for this discussion. Your comment and goal stay private. This starts no work.</p>
        <FormButton size="sm" onClick={() => {
          toggleButton.current?.focus();
          void delivery.confirm?.();
        }}>Confirm and queue reference</FormButton>
      </div>}
      {clarification?.advice === "outcome" && !blocked && <section aria-labelledby={question} className="space-y-2">
        <h4 id={question} className="font-medium">{describeClarification(clarification)}</h4>
        <ul className="space-y-2">
          {clarification.choices.map(({ choice, purpose }) => <li key={choice}>
            <FormButton className="w-full text-left"
              onClick={() => {
                previewButton.current?.focus();
                delivery.choose(choice);
              }}><span className="min-w-0 w-full whitespace-normal [overflow-wrap:anywhere]">{purpose}</span></FormButton>
          </li>)}
        </ul>
      </section>}
      {check.state === "conflict" && <p role="alert">A change was in progress. Refresh delivery to check again.</p>}
      {check.state === "clarification-conflict" && <p role="alert">Review the filing and refresh delivery before comparing again.</p>}
      {check.state === "invalid" && <p role="alert">DearBuild couldn’t request the delivery check. Reopen this comment to try again.</p>}
      {check.state === "unavailable" && <p role="alert">Couldn’t check delivery. Use Refresh delivery to try again.</p>}
      {check.state === "preview-invalid" && <p role="alert">DearBuild couldn’t request routing advice. Refresh delivery before trying again.</p>}
      {check.state === "preview-unavailable" && <p role="alert">Routing advice is unavailable. Refresh delivery before trying again.</p>}
      {delivery.recover && <div>
        <p>Find receipt checks the original discussion without sending again.</p>
        <FormButton size="sm" aria-disabled={blocked} onClick={() => {
          if (blocked) return;
          toggleButton.current?.focus();
          delivery.recover?.();
        }}>Find receipt</FormButton>
      </div>}
      {check.state==="ready" && check.data.delivery.state!=="unknown" && !check.data.attempts &&
        <FormButton size="sm" aria-disabled={blocked} onClick={()=>{
          if (!blocked) { toggleButton.current?.focus(); delivery.attempts(); }
        }}>Show delivery history</FormButton>}
      {check.state !== "invalid" && check.state !== "staging" && check.state !== "reconciling" && <FormButton size="sm" aria-disabled={blocked} onClick={refresh}>Refresh delivery</FormButton>}
    </section>}
  </div>;
}

const disposition = { idea: "Idea", request: "Request", undecided: "Undecided" };

function DeliveryResult({ status, comparison, advice, pendingWait, catalog }: {
  catalog?: FilingCatalog;
  pendingWait: boolean;
  status: RoutingStatus; comparison?: ReviewNoteFeatures; advice?: OwnerRoutingPreview["advice"];
}) {
  const { current } = status;
  const target = current?.target;
  // Lookup owners see the Estio catalog, not the workspace comparison panel.
  // Never borrow a name from a later revision or another edition.
  const feature = target?.comparison !== "matched" ? undefined : catalog
    ? catalog.products.find(item => item.kind === "feature" && item.app !== "substo" &&
        item.id === target.id && item.revision === target.revision)
    : comparison?.eventId === status.eventId && !comparison.partial
      ? comparison.candidates.find(candidate => candidate.id === target.id && candidate.revision === target.revision)
      : undefined;
  return <dl className="space-y-2">
    <div>
      <dt className="font-medium">Current assignment at last check</dt>
      <dd>
        {current ? <>
          <p>Change {current.revision} · {disposition[current.disposition]}</p>
          {target ? <>
            <p>{feature?.name ?? (catalog ? "Previously recorded feature" : target.id)} · Product revision {target.revision}</p>
            {target.comparison !== "matched" && <p>Review the filing. {target.comparison === "stale"
              ? "The feature comparison changed." : "DearBuild couldn’t verify the feature comparison."}</p>}
            {target.comparison === "matched" && !feature && (!catalog || catalog.canReview) &&
              <p>Use {catalog ? "Review filing" : "Compare features"} to check the feature name.</p>}
          </> : <p>Unfiled · Assignment removed</p>}
        </> : <p>Unfiled · No changes yet</p>}
      </dd>
    </div>
    {advice && <div>
      <dt className="font-medium">Routing advice</dt>
      <dd>{describeRoutingPreview({ advice })}</dd>
    </div>}
    {!pendingWait && <div>
      <dt className="font-medium">Delivery evidence</dt>
      <dd>{status.queue ? <>
        <p>Queue for filing change {status.queue.revision}</p>
        {status.queue.state==="waiting" && <p>Waiting until {new Date(status.queue.until).toLocaleTimeString()}. Preview routing to cancel.</p>}
        {status.queue.state==="cancelled" && <p>You cancelled this instruction.</p>}
        {status.queue.state==="held" && <p>The checks stopped delivery. Preview routing to review the current options.</p>}
        {status.queue.state==="expired" && <p>The 10-minute wait ended.</p>}
        <p>No delivery attempt was recorded.</p>
      </> : describeRoutingDelivery(status)}
      </dd>
    </div>}
  </dl>;
}

function DeliveryHistory({status,trigger}:{status:RoutingStatus; trigger:{current:HTMLButtonElement|null}}) {
  const title=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{
    // Leave the long list out of the live region. Never move focus if
    // the owner has already gone to another control while waiting.
    if (trigger.current===document.activeElement) title.current?.focus();
  },[trigger]);
  const {attempts,current}=status;
  if (!attempts) return null;
  return <section className="space-y-1">
    <h4 ref={title} tabIndex={-1} className="font-medium">Delivery history</h4>
    {attempts.at(-1)!.sequence>1 && <p>Showing the latest {attempts.length} attempts.</p>}
    <ol className="divide-y divide-form-line" aria-label="Delivery attempts, newest first">
      {attempts.map(row=><li key={row.sequence} className="py-2">
        <p>Attempt {row.sequence} · Filing change {row.classificationRevision}
          {row.classificationRevision!==current?.revision && " · Earlier filing"}</p>
        <p className="fm-meta">Recorded <time dateTime={row.attemptedAt}>{new Date(row.attemptedAt).toLocaleString()}</time></p>
        <p>{row.receivedAt ? <>{row.state==="confirmed" ? "Confirmed" : "Rejected"}{" "}
          <time dateTime={row.receivedAt}>{new Date(row.receivedAt).toLocaleString()}</time></> :
          "No receipt yet. Delivery is uncertain."}</p>
      </li>)}
    </ol>
  </section>;
}
