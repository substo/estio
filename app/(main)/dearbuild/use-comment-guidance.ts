"use client";

import { useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import {
  pendingFor, reviewConfirmation, reviewPreviewFor, reviewReceiptFor, reviewRecovery, reviewResultFor,
  shareConfirmation, sharePreviewFor, shareReceiptFor, shareRecovery, shareResultFor,
  type PendingPage, type Proposal, type ReviewRequest, type ShareRequest,
} from "@/lib/build/review-guidance-api";
import { BuildRequestError, useBuildRequests, type GuidanceRequest } from "./access-boundary";

type Share = Extract<ShareRequest, { action: "confirm" }>;
type Review = Extract<ReviewRequest, { action: "confirm" }>;
type Confirmation = { kind: "share"; input: Share } | { kind: "review"; input: Review };
type Outcome = Review["reviewed"]["outcome"];
type ReviewDraft = { outcome?: Outcome; reason: string };
const emptyReview: ReviewDraft = { reason: "" };
const emptyShare = { feedback: { text: "", reason: "" }, decision: { text: "", reason: "" } };
type Record = {
  share: typeof emptyShare;
  reviews: Map<string, ReviewDraft>;
  recovery?: { confirmation: Confirmation; sending: boolean };
};
type Pages = { first: PendingPage; items: Proposal[]; cursors: string[]; before: string | null; version: number };
type Step = { kind: "browse" } | { kind: "share"; preview?: Share } |
  { kind: "review"; item: Proposal; preview?: Review };
const browse: Step = { kind: "browse" };
const refreshFiling = "The filing or proposals changed. Refresh proposals before you continue.";
const uncertain = "DearBuild couldn’t verify the result. Check the receipt before you continue.";

export function useGuidanceSession(unavailable: boolean) {
  const { guidance, filedComments, isDenied } = useBuildRequests();
  const [records] = useState(() => new Map<string, Record>());
  const [disabled] = useState(() => new Set<GuidanceRequest["kind"]>());
  const stopped = useRef(unavailable);
  const [, changed] = useReducer(value => value + 1, 0);
  useLayoutEffect(() => {
    stopped.current = unavailable;
    return () => { stopped.current = true; records.clear(); };
  }, [records, unavailable]);

  async function send(request: GuidanceRequest) {
    if (stopped.current || disabled.has(request.kind)) throw new Error("Guidance unavailable");
    try {
      return await guidance(request);
    } catch (error) {
      if (!stopped.current && error instanceof BuildRequestError && error.status === 404) {
        disabled.add(request.kind);
        changed();
      }
      throw error;
    }
  }

  return { records, disabled, filedComments, send, changed, available: () => !stopped.current && !isDenied() };
}

export type GuidanceSession = ReturnType<typeof useGuidanceSession>;

export function useCommentGuidance({ eventId, session, authorize, missing }: {
  eventId: string;
  session: GuidanceSession;
  authorize: () => Promise<boolean>;
  missing: () => void;
}) {
  const { filedComments, records } = session;
  const [open, setOpen] = useState(false);
  const [record] = useState(() => records.get(eventId) ?? { share: emptyShare, reviews: new Map() } as Record);
  const [step, setStep] = useState<Step>(browse);
  const [pages, setPages] = useState<Pages>();
  const [busy, setBusy] = useState<"lookup" | "older" | "preview" | "confirm" | "recover">();
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const operation = useRef<symbol | null>(null);
  const version = useSyncExternalStore(filedComments.subscribe, filedComments.version, filedComments.version);
  // Product can observe a higher revision without a local filing write.
  const readMinimum = () => filedComments.minimum(eventId);
  const minimum = useSyncExternalStore(filedComments.subscribe, readMinimum, readMinimum);
  const stale = !!pages && (pages.version !== version || filedComments.pending() || (pages.first.current?.revision ?? 0) < minimum);
  const disabled = session.disabled;
  const stepUnavailable = step.kind !== "browse" && (disabled.has("review") || disabled.has(step.kind));

  useLayoutEffect(() => () => { operation.current = null; }, []);
  useLayoutEffect(() => {
    if (stepUnavailable) {
      operation.current = null;
      setBusy(undefined);
      setStep(browse);
    } else if (stale && busy !== "confirm" && busy !== "recover") {
      operation.current = null;
      setBusy(undefined);
      setPages(undefined);
      setStep(browse);
      setProblem(refreshFiling);
    }
  }, [stale, busy, stepUnavailable]);

  function remember() {
    records.set(eventId, record);
    session.changed();
  }
  function forget() {
    records.delete(eventId);
    missing();
  }
  function close() {
    operation.current = null;
    setOpen(false);
    setBusy(undefined);
    setStep(browse);
    setPages(undefined);
    setProblem("");
    setNotice("");
  }
  function back() {
    operation.current = null;
    setBusy(undefined);
    setStep(browse);
    setProblem("");
  }
  function start(phase: NonNullable<typeof busy>) {
    const token = Symbol();
    operation.current = token;
    setBusy(phase);
    setProblem("");
    return {
      active: () => operation.current === token && session.available(),
      done() {
        if (operation.current !== token) return;
        operation.current = null;
        setBusy(undefined);
      },
    };
  }
  async function load(older = false, keepNotice = false) {
    if (!session.available() || disabled.has("review") || filedComments.pending() ||
        (operation.current && busy !== "lookup" && busy !== "older")) return;
    if (older && operation.current) return;
    const previous = older ? pages : undefined;
    if (older && (!previous?.before || !isFresh(previous))) return;
    const before = previous?.before ?? undefined;
    const observed = filedComments.version();
    const op = start(older ? "older" : "lookup");
    if (!keepNotice) setNotice("");
    if (!older) {
      setStep(browse);
      setPages(undefined);
    }
    try {
      const value = await session.send({ kind: "review", input: { action: "pending", eventId, ...(before && { before }) } });
      if (!op.active()) return;
      if (observed !== filedComments.version() || filedComments.pending()) {
        setPages(undefined);
        setProblem(refreshFiling);
        return;
      }
      const result = pendingFor(eventId, filedComments.minimum(eventId), before).safeParse(value);
      if (!result.success) {
        setPages(undefined);
        setProblem(refreshFiling);
        return;
      }
      const next = result.data;
      if (!next) return forget();
      if (next.current) filedComments.remember(eventId, next.current.revision, true);
      const items = previous?.items ?? [];
      const cursors = before && previous ? [...previous.cursors, before] : [];
      if (previous && (JSON.stringify(previous.first.current) !== JSON.stringify(next.current) ||
        (next.before !== null && cursors.includes(next.before)) ||
        next.proposals.some(proposal => items.some(item => item.draftEventId === proposal.draftEventId)))) {
        setPages(undefined);
        setProblem(refreshFiling);
        return;
      }
      setPages({ first: previous?.first ?? next, items: [...items, ...next.proposals], cursors,
        before: next.before, version: filedComments.version() });
    } catch (error) {
      if (op.active() && !disabled.has("review")) {
        setProblem(error instanceof BuildRequestError && error.status === 409
          ? refreshFiling : "Couldn’t load proposals. Refresh proposals to try again.");
        setPages(undefined);
      }
    } finally {
      op.done();
    }
  }

  function isFresh(snapshot: Pages) {
    return snapshot.version === filedComments.version() && !filedComments.pending() &&
      (snapshot.first.current?.revision ?? 0) >= filedComments.minimum(eventId);
  }
  function canEdit() {
    return pages && isFresh(pages) && session.available() && !operation.current && !record.recovery && !disabled.has("review");
  }
  function changeStep(next: Step) {
    if (!canEdit() || (next.kind === "share" && (!pages?.first.current?.shareFeature || disabled.has("share")))) return;
    setStep(next);
    setProblem("");
    setNotice("");
  }
  const reviewDraft = step.kind === "review" ? record.reviews.get(step.item.draftEventId) ?? emptyReview : emptyReview;
  function editShare(next: Record["share"]) {
    if (step.kind !== "share" || !canEdit()) return;
    record.share = next;
    remember();
    setProblem("");
  }
  function editReview(next: ReviewDraft) {
    if (step.kind !== "review" || !canEdit()) return;
    record.reviews.set(step.item.draftEventId, next);
    remember();
    setProblem("");
  }
  async function preview() {
    if (!canEdit() || !pages || step.kind === "browse" || (step.kind === "share" && disabled.has("share"))) return;
    const op = start("preview");
    const current = () => op.active() && isFresh(pages);
    try {
      if (step.kind === "share") {
        const input = sharePreviewFor(pages.first, record.share.feedback, record.share.decision);
        const value = await session.send({ kind: "share", input });
        if (!current()) return;
        const result = shareResultFor(input, pages.first).parse(value);
        if (!result) return forget();
        setStep({ kind: "share", preview: shareConfirmation.parse({ action: "confirm", consent: "share-with-project",
          reviewed: result.reviewed, reviewRef: result.reviewRef }) });
      } else if (reviewDraft.outcome) {
        const input = reviewPreviewFor(step.item, reviewDraft.outcome, reviewDraft.reason);
        const value = await session.send({ kind: "review", input });
        if (!current()) return;
        const result = reviewResultFor(input, step.item).parse(value);
        if (!result) return forget();
        setStep({ ...step, preview: reviewConfirmation.parse({
          action: "confirm", consent: "publish-review-reason", reviewed: result.reviewed }) });
      }
    } catch (error) {
      if (!current()) return;
      if (error instanceof BuildRequestError && error.status === 409) {
        setStep(browse);
        setPages(undefined);
        setProblem(refreshFiling);
      } else if (disabled.has(step.kind)) {
        setStep(browse);
      } else {
        setProblem(error instanceof BuildRequestError && error.status === 400
          ? "Check your project text before you preview again." : "Couldn’t verify this preview. Preview again.");
      }
    } finally {
      op.done();
    }
  }

  async function settle(confirmation: Confirmation, recovering: boolean) {
    if (!session.available() || operation.current || disabled.has(confirmation.kind)) return;
    const op = start(recovering ? "recover" : "confirm");
    const recovery = { confirmation, sending: true };
    record.recovery = recovery;
    remember();
    setStep(browse);
    setNotice("");
    let saved = false;
    let authorized = !recovering;
    try {
      if (recovering) {
        authorized = await authorize();
        if (!op.active()) return;
        if (!authorized) return forget();
      }
      if (confirmation.kind === "share") {
        const { reviewed, reviewRef } = confirmation.input;
        const input = recovering ? shareRecovery.parse({ action: "recover", reviewed, reviewRef }) : confirmation.input;
        const value = await session.send({ kind: "share", input });
        if (!op.active()) return;
        if (!shareReceiptFor(input).parse(value)) return forget();
        record.share = emptyShare;
        setNotice("Submission saved. Check pending proposals below.");
      } else {
        const { reviewed } = confirmation.input;
        const input = recovering ? reviewRecovery.parse({ action: "recover", reviewed }) : confirmation.input;
        const value = await session.send({ kind: "review", input });
        if (!op.active()) return;
        if (!reviewReceiptFor(input).parse(value)) return forget();
        record.reviews.delete(reviewed.draftEventId);
        setNotice(reviewed.outcome === "accept" ? "Acceptance saved." : "Dismissal saved.");
      }
      delete record.recovery;
      saved = true;
    } catch (error) {
      if (!op.active()) return;
      if (authorized && error instanceof BuildRequestError && (error.status === 409 || (!recovering && error.status === 400))) {
        delete record.recovery;
        setPages(undefined);
        setProblem(recovering ? "No matching receipt. Refresh proposals and preview again before confirming."
          : error.status === 409 ? refreshFiling : "DearBuild rejected these details. Refresh proposals and check your entries.");
      } else if (!disabled.has(confirmation.kind)) {
        setProblem(uncertain);
      }
    } finally {
      recovery.sending = false;
      if (session.available()) session.changed();
      op.done();
    }
    if (saved) void load(false, true);
  }

  function confirm() {
    if (!canEdit() || step.kind === "browse" || disabled.has(step.kind)) return;
    if (step.kind === "share" && step.preview) void settle({ kind: "share", input: step.preview }, false);
    if (step.kind === "review" && step.preview) void settle({ kind: "review", input: step.preview }, false);
  }

  return { open, close, back, step, pages: stale ? undefined : pages, busy, problem, notice, record,
    reviewDraft, disabled, filingPending: filedComments.pending(),
    show: () => { setOpen(true); void load(); },
    refresh: () => void load(), older: () => void load(true),
    startShare: () => changeStep({ kind: "share" }),
    startReview: (item: Proposal) => { if (item.eligible) changeStep({ kind: "review", item }); },
    edit: () => {
      if (step.kind === "share") changeStep({ kind: "share" });
      if (step.kind === "review") changeStep({ kind: "review", item: step.item });
    },
    editShare, editReview, preview: () => void preview(), confirm,
    recover: () => {
      if (record.recovery && !record.recovery.sending) void settle(record.recovery.confirmation, true);
    },
  };
}

export type GuidanceEditor = ReturnType<typeof useCommentGuidance>;
