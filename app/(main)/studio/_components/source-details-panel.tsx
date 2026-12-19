"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { automationHref, automationHoldMessage, automationRetryLabel } from "@/lib/studio/automation-policy";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sourceDetailsCount, type SourceDetailsMode, type SourceDetailsState } from "@/lib/studio/source-details-policy";
import type { SourceMeta } from "@/lib/studio/youtube-source-meta";
import { CommentsSection, DetailsSection } from "./source-sections";

const endpoint = "/api/studio/library/source-details";

export function SourceDetailsPanel({ locationId, recordId, initial, canFetch, youtube, legacy, description, channelUrl, channel }: {
  locationId: string; recordId: string; initial: SourceDetailsState | null; canFetch: boolean; youtube: boolean;
  legacy: SourceMeta | null; description: string; channelUrl: string | null; channel: string | null;
}) {
  const [details, setDetails] = useState(initial);
  const [submitting, setSubmitting] = useState<SourceDetailsMode | null>(null);
  const [message, setMessage] = useState<{ mode: SourceDetailsMode; text: string } | null>(null);
  const [pollError, setPollError] = useState("");
  const requestId = useRef<Partial<Record<SourceDetailsMode, string>>>({});
  const running = details?.status === "queued" || details?.status === "running";
  const headers = { "X-Studio-Tenant": locationId };
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    let inFlight = false;
    const poll = async () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const response = await fetch(`${endpoint}?recordId=${recordId}`, {
          headers: { "X-Studio-Tenant": locationId }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("Failed to refresh");
        const data: SourceDetailsState = await response.json();
        if (!controller.signal.aborted) {
          setDetails(data);
          setPollError("");
        }
      } catch {
        if (!controller.signal.aborted) setPollError("Live progress is temporarily unavailable. Studio will check again.");
      } finally { inFlight = false; }
    };
    const timer = window.setInterval(() => void poll(), 2500);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      controller.abort();
    };
  }, [locationId, recordId, running]);

  async function request(mode: SourceDetailsMode) {
    setSubmitting(mode);
    setMessage(null);
    requestId.current[mode] ??= crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ recordId, requestId: requestId.current[mode], mode }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status < 500) delete requestId.current[mode];
        throw new Error(result?.error ?? "Studio could not confirm the fetch. Try again.");
      }
      if (!result) throw new Error("Studio could not confirm the fetch. Try again.");
      delete requestId.current[mode];
      setDetails(result);
      setPollError("");
    } catch (error) {
      setMessage({ mode, text: error instanceof Error ? error.message : "Could not reach Studio. Try again." });
    } finally { setSubmitting(null); }
  }

  const action = (mode: SourceDetailsMode) => {
    if (!canFetch) return null;
    const active = submitting === mode || (running && details?.mode === mode);
    const queued = details?.mode === mode && details.status === "queued" && !submitting;
    const label = mode === "comments" ? "comments" : "details";
    return <Button type="button" className="shrink-0" size="sm" variant="outline"
      onClick={() => void request(mode)} disabled={Boolean(submitting) || running}>
      {active && !queued ? <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 motion-safe:animate-spin" /> : null}
      {queued ? "Fetch queued" : active ? `Fetching ${label}` : `Fetch ${label}`}
    </Button>;
  };
  const status = (mode: SourceDetailsMode) => {
    if (submitting === mode) return <p role="status" className="text-sm text-muted-foreground">Sending fetch request…</p>;
    const current = details?.mode === mode ? details : null;
    const error = (message?.mode === mode ? message.text : "") || current?.error ||
      (current?.status === "failed" ? "The fetch failed. Try again."
        : current?.status === "cancelled" ? "The fetch was cancelled." : null);
    const counts = sourceDetailsCount(current?.fetchedComments ?? 0, current?.fetchedReplies ?? 0);
    const result = mode === "comments"
      ? `Saved ${counts} from this fetch.`
      : "Fetch finished.";
    const hold = current?.status === "queued" ? current.automationHold : null;
    const text = error || (current ? pollError ||
      (current.status === "queued" ? current.waitingForMac ?? (hold ? "" : "Waiting for your paired Mac.")
        : current.status === "running" ? `Loading on your Mac · ${counts} added`
        : current.status === "succeeded" ? [result, current.reason].filter(Boolean).join(" ") : "") : "");
    return text || hold ? <div role={error ? "alert" : "status"} className="text-sm text-muted-foreground">
      {text ? <p>{text}</p> : null}
      {hold ? <p>{automationHoldMessage(hold)}{"retryAt" in hold ? <> Earliest retry <time dateTime={new Date(hold.retryAt).toISOString()}>{automationRetryLabel(hold.retryAt)}</time>.</> : null}
        {" "}<Link className="fm-link" href={`${automationHref}?from=studio#youtube-pacing`}>Automation settings</Link>
      </p> : null}
    </div> : null;
  };
  return <>
    <DetailsSection meta={details?.meta ?? legacy} description={details?.meta?.description || description} channelUrl={details?.meta?.channelUrl ?? channelUrl}
      channel={channel} action={action("details")} status={status("details")} />
    <CommentsSection meta={legacy} mac={youtube} details={details} action={action("comments")} status={status("comments")} />
  </>;
}
