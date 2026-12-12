"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { describeV2Outcome, type V2Change, type V2Feedback } from "@/lib/studio/knowledge-v2-review-policy";
import { useBackoffRefresh } from "../../../../_components/auto-refresh";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitChangeCommand } from "../actions";
import { V2ChangeView, type Busy } from "./v2-change-view";

const SETTLE_MS = 90_000;

/**
 * One Knowledge change, in place on the subject page. A change that waits has Keep and Skip. An automatic change has a
 * confirmed Undo, and after it the restored text and quotes. Every answer of the commands has its own sentence.
 */
export function V2ChangeReview({ change, locationId, subjectId, subjectName, path, canDecide, afterDecision }: {
  change: V2Change; locationId: string; subjectId: string; subjectName: string; path?: string[]; canDecide: boolean; afterDecision?: string;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [view, setView] = useState<"changes" | "result">("changes");
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [feedback, setFeedback] = useState<V2Feedback | null>(null);
  const [error, setError] = useState("");
  // A change just saved is still settling (overviews, bullets). Read the page again for a short while, then stop.
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    const age = change.decidedAt && change.state === "applied" ? Date.now() - new Date(change.decidedAt).getTime() : Infinity;
    if (!(age >= 0 && age < SETTLE_MS)) return;
    setSettling(true);
    const timer = window.setTimeout(() => setSettling(false), SETTLE_MS - age);
    return () => window.clearTimeout(timer);
  }, [change.decidedAt, change.state]);
  useBackoffRefresh(settling, 5000);

  async function decide(action: "keep" | "skip" | "undo") {
    if (busy) return;
    const key = `${action}:${change.id}`;
    setBusy(action);
    setError("");
    setConfirmUndo(false);
    try {
      const response = await submitChangeCommand(locationId, { action, subjectId, changeId: change.id, requestId: ids.idFor(key) });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      ids.complete(key);
      const result = describeV2Outcome(action, response.data);
      setFeedback(result);
      if (result.tone === "done" && action !== "undo" && afterDecision) router.replace(afterDecision, { scroll: false });
      else if (result.refresh) router.refresh();
    } catch {
      setError("The result could not be confirmed. Try again to check the same request.");
    } finally {
      setBusy(null);
    }
  }

  return <V2ChangeView change={change} subjectName={subjectName} path={path} canDecide={canDecide} view={view} onView={setView} busy={busy}
    feedback={feedback} error={error} confirmUndo={confirmUndo} onConfirmUndo={setConfirmUndo} onDecide={action => void decide(action)} />;
}
