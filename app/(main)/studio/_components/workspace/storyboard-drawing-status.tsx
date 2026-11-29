"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { StoryboardRun } from "@/lib/studio/storyboard";

export function storyboardTime(seconds: number) {
  const rounded = Math.max(0, Math.round(seconds));
  return rounded < 60 ? `${rounded}s` : `${Math.floor(rounded / 60)}m ${String(rounded % 60).padStart(2, "0")}s`;
}

export function StoryboardDrawingStatus({ run, sending, error }: { run: StoryboardRun | null; sending: boolean; error?: string | null }) {
  const active = run?.status === "queued" || run?.status === "running";
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);

  if (sending && !active) return <p role="status" className="flex items-center gap-2 rounded-lg border p-3 text-sm">
    <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />Sending the drawing request to your Mac…
  </p>;
  if (!run) return null;

  const size = run.selected.length;
  const ready = run.completed.length;
  const failed = run.selected.filter(beat => active ? run.shots[beat]?.phase === "failed" : !run.completed.includes(beat)).length;
  const current = active && run.status === "running" ? run.selected.find(beat => run.shots[beat]?.phase === "drawing") : undefined;
  const started = Date.parse(run.status === "queued" ? run.createdAt : run.startedAt || run.createdAt);
  const elapsed = now !== null && Number.isFinite(started) ? Math.max(0, (now - started) / 1000) : null;
  const finalElapsed = run.finishedAt && Number.isFinite(started) ? (Date.parse(run.finishedAt) - started) / 1000 : null;
  const currentStarted = current ? Date.parse(run.shots[current].at) : NaN;
  const currentElapsed = now !== null && Number.isFinite(currentStarted) ? Math.max(0, (now - currentStarted) / 1000) : null;
  const durations = run.completed.map(n => run.shots[n]?.elapsedMs).filter(n => typeof n === "number" && n > 0);
  const average = durations.length ? durations.reduce((total, ms) => total + ms / 1000, 0) / durations.length : 60;
  const remaining = Math.max(0, size - ready - failed);
  const estimate = remaining * average - (currentElapsed ?? (run.status === "running" && !durations.length ? elapsed ?? 0 : 0));
  const heartbeatAge = now !== null && run.macSeenAt ? now - Date.parse(run.macSeenAt) : null;
  const macAway = heartbeatAge !== null && heartbeatAge >= 90_000;
  const leaseExpired = now !== null && run.leaseExpiresAt && now >= Date.parse(run.leaseExpiresAt);
  const title = run.status === "queued" ? run.macPaused ? "Mac processing is paused" : macAway ? "Waiting for your Mac to reconnect" : "Waiting for your Mac to start"
    : run.status === "running" ? leaseExpired ? "Waiting for your Mac to report back"
      : current ? `Drawing shot ${current}` : "Drawing previews"
    : run.status === "succeeded" ? failed ? "Drawing finished with missing previews" : "Drawing complete"
      : run.status === "cancelled" ? "Drawing cancelled" : "Drawing stopped";
  return <section aria-label="Storyboard drawing progress" className="space-y-2 rounded-xl border bg-card p-3 text-sm sm:p-4">
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <p className="flex items-center gap-2 font-medium">
        {active ? <Loader2 aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> : null}{title}
      </p>
      {size ? <p className="tabular-nums text-muted-foreground">{ready} of {size} previews ready{failed ? ` · ${failed} missing` : ""}</p> : null}
    </div>
    {size && active ? <progress aria-label="Previews reported ready" value={ready} max={size} className="block h-2 w-full accent-primary" /> : null}
    <p className="text-muted-foreground">
      {run.macName || "Your paired Mac"}{active && heartbeatAge !== null ? macAway ? " (last heartbeat over 90s ago)" : " (online)" : ""}
      {" · Codex image generation (ChatGPT subscription)"}
    </p>
    {active ? <p className="text-muted-foreground">
      {elapsed !== null ? `${storyboardTime(elapsed)} ${run.status === "queued" ? "waiting" : "elapsed"} · ` : ""}
      {currentElapsed !== null ? `this shot ${storyboardTime(currentElapsed)} · ` : ""}
      {remaining ? estimate > 0 ? `about ${Math.max(1, Math.ceil(estimate / 60))} min ${run.status === "queued" ? "once started" : "remaining"} at ~${storyboardTime(average)} per preview` : "taking longer than estimated" : "finishing up"}
    </p> : finalElapsed !== null && Number.isFinite(finalElapsed) ? <p className="text-muted-foreground">Took {storyboardTime(finalElapsed)}</p> : null}
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
  </section>;
}
