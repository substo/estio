"use client";

import { ASK_AI } from "@/lib/branding/ask-ai";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bot, Bookmark, Check, EyeOff, Sparkles, StickyNote, Undo2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { presentKnowledgeStatement } from "@/lib/studio/knowledge-screens-presenter";
import { Button } from "@/components/ui/button";
import { evidenceTime, type EvidenceUnit, type OutlineAnnotation, type OutlineTakeaway, type OutlineTopic, type OutlineCitation, type TriageMap, type TriageState } from "@/lib/studio/knowledge-outline";
import { matchesTriageFilter, TRIAGE_FILTER_LABELS, TRIAGE_FILTERS, triageCounts, type AgentTriageMap, type TriageFilter } from "@/lib/studio/knowledge-triage-policy";
import { useSourceTabActive } from "../../../_components/source-tabs";
import { useStudioCommand } from "../../../_components/use-studio-command";
import { DISCUSS_KNOWLEDGE_EVENT, DRAFT_FROM_FINDINGS_EVENT, OPEN_SOURCE_EVIDENCE_EVENT, useOptionalSourceWorkspace } from "../../../_components/source-workspace";

import { resolveSourceChatEvidence, type SourceChatEvidence } from "@/lib/studio/source-assistant-policy";

const endpoint = "/studio/knowledge/extractions/api";
const citationLabel = (type: EvidenceUnit["evidenceType"]) =>
  type === "ocr" ? "On-screen text" : type === "text" ? "Saved text" : "Speech";

function Comment({ outlineId, nodeKey, value, editable, label, compact = false, adjacent = false, children }: {
  outlineId: string; nodeKey: string; value?: OutlineAnnotation; editable?: boolean; label: string; compact?: boolean; adjacent?: boolean; children?: ReactNode;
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
      {children ? <div className={adjacent ? "min-w-0" : "min-w-0 flex-1"}>{children}</div> : null}
      <Button ref={trigger} type="button" variant="ghost" size="icon" className={`${adjacent ? "" : "ml-auto "}shrink-0 ${adjacent ? "h-11 w-11 gap-1.5 sm:!h-9 sm:!w-auto sm:!px-2.5" : compact ? "h-8 w-8" : "h-11 w-11"}`}
        aria-label={`${saved?.note ? "Edit comment" : "Comment"} on ${label}`}
        aria-expanded={mode !== null} aria-controls={mode ? editorId : undefined}
        title={saved?.note ? "Edit comment" : "Comment"} onClick={() => mode ? close() : start()} disabled={command.pending || command.retry}>
        <StickyNote aria-hidden="true" className={`h-4 w-4 ${saved?.note ? "fill-primary/20 text-primary" : "text-muted-foreground"}`} />
        {adjacent ? <span className="hidden text-xs text-muted-foreground sm:inline">{saved?.note ? "Edit comment" : "Comment"}</span> : null}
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
  outlineId: string; annotations: Record<string, OutlineAnnotation>; triage: TriageMap; agent: AgentTriageMap;
  busy: boolean; compact: boolean; discuss: boolean; videoId?: string; change: (item: OutlineTakeaway, state: TriageState) => void;
  clearAgent: (item: OutlineTakeaway) => void;
};

const iconButton = "h-11 w-11 shrink-0 gap-1.5 sm:!h-9 sm:!w-auto sm:!px-2.5";

function Takeaway({ item, controls, restore = false }: { item: OutlineTakeaway; controls: ReviewControls; restore?: boolean }) {
  const { outlineId, annotations, triage, busy, compact, discuss, change } = controls;
  const kept = triage[item.key] === "kept";
  const agentDecision = !triage[item.key] ? controls.agent[item.key] : undefined;
  const agentKeep = agentDecision?.decision === "keep" && !agentDecision.confirmed;
  const agentSkip = agentDecision?.decision === "skip" && !agentDecision.confirmed;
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
    {agentDecision && !restore ? <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <Badge variant="outline" className="gap-1 font-medium"><Bot aria-hidden="true" className="h-3 w-3" />{agentDecision.decision === "keep" ? "Kept by agent" : "Skipped by agent"}</Badge>
      <span className="min-w-0 break-words">{agentDecision.reason}</span>
      <button type="button" className="min-h-8 text-primary underline disabled:opacity-50" disabled={busy} onClick={() => controls.clearAgent(item)}>Undo agent decision</button>
    </div> : null}
    <Comment outlineId={outlineId} compact={compact} adjacent nodeKey={item.key} value={annotations[item.key]} label={direct}>
      <div className="flex items-center gap-0.5 sm:gap-1.5" role="group" aria-label="Review this takeaway">
        {restore ? <Button type="button" variant="outline" size="icon" className={iconButton} disabled={busy} aria-label={`Restore: ${direct}`} title="Restore to review" onClick={() => change(item, "clear")}>
          <Undo2 aria-hidden="true" className="h-4 w-4" /></Button> : <>
          <Button type="button" variant="ghost" size="icon" aria-pressed={kept} disabled={busy} onClick={() => change(item, kept ? "clear" : "kept")}
            aria-label={`${kept ? "Kept, undo keep" : "Keep"}: ${direct}`} title={kept ? "Kept · click to undo" : agentKeep ? "Agent suggests keeping · click to keep" : "Keep"}
            className={`${iconButton} ${kept ? "bg-primary/15 text-primary" : agentKeep ? "text-primary ring-1 ring-primary/40" : "text-muted-foreground"}`}>
            {kept ? <Check aria-hidden="true" className="h-4 w-4" /> : <Bookmark aria-hidden="true" className="h-4 w-4" />}<span className="hidden text-xs sm:inline">{kept ? "Kept" : "Keep"}</span></Button>
          <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={() => change(item, "hidden")}
            aria-label={`Skip: ${direct}`} title={agentSkip ? "Agent suggests skipping · click to skip" : "Skip"}
            className={`${iconButton} ${agentSkip ? "text-primary ring-1 ring-primary/40" : "text-muted-foreground"}`}><EyeOff aria-hidden="true" className="h-4 w-4" /><span className="hidden text-xs sm:inline">Skip</span></Button>
        </>}
        {discuss ? <Button type="button" variant="ghost" size="icon" className={`${iconButton} text-muted-foreground`} aria-label={`Discuss: ${direct}`} title={`Discuss in ${ASK_AI}`} onClick={event => {
          window.dispatchEvent(new CustomEvent(DISCUSS_KNOWLEDGE_EVENT, { detail: {
            statement: direct, quote: item.citations[0]?.quote ?? "", origin: event.currentTarget,
          } }));
        }}><Sparkles aria-hidden="true" className="h-4 w-4" /><span className="hidden text-xs sm:inline">Discuss</span></Button> : null}
      </div>
    </Comment>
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

export function OutlineTopics({ outlineId, sourceId, topics, allTakeaways, featured, curated, annotations, initialTriage, initialAgent = {}, preferences, canApprove, compact = false, videoId }: {
  outlineId: string; sourceId: string; topics: OutlineTopic[]; allTakeaways: OutlineTakeaway[];
  featured: Array<{ title: string; items: OutlineTakeaway[] }>; curated: boolean;
  annotations: Record<string, OutlineAnnotation>; initialTriage: TriageMap; initialAgent?: AgentTriageMap; preferences?: ReactNode;
  canApprove: boolean; compact?: boolean; videoId?: string;
}) {
  const router = useRouter();
  const workspace = useOptionalSourceWorkspace();
  const approval = useStudioCommand(endpoint);
  const privateCommand = useStudioCommand(endpoint);
  const [triage, setTriage] = useState(initialTriage);
  useEffect(() => { setTriage(initialTriage); }, [initialTriage]);
  const [agent, setAgent] = useState(initialAgent);
  useEffect(() => { setAgent(initialAgent); }, [initialAgent]);
  const [filter, setFilter] = useState<"suggested" | "all" | "kept" | "hidden" | TriageFilter>(compact ? "all" : "suggested");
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

  const agentCounts = triageCounts(allTakeaways.map(item => item.key), triage, agent);
  const agentFilter = (TRIAGE_FILTERS as readonly string[]).includes(filter) && filter !== "keptByMe" ? filter as TriageFilter : null;
  const agentView = agentFilter ? allTakeaways.filter(item => matchesTriageFilter(agentFilter, item.key, triage, agent))
    .sort((a, b) => Number(agent[b.key]?.decision === "keep") - Number(agent[a.key]?.decision === "keep")) : [];

  async function confirmAgent(items: OutlineTakeaway[]) {
    const keys = items.map(item => item.key).slice(0, 200);
    const result = await privateCommand.run({ action: "confirmAgent", requestId: crypto.randomUUID(), outlineId, keys });
    if (!result?.ok) return;
    setTriage(current => {
      const next = { ...current };
      for (const key of keys) if (!next[key] && agent[key]) next[key] = agent[key].decision === "keep" ? "kept" : "hidden";
      return next;
    });
    setAgent(current => Object.fromEntries(Object.entries(current).map(([key, value]) => [key, keys.includes(key) ? { ...value, confirmed: true } : value])));
    setUndo(null);
    setMessage(`${keys.length} agent ${keys.length === 1 ? "decision" : "decisions"} confirmed as yours.`);
    router.refresh();
  }
  async function clearAgent(item: OutlineTakeaway) {
    const result = await privateCommand.run({ action: "clearAgent", requestId: crypto.randomUUID(), outlineId, keys: [item.key] });
    if (!result?.ok) return;
    setAgent(current => { const next = { ...current }; delete next[item.key]; return next; });
    setMessage("Agent decision removed.");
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

  const controls = { outlineId, annotations, triage, agent, busy, compact, discuss: Boolean(workspace), videoId, change, clearAgent: (item: OutlineTakeaway) => void clearAgent(item) };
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
      <Button type="button" variant={filter === "kept" ? "secondary" : "ghost"} aria-pressed={filter === "kept"} className="min-h-11" onClick={() => setFilter("kept")}>Kept by me ({kept.length})</Button>
      <Button type="button" variant={filter === "hidden" ? "secondary" : "ghost"} aria-pressed={filter === "hidden"} className="min-h-11" onClick={() => setFilter("hidden")}>Skipped ({hidden.length})</Button>
      {Object.keys(agent).length ? (["agentKept", "agentSkipped", "needsYou"] as const).map(key => <Button key={key} type="button" variant={filter === key ? "secondary" : "ghost"}
        aria-pressed={filter === key} className="min-h-11" onClick={() => setFilter(key)}>{TRIAGE_FILTER_LABELS[key]} ({agentCounts[key]})</Button>) : null}
    </div> : null}
    {preferences}
    {agentFilter ? <div className="flex flex-wrap items-center gap-2 text-sm">
      {agentFilter !== "needsYou" && agentView.length ? <Button type="button" className="min-h-11" disabled={busy} onClick={() => void confirmAgent(agentView)}>
        Confirm agent decisions ({agentView.length})</Button> : null}
      <p className="text-muted-foreground">{agentFilter === "needsYou" ? "Agent-kept takeaways come first. Nothing is approved into a subject until you approve it."
        : "Confirming makes these your own Keep or Skip. Agent decisions never approve anything."}</p>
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
    {agentFilter ? (agentView.length ? <section aria-label={TRIAGE_FILTER_LABELS[agentFilter]} className="divide-y border-y">
      {agentView.map(item => <Takeaway key={item.key} item={item} controls={controls} />)}</section>
      : <p className="text-sm text-muted-foreground">Nothing in {TRIAGE_FILTER_LABELS[agentFilter].toLowerCase()}.</p>) : view === "suggested" ? <section aria-label="Suggested takeaways" className={compact ? "space-y-3" : "space-y-5"}>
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
