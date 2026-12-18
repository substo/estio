"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import type { RankingFeedbackCommand, RankingFeedbackResponse, RankingFeedbackState } from "@/lib/studio/trends/ranking/commands";
import { trendsApi } from "./trends-api";

export function TrendsFeedback({ locationId, contenderId, reviewVersion, reloadReview }: {
  locationId: string;
  contenderId: string;
  reviewVersion: number;
  reloadReview: () => Promise<void>;
}) {
  const path = `contenders/${contenderId}/feedback`;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<RankingFeedbackState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<RankingFeedbackCommand | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const reading = useRef(0);

  const read = useCallback(async () => {
    const id = ++reading.current;
    const result = await trendsApi<RankingFeedbackState>(locationId, path);
    if (id !== reading.current) return;
    if (result.ok) { setState(result.data); setError(""); }
    else { setState(null); setError(result.error); }
  }, [locationId, path]);

  useEffect(() => {
    if (open) void read();
  }, [open, read, reviewVersion]);

  async function send(body: RankingFeedbackCommand) {
    ++reading.current;
    setPending(true); setError(""); setNotice("");
    const result = await trendsApi<RankingFeedbackResponse>(locationId, path, { method: "POST", body });
    setPending(false);
    if (result.ok) {
      const feedback = result.data.feedback;
      setRetry(null);
      setState(current => current ? { ...current, [feedback.action === "usefulness" ? "usefulness" : "usedAsIdea"]: feedback } : current);
      setNotice(feedback.action === "used_as_idea" ? "Marked as used as an idea." : "Usefulness saved.");
    } else if (result.status === 409) {
      setRetry(null);
      setNotice("Feedback or review changed. The latest values are shown.");
      await Promise.all([read(), reloadReview()]);
    } else {
      setRetry(result.status === 0 || result.status >= 500 ? body : null);
      setError(result.error);
    }
    if (document.activeElement === document.body) group.current?.focus();
  }

  function record(value: "useful" | "not_useful" | "used_as_idea") {
    if (!state || pending || retry) return;
    const base = { expectedReviewVersion: reviewVersion, idempotencyKey: crypto.randomUUID() };
    const body: RankingFeedbackCommand = value === "used_as_idea"
      ? { ...base, action: value, expectedVersion: 0 }
      : { ...base, action: "usefulness", value, expectedVersion: state.usefulness?.version ?? 0 };
    void send(body);
  }

  const busy = pending || Boolean(retry);
  const stale = state !== null && state.reviewVersion !== reviewVersion;
  return <details className="fm-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Feedback</summary>
    {open ? <div ref={group} tabIndex={-1} className="grid gap-2">
      {error ? <p className="trends-error" role="alert">{error}</p> : null}
      {notice ? <p className="fm-meta" role="status">{notice}</p> : null}
      {!state && !error ? <p className="fm-meta">Loading feedback…</p> : null}
      {retry ? <div><FormButton variant="secondary" size="sm" loading={pending} onClick={() => void send(retry)}>Retry feedback</FormButton></div> : null}
      {!state && error ? <div><FormButton variant="secondary" size="sm" onClick={() => { setError(""); void read(); }}>Reload feedback</FormButton></div> : null}
      {state ? <>
        {stale ? <div><FormButton variant="secondary" size="sm" onClick={() => void reloadReview()}>Reload review</FormButton></div> : null}
        <div className="trends-actions">
          <FormButton variant="secondary" size="sm" disabled={busy || stale} aria-pressed={state.usefulness?.value === "useful"} onClick={() => record("useful")}>Useful</FormButton>
          <FormButton variant="secondary" size="sm" disabled={busy || stale} aria-pressed={state.usefulness?.value === "not_useful"} onClick={() => record("not_useful")}>Not useful</FormButton>
          <FormButton variant="secondary" size="sm" disabled={busy || stale || Boolean(state.usedAsIdea)} onClick={() => record("used_as_idea")}>
            {state.usedAsIdea ? "Used as an idea · saved" : "Used as an idea"}
          </FormButton>
        </div>
      </> : null}
    </div> : null}
  </details>;
}
