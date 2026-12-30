"use client";

import { useAuth } from "@clerk/nextjs";
import { BookOpen } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { KnowledgeLookupCommand, KnowledgeLookupHit, KnowledgeLookupScope, KnowledgeLookupSubject } from "@/lib/crm/knowledge-lookup-policy";
import type { SavedEvidence } from "@/lib/studio/knowledge-evidence-policy";
import { SavedEvidenceViewer } from "@/app/(main)/studio/(tenant)/knowledge/evidence/saved-evidence-viewer";
import { useCrmRealm } from "../../_components/crm-realm";

class LookupError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(scope: KnowledgeLookupScope, command: KnowledgeLookupCommand, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/admin/conversations/knowledge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    signal,
    body: JSON.stringify({ scope, command }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new LookupError(data?.error ?? "Knowledge lookup is temporarily unavailable.", response.status);
  return data;
}

export function StaffKnowledgeLookup({ locationId, accountId }: { locationId: string; accountId: string }) {
  const app = useCrmRealm();
  const { isLoaded, userId, sessionId, actor } = useAuth();
  if (!isLoaded || actor || userId !== accountId || !sessionId || (app !== "estio" && app !== "substo")) return null;
  const scope = { locationId, accountId, sessionId, app };
  return <ScopedLookup key={JSON.stringify(scope)} scope={scope} />;
}

function ScopedLookup({ scope }: { scope: KnowledgeLookupScope }) {
  const [open, setOpen] = useState(false);
  const [subjects, setSubjects] = useState<KnowledgeLookupSubject[] | null>(null);
  const [subjectId, setSubjectId] = useState("");
  const [focus, setFocus] = useState("");
  const [hits, setHits] = useState<KnowledgeLookupHit[] | null>(null);
  const [evidence, setEvidence] = useState<SavedEvidence | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const evidenceRef = useRef<HTMLDivElement>(null);
  const citationOpener = useRef<HTMLButtonElement>(null);

  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
  }, []);

  const reset = useCallback((next: boolean) => {
    cancel();
    setOpen(next);
    setSubjects(null);
    setSubjectId("");
    setFocus("");
    setHits(null);
    setEvidence(null);
    setPending("");
    setError("");
  }, [cancel]);

  useLayoutEffect(() => cancel, [cancel]);
  useEffect(() => {
    const dismiss = () => reset(false);
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") dismiss();
    }
    window.addEventListener("pagehide", dismiss);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", dismiss);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [reset]);

  useEffect(() => {
    if (!evidence) return;
    contentRef.current?.scrollTo({ top: 0 });
    evidenceRef.current?.focus({ preventScroll: true });
  }, [evidence]);

  async function load<T>(command: KnowledgeLookupCommand, status: string, onData: (data: T) => void) {
    cancel();
    const controller = new AbortController();
    current.current = controller;
    setPending(status);
    setError("");
    try {
      const result = await request<T>(scope, command, controller.signal);
      if (current.current !== controller) return;
      // The reply may have been delayed after the database read. Recheck access
      // before rendering it. Scope changes and dismissal also invalidate this request.
      const confirmation = await request<{ ok: boolean }>(scope, { action: "confirm" }, controller.signal);
      if (!confirmation.ok) throw new LookupError("Knowledge lookup could not confirm access.", 403);
      if (current.current === controller) onData(result);
    } catch (failure) {
      if (current.current !== controller) return;
      if (failure instanceof LookupError) {
        if ([401, 403, 409].includes(failure.status)) {
          setSubjects(null);
          setSubjectId("");
          setFocus("");
          setHits(null);
          setEvidence(null);
        } else if (failure.status === 404 && command.action === "citation") {
          setHits(null);
        }
      }
      setError(failure instanceof LookupError ? failure.message : "Knowledge lookup is temporarily unavailable.");
    } finally {
      if (current.current === controller) {
        current.current = null;
        setPending("");
      }
    }
  }

  function changeOpen(next: boolean) {
    reset(next);
    if (next) void load<{ subjects: KnowledgeLookupSubject[] }>({ action: "subjects" }, "Loading subjects…", ({ subjects }) => {
      setSubjects(subjects);
      setSubjectId(subjects[0]?.id ?? "");
    });
  }

  function clearSearch() {
    if (!subjects) return;
    cancel();
    setHits(null);
    setPending("");
    setError("");
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5">
        <BookOpen className="size-3.5" aria-hidden="true" /> Knowledge lookup
      </Button>
    </DialogTrigger>
    <DialogContent ref={contentRef} className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto"
      onOpenAutoFocus={event => { event.preventDefault(); inputRef.current?.focus(); }}>
      <DialogHeader>
        <DialogTitle>Knowledge lookup</DialogTitle>
        <DialogDescription>Search current, approved Knowledge for staff reference. Open a result to check its source. Results stay out of reply drafts.</DialogDescription>
      </DialogHeader>
      {evidence ? <div ref={evidenceRef} tabIndex={-1} className="min-w-0 space-y-4 focus:outline-none">
        <Button type="button" variant="outline" size="sm" onClick={() => {
          setEvidence(null);
          requestAnimationFrame(() => citationOpener.current?.focus());
        }}>Back to results</Button>
        <SavedEvidenceViewer evidence={evidence} embedded />
      </div> : null}
      <div hidden={Boolean(evidence)} className="min-w-0 space-y-3">
        <form className="grid min-w-0 gap-3" onSubmit={event => {
          event.preventDefault();
          if (!subjectId || !focus.trim()) return;
          setHits(null);
          void load<{ items: KnowledgeLookupHit[] }>({ action: "search", subjectId, focus: focus.trim() },
            "Searching current Knowledge…", ({ items }) => setHits(items));
        }}>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Subject
            <select className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
              disabled={!subjects?.length} value={subjectId} onChange={event => {
                setSubjectId(event.target.value);
                clearSearch();
              }}>
              {!subjects?.length && <option value="">{pending ? "Loading subjects…" : "No subjects available"}</option>}
              {subjects?.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Search phrase
            <Input ref={inputRef} value={focus} maxLength={120} onChange={event => {
              setFocus(event.target.value);
              clearSearch();
            }} />
          </label>
          <Button type="submit" className="justify-self-start" disabled={!subjectId || !focus.trim() || Boolean(pending)}>Search</Button>
        </form>
        {subjects?.length === 0 && <p role="status" className="text-sm text-muted-foreground">No Knowledge subjects are available for staff lookup.</p>}
        {hits?.length === 0 && <p role="status" className="text-sm text-muted-foreground">No current, verified evidence matches this phrase in the selected subject.</p>}
        {Boolean(hits?.length) && <ul aria-label="Knowledge results" className="min-w-0 space-y-2">
          {hits?.map(hit => <li key={hit.statementId} className="space-y-2 rounded-md border p-3">
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{hit.text}</p>
            <Button type="button" variant="outline" size="sm" disabled={Boolean(pending)} onClick={event => {
              citationOpener.current = event.currentTarget;
              void load<SavedEvidence>({ action: "citation", subjectId, statementId: hit.statementId,
                revision: hit.revision, evidenceId: hit.evidenceId }, "Opening saved evidence…", setEvidence);
            }}>View evidence · revision {hit.revision}</Button>
          </li>)}
        </ul>}
      </div>
      {pending && <p role="status" className="text-sm text-muted-foreground">{pending}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>;
}
