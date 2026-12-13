"use client";

import { useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { erasureNames } from "@/lib/studio/knowledge-erasure-control-policy";
import { evidenceUuid } from "@/lib/studio/knowledge-evidence-policy";
import type { KnowledgeErasureOriginal } from "@/lib/studio/knowledge-erasure-db";
import { previewStudioErasure, readStudioErasureStatus, submitStudioErasure } from "./knowledge-erasure-actions";
import { signalKnowledgeErasure, useKnowledgeErasureOwner } from "./knowledge-erasure-browser";

type Preview = Extract<Awaited<ReturnType<typeof previewStudioErasure>>, { outcome: "preview" }>["impact"];
const counts: Record<string, string> = {
  watch: "Watched sources", paste: "Pasted originals", paste_version: "Paste versions",
  binding: "Subject source links", library: "Library items", statement: "Statements with affected history",
  current_statements: "Current Statements affected", lost_support: "Current Statements without surviving verified support",
  revision: "Statement revisions", citation: "Saved citations", excerpt: "Excerpts",
  turn: "Saved answers", topic: "Topics with affected derived material", job: "Jobs",
  object: "Object addresses", device: "Known devices", upload: "Uploads", transcription: "Transcriptions",
  change: "Changes", change_request: "Change requests", receipt: "Review receipts", cascade: "Retention plans",
  comparison: "Comparisons", outline: "Outlines",
};


type Submission = { id: string; stamp: string };
const disabled = "Privacy erasure is unavailable until an operator configures and verifies recovery.";

export function KnowledgeErasureControl({ locationId, kind, originalId, name, compact }: KnowledgeErasureOriginal & {
  locationId: string; name?: string; compact?: boolean;
}) {
  const owner = useKnowledgeErasureOwner();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState("");
  const [phase, setPhase] = useState<"idle" | "loading" | "submitting" | "retry">("idle");
  const generation = useRef(0);
  const submission = useRef<Submission | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  if (!owner) return null;
  const original = { kind, originalId };
  const displayName = name ?? erasureNames[kind];
  const retryKey = `studio:erasure-retry:${owner.account}:${kind}:${originalId}`;

  function remember(value: Submission | null) {
    submission.current = value;
    try {
      if (value) sessionStorage.setItem(retryKey, JSON.stringify(value));
      else sessionStorage.removeItem(retryKey);
    } catch { /* The same dialog can still retry without storage. */ }
  }

  function resumeConfirmedRequest() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(retryKey) ?? "null");
      if (evidenceUuid.test(saved?.id) && /^[a-f0-9]{64}$/.test(saved?.stamp)) {
        submission.current = { id: saved.id, stamp: saved.stamp };
        setProblem("Studio could not verify your earlier confirmation. Retry the same request to check or finish it.");
        setPhase("retry");
        return true;
      }
    } catch { /* Load a fresh preview if the saved retry is inaccessible. */ }
    return false;
  }

  async function load(message = "") {
    const attempt = ++generation.current;
    setPreview(undefined);
    setProblem(message);
    setPhase("loading");
    const result = await previewStudioErasure(locationId, original).catch(() => null);
    if (attempt !== generation.current) return;
    if (result?.outcome === "preview") setPreview(result.impact);
    else setProblem(result?.outcome === "disabled" ? disabled : "Studio could not load an erasure preview for this original.");
    setPhase("idle");
    if (message) cancel.current?.focus();
  }

  async function submit() {
    if (phase === "submitting" || !owner) return;
    const confirmed = phase === "retry" ? submission.current : preview && { id: crypto.randomUUID(), stamp: preview.stamp };
    if (!confirmed) return;
    setPhase("submitting");
    setProblem("");
    remember(confirmed);
    const result = await submitStudioErasure(locationId, confirmed.id, { ...original, version: 1, stamp: confirmed.stamp }).catch(() => null);
    const accepted = result?.outcome === "accepted" ? result
      : !result || result.outcome === "unverified" ? await readStudioErasureStatus(locationId, confirmed.id).catch(() => null) : null;
    if (accepted) {
      remember(null);
      signalKnowledgeErasure(owner.app, locationId);
      window.location.replace(`/studio/bin?erasure=${accepted.requestId}#privacy-erasures`);
      return;
    }
    if (result?.outcome === "stale" || result?.outcome === "busy") {
      remember(null);
      void load(result.outcome === "stale" ? "The impact changed. Review the new preview and confirm again."
        : "Another Studio change was in progress. Review the updated preview and confirm again.");
      return;
    }
    if (result?.outcome === "unavailable" || result?.outcome === "disabled") {
      remember(null);
      setPreview(undefined);
      setPhase("idle");
      setProblem(result.outcome === "disabled" ? disabled : "This original or its erasure action is no longer available.");
      return;
    }
    setPhase("retry");
    setProblem("Studio could not verify the request. Retry the same request to check or finish it.");
  }

  return <AlertDialog open={open} onOpenChange={next => {
    if (phase === "submitting") return;
    if (next && phase !== "retry" && !resumeConfirmedRequest()) void load();
    if (!next) generation.current++;
    setOpen(next);
  }}>
    <AlertDialogTrigger asChild>
      <Button type="button" size={compact ? "icon" : "sm"} variant="ghost"
        className={compact ? "size-11 text-muted-foreground hover:text-destructive sm:size-9" : "min-h-10 text-destructive"}
        title="Privacy erasure" aria-label={`Privacy erasure for ${displayName}`}>
        {compact ? <ShieldAlert aria-hidden className="size-4" /> : "Privacy erasure"}
      </Button>
    </AlertDialogTrigger>
    <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
      <AlertDialogHeader>
        <AlertDialogTitle>Privacy erasure</AlertDialogTitle>
        <AlertDialogDescription>
          This permanently removes private content from this original and affected Studio history, including retained quotes.
          You cannot undo this action. Copies on devices, in browsers, and in backups can remain pending.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div className="space-y-3 break-words text-sm">
        <p><strong>{displayName}</strong>{!name && <> · <span className="font-mono text-xs">{originalId}</span></>}</p>
        {phase === "loading" && <p role="status">Checking the current impact…</p>}
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
        {preview && <>
          <p>{owner.app === "substo" ? "Brand" : "Location"} · {preview.locationName}</p>
          <div>
            <h3 className="font-medium">Affected subjects</h3>
            {preview.subjects.length ? <ul className="list-disc pl-5">
              {preview.subjects.map(subject => <li key={subject.id}>{subject.name ?? subject.id}</li>)}
            </ul> : <p>No subjects in the current preview.</p>}
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3">
            {Object.entries({ library: 0, citation: 0, turn: 0, ...preview.counts }).sort(([a], [b]) => (counts[a] ?? a).localeCompare(counts[b] ?? b))
              .map(([key, count]) => <div key={key} className="contents">
                <dt>{counts[key] ?? key.replaceAll("_", " ")}</dt><dd>{count}</dd>
              </div>)}
          </dl>
        </>}
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel ref={cancel} disabled={phase === "submitting"}>{phase === "retry" ? "Close" : "Cancel"}</AlertDialogCancel>
        {(preview || phase === "retry" || phase === "submitting") && <Button type="button" variant="destructive" disabled={phase === "submitting"} onClick={() => void submit()}>
          {phase === "submitting" ? "Requesting…" : phase === "retry" ? "Retry request" : "Permanently erase private content"}
        </Button>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
