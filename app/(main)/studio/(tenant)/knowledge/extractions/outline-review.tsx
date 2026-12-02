"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bookmark, Check, EyeOff, MessageSquare, Undo2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import { Button } from "@/components/ui/button";
import { evidenceTime, type EvidenceUnit, type OutlineAnnotation, type OutlineTakeaway, type OutlineTopic, type OutlineCitation, type TriageMap, type TriageState } from "@/lib/studio/knowledge-outline";
import { useSourceTabActive } from "../../../_components/source-tabs";
import { useStudioCommand } from "../../../_components/use-studio-command";
import { DISCUSS_KNOWLEDGE_EVENT, DRAFT_FROM_FINDINGS_EVENT, OPEN_SOURCE_EVIDENCE_EVENT, useOptionalSourceWorkspace } from "../../../_components/source-workspace";

import { resolveSourceChatEvidence, type SourceChatEvidence } from "@/lib/studio/source-assistant-policy";

const endpoint = "/studio/knowledge/extractions/api";
const citationLabel = (type: EvidenceUnit["evidenceType"]) =>
  type === "ocr" ? "On-screen text" : type === "text" ? "Saved text" : "Speech";

function Comment({ outlineId, nodeKey, value, editable, label, compact = false, children }: {
  outlineId: string; nodeKey: string; value?: OutlineAnnotation; editable?: boolean; label: string; compact?: boolean; children?: ReactNode;
}) {
  const router = useRouter();
  const editorId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [saved, setSaved] = useState(value);
  const [mode, setMode] = useState<"comment" | "heading" | null>(null);
  const [note, setNote] = useState(value?.note ?? "");
  const [title, setTitle] = useState(value?.title ?? "");
  const [summary, setSummary] = useState(value?.summary ?? "");
  const [message, setMessage] = useState("");
  const command = useStudioCommand(endpoint);

  function start() {
    setNote(saved?.note ?? ""); setTitle(saved?.title ?? ""); setSummary(saved?.summary ?? "");
    setMessage(""); setMode("comment");
  }
  function close() { setMode(null); trigger.current?.focus(); requestAnimationFrame(() => trigger.current?.focus()); }
  useEffect(() => { if (mode === "comment") field.current?.focus(); }, [mode]);
  useEffect(() => {
    if (value && value.version > (saved?.version ?? 0)) setSaved(value);
  }, [value, saved?.version]);

  async function save() {
    const result = await command.run({ action: "annotate", requestId: crypto.randomUUID(), outlineId, nodeKey,
      expectedVersion: saved?.version ?? 0, note, title, summary });
    if (result?.ok) {
      setSaved(result.data); setMessage(mode === "heading" ? "Heading saved." : note.trim() ? "Comment saved." : "Comment cleared.");
      close(); router.refresh();
    } else if (result?.status === 409) router.refresh();
  }

  return <div className="min-w-0 space-y-2">
    <div className="flex items-center gap-2">
      {children ? <div className="min-w-0 flex-1">{children}</div> : null}
      <Button ref={trigger} type="button" variant="ghost" size="icon" className={`ml-auto shrink-0 ${compact ? "h-8 w-8" : "h-11 w-11"}`}
        aria-label={`${saved?.note ? "Edit comment" : "Comment"} on ${label}`}
        aria-expanded={mode !== null} aria-controls={mode ? editorId : undefined}
        title={saved?.note ? "Edit comment" : "Comment"} onClick={() => mode ? close() : start()} disabled={command.pending || command.retry}>
        <MessageSquare aria-hidden="true" className={`h-4 w-4 ${saved?.note ? "fill-primary/20 text-primary" : "text-muted-foreground"}`} />
      </Button>
    </div>
    {saved?.note ? <p className="whitespace-pre-wrap break-words border-l-2 border-primary/40 pl-3 text-sm"><span className="sr-only">Comment: </span>{saved.note}</p> : null}
    {mode ? <div id={editorId} className="space-y-2 rounded-lg border bg-muted/30 p-3" onKeyDown={e => {
      if (e.key === "Escape" && !command.pending && !command.retry) { e.stopPropagation(); close(); }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !command.pending) { e.preventDefault(); void save(); }
    }}>
      {mode === "heading" ? <>
        <label className="block text-sm">Display title<input value={title} maxLength={120}
          onChange={e => setTitle(e.target.value)} disabled={command.pending || command.retry}
          className="mt-1 block w-full rounded-md border bg-background p-2" /></label>
        <label className="block text-sm">Summary<textarea value={summary} maxLength={1200} rows={2}
          onChange={e => setSummary(e.target.value)} disabled={command.pending || command.retry}
          className="mt-1 block w-full rounded-md border bg-background p-2" /></label>
      </> : <label className="block text-sm">Comment<textarea ref={field} value={note} maxLength={2000} rows={2}
        onChange={e => setNote(e.target.value)} disabled={command.pending || command.retry}
        className="mt-1 block w-full rounded-md border bg-background p-2" /></label>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void save()} disabled={command.pending} className="min-h-11">
          {command.pending ? "Saving…" : command.retry ? "Retry save" : "Save"}
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" onClick={close} disabled={command.pending || command.retry}>Cancel</Button>
        {editable && mode === "comment" ? <Button type="button" variant="ghost" className="min-h-11" disabled={command.pending || command.retry}
          onClick={() => setMode("heading")}>Edit heading</Button> : null}
      </div>
      {command.error ? <p role="alert" className="text-sm text-destructive">{command.error}</p> : null}
    </div> : null}
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
  </div>;
}

type ReviewControls = {
  outlineId: string; annotations: Record<string, OutlineAnnotation>; triage: TriageMap;
  busy: boolean; compact: boolean; discuss: boolean; videoId?: string; change: (item: OutlineTakeaway, state: TriageState) => void;
};

function Takeaway({ item, controls, restore = false }: { item: OutlineTakeaway; controls: ReviewControls; restore?: boolean }) {
  const { outlineId, annotations, triage, busy, compact, discuss, change } = controls;
  const kept = triage[item.key] === "kept";
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const hasEvidence = Boolean(item.citations.length || item.alternateStatements?.length);
  const direct = presentKnowledgeStatement(item.statement);
  const basis = item.unverified ? "Speaker claim" : item.curation?.basis === "example" || item.kind === "example" ? "Example"
    : item.curation?.basis === "advice" || item.kind === "method" ? "Advice" : item.kind?.replace("_", " ");
  const evidence = <div className="space-y-3 text-sm">{item.citations.map(citation => <Citation key={`${citation.index}:${citation.quote}`}
    outlineId={outlineId} citation={citation} videoId={controls.videoId} visible={evidenceOpen} />)}
      {item.alternateStatements?.length ? <div className="space-y-1 text-muted-foreground">
        <p>Related wording from the extraction</p>
        <ul className="list-disc pl-5">{item.alternateStatements.map(variant => <li key={variant}>{presentKnowledgeStatement(variant)}</li>)}</ul>
      </div> : null}
    </div>;
  return <article className={compact ? "min-w-0 space-y-1 py-2" : "min-w-0 space-y-2 py-3"}>
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <p className="min-w-0 break-words font-semibold leading-snug">{direct}</p>
      {basis ? <Badge variant="secondary" className="font-medium capitalize">{basis}{item.unverified ? " · unverified" : ""}</Badge> : null}
    </div>
    {hasEvidence ? <details className="space-y-2" onToggle={event => setEvidenceOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-2 text-sm text-muted-foreground">
        Evidence{item.citations[0]?.start != null ? ` · ${evidenceTime(item.citations[0].start, item.citations[0].end)}` : ""}
        {item.citations.length > 1 ? ` · ${item.citations.length} passages` : ""}
      </summary>
      {evidence}
    </details> : null}
    {item.applied ? <p className="text-sm"><Link className="text-primary underline" href={`/studio/knowledge/${item.applied.insightId}`}>Open in Knowledge</Link>{" · "}{item.applied.status}</p> : null}
    <details className="space-y-1">
      <summary className="cursor-pointer py-1 text-xs text-muted-foreground">{kept ? "Kept · Review actions" : "Review actions"}</summary>
      <Comment outlineId={outlineId} compact={compact} nodeKey={item.key} value={annotations[item.key]} label={direct} />
      <div className="flex flex-wrap gap-2">
      {restore ? <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => change(item, "clear")}>
        <Undo2 aria-hidden="true" className="mr-2 h-4 w-4" />Restore
      </Button> : <>
        <Button type="button" variant={kept ? "secondary" : "outline"} className="min-h-11" aria-pressed={kept} disabled={busy} onClick={() => change(item, kept ? "clear" : "kept")}>
          {kept ? <Check aria-hidden="true" className="mr-2 h-4 w-4" /> : <Bookmark aria-hidden="true" className="mr-2 h-4 w-4" />}{kept ? "Kept" : "Keep"}
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => change(item, "hidden")}>
          <EyeOff aria-hidden="true" className="mr-2 h-4 w-4" />Skip
        </Button>
      </>}
      {discuss ? <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={event => {
        window.dispatchEvent(new CustomEvent(DISCUSS_KNOWLEDGE_EVENT, { detail: {
          statement: direct, quote: item.citations[0]?.quote ?? "", origin: event.currentTarget,
        } }));
      }}>Discuss</Button> : null}
      </div>
    </details>
  </article>;
}

function Citation({ outlineId, citation, videoId, visible, autoPlay = false }: {
  outlineId?: string; citation: OutlineCitation; videoId?: string; visible: boolean; autoPlay?: boolean;
}) {
  const [playing, setPlaying] = useState(autoPlay);
  const active = useSourceTabActive();
  useEffect(() => { if (!visible || !active) setPlaying(false); }, [visible, active]);
  const start = citation.start === null ? null : Math.floor(citation.start);
  const end = citation.end === null ? null : Math.ceil(citation.end);
  const canPlay = videoId && start !== null;
  return <blockquote className="space-y-1 border-l-2 pl-3">
    <p className="whitespace-pre-wrap break-words">“{citation.quote}”</p>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="text-muted-foreground">
        {citation.role ? `${citation.role === "proof" ? "Proof" : "Explanation"} · ` : ""}{citationLabel(citation.type)}
        {citation.start !== null ? ` · ${evidenceTime(citation.start, citation.end)}` : ""}
      </span>
      {canPlay ? <button type="button" className="min-h-10 text-primary underline" onClick={() => setPlaying(current => !current)}>
        {playing ? "Close clip" : "Play clip"}
      </button> : null}
      {outlineId ? <Link className="inline-flex min-h-10 items-center text-primary underline" href={`/studio/knowledge/extractions/${outlineId}?passage=${citation.index}#unit-${citation.index}`}>
        Jump to passage
      </Link> : null}
    </div>
    {canPlay && visible && active && playing ? <iframe className="aspect-video w-full max-w-lg rounded-lg" title={`Evidence clip at ${evidenceTime(citation.start, citation.end)}`}
      src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&start=${start}${end !== null && end > start ? `&end=${end}` : ""}`}
      allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen /> : null}
  </blockquote>;
}

export function FocusedSourceEvidence({ sourceId, outlineId, videoId, takeaways = [] }: {
  sourceId: string; outlineId?: string; videoId?: string; takeaways?: Array<Pick<OutlineTakeaway, "citations">>;
}) {
  const [chosen, setChosen] = useState<{ evidence: SourceChatEvidence; seq: number } | null>(null);
  const target = useRef<HTMLElement>(null);

  useEffect(() => {
    const open = (event: Event) => {
      const evidence = (event as CustomEvent<SourceChatEvidence>).detail;
      if (evidence.sourceId === sourceId) setChosen(previous => ({ evidence, seq: (previous?.seq ?? 0) + 1 }));
    };
    window.addEventListener(OPEN_SOURCE_EVIDENCE_EVENT, open);
    return () => window.removeEventListener(OPEN_SOURCE_EVIDENCE_EVENT, open);
  }, [sourceId]);

  useEffect(() => {
    if (!chosen) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  if (!chosen) return null;
  const citations = takeaways.flatMap(item => item.citations);
  const citation = resolveSourceChatEvidence(chosen.evidence, citations);
  return <section ref={target} tabIndex={-1} aria-label="Cited evidence" className="scroll-mt-14 space-y-3 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Cited evidence</h3>
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => {
        setChosen(null);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
      }}>Close evidence</Button>
    </div>
    {chosen.evidence.stale && <p className="text-sm text-muted-foreground">Saved quote from an earlier version of this record.</p>}
    <Citation key={chosen.seq} outlineId={citations.includes(citation) ? outlineId : undefined} citation={citation} videoId={videoId} visible autoPlay />
  </section>;
}

function topicHasContent(topic: OutlineTopic, controls: ReviewControls): boolean {
  const annotation = controls.annotations[topic.key];
  return Boolean(annotation?.note || annotation?.summary || annotation?.title)
    || topic.takeaways.some(item => controls.triage[item.key] !== "hidden")
    || topic.branches.some(branch => topicHasContent(branch, controls));
}

function Topic({ topic, controls, section, depth = 0, parentPath = [] }: {
  topic: OutlineTopic; controls: ReviewControls; section?: string; depth?: number; parentPath?: string[];
}) {
  const value = controls.annotations[topic.key];
  const title = value?.title || topic.title;
  const path = [...parentPath, title];
  const items = topic.takeaways.filter(item => controls.triage[item.key] !== "hidden");
  const branches = topic.branches.filter(branch => topicHasContent(branch, controls));
  const showHeading = depth === 0 || items.length > 0 || Boolean(value?.title || value?.summary || value?.note);
  return <section id={section} tabIndex={section ? -1 : undefined} className={section ? "scroll-mt-3 space-y-2" : "space-y-1"}>
    {showHeading ? <Comment outlineId={controls.outlineId} nodeKey={topic.key} value={value} editable compact={controls.compact} label={title}>
      {depth === 0 ? <h3 className="break-words font-semibold">{title}</h3> : <h4 className="break-words text-sm font-medium">{path.join(" › ")}</h4>}
      {value?.summary ? <p className="whitespace-pre-wrap break-words text-sm">{value.summary}</p> : null}
    </Comment> : null}
    {items.length ? <div className="divide-y border-t">{items.map(item => <Takeaway key={item.key} item={item} controls={controls} />)}</div> : null}
    {branches.map(branch => <Topic key={branch.key} topic={branch} controls={controls} depth={depth + 1} parentPath={path} />)}
  </section>;
}

export function OutlineTopics({ outlineId, sourceId, topics, allTakeaways, featured, curated, annotations, initialTriage, canApprove, compact = false, videoId }: {
  outlineId: string; sourceId: string; topics: OutlineTopic[]; allTakeaways: OutlineTakeaway[];
  featured: Array<{ title: string; items: OutlineTakeaway[] }>; curated: boolean;
  annotations: Record<string, OutlineAnnotation>; initialTriage: TriageMap; canApprove: boolean; compact?: boolean; videoId?: string;
}) {
  const router = useRouter();
  const workspace = useOptionalSourceWorkspace();
  const approval = useStudioCommand(endpoint);
  const privateCommand = useStudioCommand(endpoint);
  const [triage, setTriage] = useState(initialTriage);
  useEffect(() => { setTriage(initialTriage); }, [initialTriage]);
  const [filter, setFilter] = useState<"suggested" | "all" | "kept" | "hidden">(compact ? "all" : "suggested");
  const [undo, setUndo] = useState<{ item: OutlineTakeaway; state: TriageState } | null>(null);
  const [message, setMessage] = useState("");
  const [retryTriage, setRetryTriage] = useState<{ item: OutlineTakeaway; state: TriageState } | null>(null);
  const [recentlyApplied, setRecentlyApplied] = useState<string[]>([]);
  const undoButton = useRef<HTMLButtonElement>(null);
  const overview = annotations.overview;
  const topicJumpId = useId();
  const kept = allTakeaways.filter(item => triage[item.key] === "kept");
  const hidden = allTakeaways.filter(item => triage[item.key] === "hidden");
  const approvable = kept.filter(item => !item.applied && !recentlyApplied.includes(item.key));
  const references = kept.flatMap(item => item.references);
  const busy = approval.pending || approval.retry || privateCommand.pending || privateCommand.retry;
  const view = filter === "suggested" && !featured.length ? "all" : filter;
  const groups = featured.map(g => ({ ...g, items: g.items.filter(item => triage[item.key] !== "hidden") })).filter(g => g.items.length);

  async function change(item: OutlineTakeaway, state: TriageState) {
    const prior = triage[item.key] ?? "clear";
    setRetryTriage({ item, state });
    const result = await privateCommand.run({ action: "triage", requestId: crypto.randomUUID(), outlineId, nodeKey: item.key, state });
    if (!result?.ok) return;
    setTriage(current => {
      const next = { ...current };
      if (state === "clear") delete next[item.key]; else next[item.key] = state;
      return next;
    });
    setRetryTriage(null); setUndo(state === "hidden" ? { item, state: prior } : null);
    setMessage(state === "hidden" ? "Takeaway skipped privately." : state === "kept" ? "Takeaway kept privately." : "Takeaway restored to review.");
    if (state === "hidden") requestAnimationFrame(() => undoButton.current?.focus());
  }

  async function approve() {
    const result = await approval.run({ action: "approve", requestId: crypto.randomUUID(), outlineId,
      selections: approvable.map(item => item.selection), confirmApproval: true });
    if (result?.ok) {
      const outcomes = result.data.findings as Array<{ decision: "approved" | "existing" }>;
      const approved = outcomes.filter(item => item.decision === "approved").length;
      setRecentlyApplied(previous => [...previous, ...approvable.map(item => item.key)]);
      setMessage(`${approved} added to Knowledge.${outcomes.length > approved ? " Existing decisions preserved." : ""}`);
      router.refresh();
    } else if (result?.status === 409) router.refresh();
  }

  const controls = { outlineId, annotations, triage, busy, compact, discuss: Boolean(workspace), videoId, change };
  const readingTopics = topics.filter(topic => topicHasContent(topic, controls));
  const reviewNotes = <Comment outlineId={outlineId} nodeKey="overview" value={overview} editable label="review overview">
      <h2 className="font-semibold">{overview?.title || "Review notes"}</h2>
      {overview?.summary ? <p className="whitespace-pre-wrap break-words text-sm">{overview.summary}</p> : null}
    </Comment>;
  return <div className={compact ? "space-y-2" : "space-y-4"}>
    {!compact ? reviewNotes : null}
    {allTakeaways.length ? <div className="flex flex-wrap gap-2" role="group" aria-label="Filter takeaways">
      {featured.length ? <Button type="button" variant={view === "suggested" ? "secondary" : "ghost"} aria-pressed={view === "suggested"} className="min-h-11" onClick={() => setFilter("suggested")}>Suggested</Button> : null}
      <Button type="button" variant={view === "all" ? "secondary" : "ghost"} aria-pressed={view === "all"} className="min-h-11" onClick={() => setFilter("all")}>All takeaways</Button>
      <Button type="button" variant={filter === "kept" ? "secondary" : "ghost"} aria-pressed={filter === "kept"} className="min-h-11" onClick={() => setFilter("kept")}>Kept ({kept.length})</Button>
      <Button type="button" variant={filter === "hidden" ? "secondary" : "ghost"} aria-pressed={filter === "hidden"} className="min-h-11" onClick={() => setFilter("hidden")}>Skipped ({hidden.length})</Button>
    </div> : null}
    <div className="flex flex-wrap items-center gap-2 text-sm empty:hidden" role="status">
      {message ? <p>{message}</p> : null}
      {undo ? <Button ref={undoButton} type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void change(undo.item, undo.state)}>Undo skip</Button> : null}
      {privateCommand.retry && retryTriage ? <Button variant="outline" type="button" onClick={() => void change(retryTriage.item, retryTriage.state)}>Retry triage</Button> : null}
      {privateCommand.error || approval.error ? <p role="alert" className="text-destructive">{privateCommand.error || approval.error}</p> : null}
    </div>
    {canApprove && kept.length ? <section aria-label="Actions for kept takeaways" className="space-y-2 rounded-lg border p-3">
      <p className="text-sm text-muted-foreground">Kept takeaways are private. Approval adds selected proposals to Knowledge.</p>
      <div className="flex flex-wrap gap-2">
        {workspace ? <Button type="button" className="min-h-11" disabled={busy || references.length > 50} onClick={event => {
          workspace.setFindingSelection({ outlineId, selections: references });
          window.dispatchEvent(new CustomEvent(DRAFT_FROM_FINDINGS_EVENT, { detail: event.currentTarget }));
        }}>Draft linked idea</Button> : <Link className="inline-flex min-h-11 items-center text-primary underline" href={`/studio/library/${sourceId}?knowledgeReview=${outlineId}#knowledge`}>Draft in source workspace</Link>}
        <Button type="button" variant="outline" className="min-h-11" disabled={approval.pending || privateCommand.pending || privateCommand.retry || (!approval.retry && (!approvable.length || approvable.length > 50))}
          onClick={() => void approve()}>{approval.pending ? "Approving…" : approval.retry ? "Retry approval" : "Approve selected"}</Button>
      </div>
      {references.length > 50 ? <p className="text-sm">Keep fewer citations to draft in one request.</p> : null}
    </section> : null}
    {view === "suggested" ? <section aria-label="Suggested takeaways" className={compact ? "space-y-3" : "space-y-5"}>
      {groups.length ? groups.map(group => <section key={group.title}>
        <h3 className="break-words pb-2 text-sm font-semibold">{group.title}</h3>
        <div className="divide-y border-t">{group.items.map(item => <Takeaway key={item.key} item={item} controls={controls} />)}</div>
      </section>) : <p className="text-sm text-muted-foreground">All suggested takeaways are skipped. Other findings are in All takeaways.</p>}
    </section> : view === "all" ? <section aria-label="All takeaways" className={compact ? "space-y-3" : "space-y-5"}>
      {!compact && !curated && allTakeaways.length ? <p className="text-sm text-muted-foreground">Earlier extraction. Takeaways are grouped by topic.</p> : null}
      {readingTopics.length > 1 ? <label className="flex flex-wrap items-center gap-2 text-sm">
        Jump to topic
        <select className="min-h-11 min-w-0 max-w-full rounded-md border bg-background px-3" value="" onChange={event => {
          const target = document.getElementById(event.target.value);
          target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: "start" });
        }}>
          <option value="">Choose a topic</option>
          {readingTopics.map((topic, index) => <option key={topic.key} value={`${topicJumpId}-${index}`}>{annotations[topic.key]?.title || topic.title}</option>)}
        </select>
      </label> : null}
      {readingTopics.length ? readingTopics.map((topic, index) => <Topic key={topic.key} topic={topic} controls={controls} section={`${topicJumpId}-${index}`} />)
        : <p className="text-sm text-muted-foreground">{allTakeaways.length ? "All takeaways are skipped." : "No takeaways were proposed in the processed passages."}</p>}
    </section> : (view === "kept" ? kept : hidden).length ? <section aria-label={view === "kept" ? "Kept takeaways" : "Skipped takeaways"} className="divide-y border-y">
      {(view === "kept" ? kept : hidden).map(item => <Takeaway key={item.key} item={item} controls={controls} restore={view === "hidden"} />)}
    </section> : <p className="text-sm text-muted-foreground">{view === "kept" ? "No kept takeaways yet." : "No skipped takeaways."}</p>}

    {compact ? <details>
      <summary className="cursor-pointer py-2 text-sm text-muted-foreground">{overview?.title || "Review notes"}</summary>
      {reviewNotes}
    </details> : null}
  </div>;
}

export function TranscriptPassage({ outlineId, unit, note, focused }: {
  outlineId: string; unit: EvidenceUnit; note?: OutlineAnnotation; focused: boolean;
}) {
  const label = `${citationLabel(unit.evidenceType)} · ${evidenceTime(unit.startSeconds, unit.endSeconds) ??
    (unit.startChar === null ? `Passage ${unit.unitIndex + 1}` : `Characters ${unit.startChar}–${unit.endChar}`)}`;
  return <article id={`unit-${unit.unitIndex}`} className={`scroll-mt-3 rounded-md p-3 ${focused ? "border border-primary bg-muted" : "border-b"}`}>
    <Comment outlineId={outlineId} nodeKey={`unit:${unit.unitIndex}`} value={note} label={label}>
      <p className="text-sm font-medium">{label}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{unit.text}</p>
    </Comment>
  </article>;
}

export function RefreshKnowledgeOutline() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 7000);
    return () => clearInterval(timer);
  }, [router]);
  return <button type="button" className="text-primary underline" onClick={() => router.refresh()}>Refresh</button>;
}

export function AddToKnowledgeSubject({ outlineId, subjects }: {
  outlineId: string; subjects: Array<{ id: string; name: string }>;
}) {
  const command = useStudioCommand(endpoint);
  const [open, setOpen] = useState(false);
  const [subjectId, setSubjectId] = useState("");
  const [applyNow, setApplyNow] = useState(false);
  const [queued, setQueued] = useState("");
  const formId = useId();
  if (!subjects.length) return null;
  return <>
    <Dialog open={open} onOpenChange={next => { if (!command.pending && !command.retry) setOpen(next); }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline" className="min-h-11">Add to subject…</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add findings to a subject</DialogTitle>
          <DialogDescription>Curator compares the cited findings with the subject’s takeaways using the Location’s AI order.</DialogDescription>
        </DialogHeader>
        <form id={formId} className="space-y-3" onSubmit={async event => {
          event.preventDefault();
          const result = await command.run({ action: "curate", requestId: crypto.randomUUID(), outlineId, subjectId, applyNow });
          if (result?.ok) {
            setQueued(subjects.find(subject => subject.id === subjectId)?.name ?? "");
            setApplyNow(false);
            setOpen(false);
          }
        }}>
          <label className="block text-sm font-medium">Subject
            <select className="mt-1 block min-h-11 w-full rounded-md border bg-background px-2"
              value={subjectId} onChange={event => setSubjectId(event.target.value)} disabled={command.pending || command.retry} required>
              <option value="">Choose a subject</option>
              {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={applyNow} onChange={event => setApplyNow(event.target.checked)}
              disabled={command.pending || command.retry} />
            Apply now (contradictions still need review)
          </label>
          {command.error ? <p role="alert" className="text-sm text-destructive">{command.error}</p> : null}
        </form>
        <DialogFooter>
          <Button type="submit" form={formId} disabled={!subjectId || command.pending} className="min-h-11">
            {command.pending ? "Queueing…" : command.retry ? "Retry" : "Queue curation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {queued ? <p role="status" className="break-words text-sm text-muted-foreground">Curation queued for {queued}.</p> : null}
  </>;
}
