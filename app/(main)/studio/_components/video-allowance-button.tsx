"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import type { VideoAllowance } from "@/lib/studio/video-destination-policy";
import { renewVideoAllowance } from "./video-destination-actions";

export function VideoAllowanceButton({ locationId, recordId, bindingId, path, allowance }: {
  locationId: string; recordId: string; bindingId: string; path: string; allowance: VideoAllowance;
}) {
  const router = useRouter();
  const request = useRef<{ id: string; version: string } | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit() {
    if (busy || saved || !allowance.version) return;
    if (request.current?.version !== allowance.version) {
      request.current = { id: crypto.randomUUID(), version: allowance.version };
    }
    setBusy(true);
    setError("");
    try {
      const result = await renewVideoAllowance(locationId, recordId, bindingId, request.current.version, request.current.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved(true);
      setOpen(false);
      router.refresh();
    } catch {
      setError("The result could not be confirmed. Retry to check the same request.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={next => { if (!busy) { setOpen(next); setError(""); } }}>
    {saved ? <p role="status">New allowance authorized. Comparison can resume on the paired Mac.</p> : null}
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={saved}>Renew allowance</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg"
      onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}>
      <DialogHeader className="min-w-0 pr-5 text-left">
        <DialogTitle>Renew video comparison allowance?</DialogTitle>
        <DialogDescription className="min-w-0 [overflow-wrap:anywhere]">
          Resume the transcript and slides for this video in {path}. Studio keeps completed sections and usage history.
          This run allows up to {allowance.maxTokens.toLocaleString("en-GB")} tokens and {Math.floor(allowance.maxMs / 1000).toLocaleString("en-GB")} seconds on the paired Mac.
          Transcript and slide comparisons for this video and destination share this allowance. Paid API allowance is zero.
        </DialogDescription>
      </DialogHeader>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <DialogFooter>
        <Button type="button" variant="outline" ref={cancel} disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="button" disabled={busy} onClick={() => void submit()}>{busy ? "Authorizing…" : "Authorize new allowance"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
