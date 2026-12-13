"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SourceImpactCounts } from "../../../../../_components/source-impact-counts";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  sourceActionLabels, type KnowledgeSourceAction, type KnowledgeSourceImpact, type KnowledgeSourceTarget,
} from "@/lib/studio/knowledge-source-lifecycle-policy";
import { applySourceLifecycleAction, previewSourceLifecycleAction } from "./actions";

const description: Record<KnowledgeSourceAction, string> = {
  off: "Stop new learning and cancel pending checks. Existing material and saved citations stay.",
  on: "Resume checks using the current source settings and permissions.",
  detach: "Stop learning from this source in this subject. Other subjects and saved citations stay.",
  reattach: "Reconnect this source to the subject. Turn it on separately when ready.",
  bin: "Stop processing and move the source to the Studio Bin for 30 days.",
  forever: "Remove the saved source material. Existing answers and saved citations stay available to authorized readers.",
};

const pasteDescription: Partial<Record<KnowledgeSourceAction, string>> = {
  detach: "Pause learning from this paste and remove access to its original. Saved citations stay.",
  reattach: "Make the original available again and resume unfinished learning.",
  bin: "Pause learning and move this original to the Studio Bin for 30 days. Saved citations stay.",
  forever: "Permanently remove this original and discard its pending proposals. Authorized readers can still open saved answers and citations.",
};

export function SourceLifecycleButton({ locationId, subjectId, sourceId, action, focusAfter, target = "watch", name }: {
  locationId: string; subjectId: string; sourceId: string; action: KnowledgeSourceAction; focusAfter?: string;
  target?: KnowledgeSourceTarget; name?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [impact, setImpact] = useState<KnowledgeSourceImpact | null>(null);
  const [choices, setChoices] = useState({ keepLibrary: true, keepKnowledge: true });
  const [requestId, setRequestId] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [loading, startPreview] = useTransition();
  const previewVersion = useRef(0);
  const completed = useRef(false);
  const label = sourceActionLabels[action];

  function load() {
    setImpact(null);
    setError("");
    const version = ++previewVersion.current;
    startPreview(async () => {
      const result = await previewSourceLifecycleAction(locationId, subjectId, sourceId, target);
      if (previewVersion.current !== version) return;
      setError(result.error ?? "");
      if (result.impact) setImpact(result.impact);
    });
  }

  function confirm() {
    if (!impact) return;
    setError("");
    start(async () => {
      const result = await applySourceLifecycleAction(locationId, subjectId, sourceId, action, impact.stamp, requestId, choices, target);
      if (result.error) {
        setError(result.error);
        setImpact(result.impact ?? null);
        return;
      }
      completed.current = true;
      setOpen(false);
      router.refresh();
    });
  }

  return <AlertDialog open={open} onOpenChange={next => {
    if (!next && pending) return;
    if (!next) previewVersion.current++;
    if (next) {
      completed.current = false;
      setRequestId(crypto.randomUUID());
      setChoices({ keepLibrary: true, keepKnowledge: true });
      load();
    }
    setOpen(next);
  }}>
    <AlertDialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" aria-label={name ? `${label}: ${name}` : undefined}>{label}</Button>
    </AlertDialogTrigger>
    <AlertDialogContent onCloseAutoFocus={event => {
      if (!completed.current || !focusAfter) return;
      const target = document.getElementById(focusAfter);
      if (target) { event.preventDefault(); target.focus(); }
    }} className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <AlertDialogHeader>
        <AlertDialogTitle>{name ? `${label}: ${name}?` : `${label}?`}</AlertDialogTitle>
        <AlertDialogDescription>{target === "paste" ? pasteDescription[action] : description[action]}</AlertDialogDescription>
      </AlertDialogHeader>
      {loading && !impact && <p role="status" className="text-sm">Checking source impact…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {impact && <SourceImpactCounts impact={impact} target={target} />}
      {action === "forever" && impact && (target !== "paste" || impact.soleSupport > 0) && <fieldset className="space-y-2 text-sm" disabled={pending}>
        <legend className="mb-1 font-medium">Keep existing material</legend>
        {target !== "paste" && impact.libraryItems > 0 && <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 accent-primary" checked={choices.keepLibrary}
            onChange={event => setChoices(previous => ({ ...previous, keepLibrary: event.target.checked }))} />
          Imported Library items. Shared and linked items always stay.
        </label>}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 accent-primary" checked={choices.keepKnowledge}
            onChange={event => setChoices(previous => ({ ...previous, keepKnowledge: event.target.checked }))} />
          Current Statements supported only by the selected material.
        </label>
      </fieldset>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
        {!impact && error ? <Button type="button" onClick={load} disabled={loading || pending}>Refresh preview</Button>
          : <Button type="button" variant={action === "forever" ? "destructive" : "default"} onClick={confirm} disabled={!impact || pending}>
            {pending && impact ? "Saving…" : label}
          </Button>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
