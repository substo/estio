"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  associationHistoryFor, associationReceiptFor, associationReviewFor,
  type LibraryAssociationCommand, type LibraryAssociationRequest, type LibraryAssociationReview,
} from "@/lib/build/review-note-association-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";

export type FilingItem = NonNullable<LibraryAssociationReview["current"]>;
export type FilingIntent = { command: LibraryAssociationCommand; feature?: LibraryAssociationReview["choices"]["candidates"][number] };
type Draft = { reason: string; outcome: string };
type Recovery = { draft: Draft; pending?: FilingIntent };
const empty = { reason: "", outcome: "" };

// Drafts, revision floors and unresolved writes survive leaving a comment.
export function useFilingSession(unavailable: boolean) {
  const { association, isDenied } = useBuildRequests();
  const [records] = useState(() => new Map<string, Recovery>());
  const [revisions] = useState(() => new Map<string, number>());
  const [writes, setWrites] = useState(() => new Map<string, number>());
  const [disabled, setDisabled] = useState(false);
  const stopped = useRef(false);
  const memoryAvailable = useRef(!unavailable);
  useLayoutEffect(() => {
    memoryAvailable.current = !unavailable;
    if (unavailable) setWrites(new Map());
    return () => {
      memoryAvailable.current = false;
      revisions.clear();
    };
  }, [revisions, unavailable]);
  useLayoutEffect(() => {
    stopped.current = unavailable || disabled;
    if (stopped.current) records.clear();
    return () => { stopped.current = true; records.clear(); };
  }, [records, unavailable, disabled]);

  async function send(input: LibraryAssociationRequest) {
    if (stopped.current) throw new Error("Filing unavailable");
    try {
      return await association(input);
    } catch (error) {
      // A late canonical 404 applies to filing alone for the rest of the session.
      if (error instanceof BuildRequestError && error.status === 404) {
        stopped.current = true;
        records.clear();
        setDisabled(true);
      }
      throw error;
    }
  }
  const minimumRevision = (eventId: string) => revisions.get(eventId) ?? 0;
  function observeRevision(eventId: string, revision: number) {
    if (memoryAvailable.current && !isDenied() && revision > minimumRevision(eventId)) revisions.set(eventId, revision);
  }
  function countWrite(eventId: string, delta: number) {
    if (!memoryAvailable.current || isDenied()) return;
    setWrites(previous => {
      const next = new Map(previous);
      const count = (next.get(eventId) ?? 0) + delta;
      if (count > 0) next.set(eventId, count);
      else next.delete(eventId);
      return next;
    });
  }
  async function submit(command: LibraryAssociationCommand) {
    const { eventId } = command;
    countWrite(eventId, 1);
    try {
      const receipt = associationReceiptFor(command).parse(await send(command));
      // A late receipt raises the floor without changing the saved retry command.
      if (receipt) observeRevision(eventId, receipt.revision);
      return receipt;
    } finally {
      countWrite(eventId, -1);
    }
  }
  return { records, disabled, send, submit, available: () => !stopped.current, minimumRevision, observeRevision,
    writing: (eventId: string) => writes.has(eventId) };
}
export type FilingSession = ReturnType<typeof useFilingSession>;

type History = { start: number; items: FilingItem[]; beforeRevision: number | null };
type Busy = "review" | "save" | "history";
export type FilingProps = { eventId: string; filing: FilingSession; canRequest: () => boolean; missing: () => void };

export function useCommentFiling({ eventId, filing, canRequest, missing }: FilingProps) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<LibraryAssociationReview>();
  const [history, setHistory] = useState<History>();
  const [busy, setBusy] = useState<Busy>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [record, setRecord] = useState<Recovery>(() => filing.records.get(eventId) ?? { draft: empty });
  const operation = useRef<symbol | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const historyTitle = useRef<HTMLHeadingElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => () => { operation.current = null; }, []);
  useLayoutEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);
  function remember(next: Recovery) {
    filing.records.set(eventId, next);
    setRecord(next);
  }
  function close() {
    operation.current = null;
    setOpen(false);
    setBusy(undefined);
    setReview(undefined);
    setHistory(undefined);
    setProblem("");
    setNotice("");
  }

  // Never abort individual reads. The access boundary must still see late denials.
  async function run(action: "review" | "history" | FilingIntent) {
    if (!canRequest() || !filing.available()) return;
    if (operation.current && !(action === "review" && (busy === "review" || busy === "history"))) return;
    let phase: Busy = typeof action === "string" ? action : "save";
    const token = Symbol();
    operation.current = token;
    const active = () => operation.current === token && canRequest() && filing.available();
    const unavailable = () => {
      filing.records.set(eventId, { draft: empty });
      missing();
    };
    setBusy(phase);
    setProblem("");
    setNotice("");
    if (phase !== "history") {
      setOpen(true);
      setHistory(undefined);
      setReview(undefined);
      heading.current?.focus();
    }
    try {
      if (typeof action === "object") {
        remember({ ...record, pending: action });
        const receipt = await filing.submit(action.command);
        if (!active()) return;
        if (!receipt) return unavailable();
        phase = "review";
        remember({ draft: empty });
        setNotice(`Change ${receipt.revision} was saved.`);
        setBusy("review");
      }
      if (phase === "history" && review) {
        const beforeRevision = history?.beforeRevision ?? undefined;
        const value = await filing.send({ action: "history", eventId, ...(beforeRevision ? { beforeRevision } : {}) });
        if (!active()) return;
        const page = associationHistoryFor(review, beforeRevision).safeParse(value);
        if (page.success) {
          if (!page.data) return unavailable();
          setHistory({ start: history?.items.length ?? 0, items: [...(history?.items ?? []), ...page.data.items], beforeRevision: page.data.beforeRevision });
          return;
        }
        // Never join pages from different reviews. Check the head again before another choice.
        phase = "review";
        setHistory(undefined);
        setReview(undefined);
        setNotice("The history didn’t match. Check the latest filing before you choose again.");
        setBusy("review");
        heading.current?.focus();
      }
      const value = await filing.send({ action: "review", eventId });
      if (!active()) return;
      const snapshot = associationReviewFor(eventId, filing.minimumRevision(eventId)).parse(value);
      if (!snapshot) return unavailable();
      filing.observeRevision(eventId, snapshot.current?.revision ?? 0);
      setReview(snapshot);
    } catch (error) {
      if (!active()) return;
      const rejected = error instanceof BuildRequestError && (error.status === 400 || error.status === 409);
      if (rejected) {
        if (phase === "save") remember({ ...record, pending: undefined });
        setReview(undefined);
        setHistory(undefined);
        heading.current?.focus();
        setProblem(error.status === 409
          ? "The filing or features changed. Refresh and choose again."
          : "DearBuild couldn’t accept these details. Refresh and check your entries.");
      } else if (phase !== "save") {
        setProblem(phase === "history" ? "Couldn’t load the history. Try again." : "Couldn’t check the current filing. Refresh to try again.");
      }
    } finally {
      if (operation.current === token) {
        operation.current = null;
        setBusy(undefined);
      }
    }
  }

  return { open, close, review, history, busy, problem, notice, record, heading, trigger, historyTitle, historyButton,
    edit: (draft: Draft) => remember({ ...record, draft }),
    refresh: () => void run("review"),
    save: (intent: FilingIntent) => void run(intent),
    loadHistory: () => void run("history"),
    hideHistory: () => { setHistory(undefined); setProblem(""); historyButton.current?.focus(); },
  };
}
