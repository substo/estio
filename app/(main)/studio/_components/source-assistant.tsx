"use client";
import { VideoKnowledgeDraft } from "./video-knowledge-guide";
import { AssistantCost, AssistantOptions } from "./assistant-options";
import { ASK_AI } from "@/lib/branding/ask-ai";
import { AnalysisRouteNote } from "../(tenant)/knowledge/subjects/[subjectId]/settings/source-controls";
import type { AnalysisRouteSummary } from "@/lib/studio/knowledge-analysis-route-policy";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Lightbulb, Loader2, Mic, MicOff, NotebookPen, Search, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useKnowledgeChatPanel } from "./knowledge-chat-panel";
import { saveSourceNoteAction } from "../(tenant)/library/note-actions";
import { draftIdeaFromReactions, relatedSearchPhrase, REACTION_LIMIT, type SourceChatEvidence } from "@/lib/studio/source-assistant-policy";
import type { SourceAssistRun } from "@/lib/studio/source-assist";
import { studioTextConsent, type StudioTextProvider } from "@/lib/studio/text-provider";
import { StudioTextProviderChoice } from "./text-provider-choice";
import { useStudioTenantHeaders } from "./studio-tenant-context";
import { DISCUSS_KNOWLEDGE_EVENT, DRAFT_FROM_FINDINGS_EVENT, OPEN_SOURCE_EVIDENCE_EVENT, useSourceWorkspace } from "./source-workspace";
import { OPEN_TAB_EVENT } from "./source-tabs";
import type { ProposalFocus } from "@/lib/studio/citation-navigation";
import { AgentChat, type AgentResume, type AgentSource } from "./agent-chat";
import type { AgentTurnView } from "@/lib/studio/agent";

type Intent = "discuss" | "rewrite_note" | "propose_idea";
type Mode = Intent | "template";
type AiState = { reviewId: string; run: SourceAssistRun | null; error: string | null; waited: boolean; intent: Intent };
type Entry = { id: number; role: "you" | "assistant" | "ai"; text: string; saved?: boolean; tone?: "error"; ai?: AiState; link?: { href: string; label: string } };
type Recognition = { start(): void; stop(): void; continuous: boolean; interimResults: boolean; lang: string; onresult: ((event: any) => void) | null; onerror: ((event: any) => void) | null; onend: (() => void) | null };
export const RELATED_SEARCH_EVENT = "studio:related-search";
const INTENTS: Array<{ value: Mode; label: string; hint: string }> = [
  { value: "discuss", label: "Discuss", hint: "Answer about this video" },
  { value: "rewrite_note", label: "Notes", hint: "Tidy my words into a note" },
  { value: "propose_idea", label: "Idea", hint: "Draft a linked idea" },
  { value: "template", label: "Script template", hint: "Extract reusable writing beats for review" },
];
const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(seconds >= 3600 ? 11 : 14, 19);

export function SourceAssistant({ locationId, sourceId, sourceTitle, version, canRelated, archived, hasEvidence, canTemplate, canCreate, agent, initialRuns, knowledgeActions, route }: { route?: AnalysisRouteSummary | null; initialRuns: SourceAssistRun[]; knowledgeActions?: React.ReactNode; agent?: { source: AgentSource; turns: AgentTurnView[]; focusProposal?: ProposalFocus | null; newDraftHref: string; resume: AgentResume | null; scope: string; sessionKey: string }; canTemplate: boolean; canCreate?: boolean; locationId: string; sourceId: string; sourceTitle: string; version: number; canRelated: boolean; archived: boolean; hasEvidence: boolean }) {
  const router = useRouter();
  const tenant = useStudioTenantHeaders()["X-Studio-Tenant"];
  const { open, show, reveal } = useKnowledgeChatPanel();
  const [log, setLog] = useState<Entry[]>(() => initialRuns.flatMap((run, index) => {
    const intent = run.intent as Intent;
    return [
      { id: index * 2 + 1, role: "you", text: run.message || "Draft an idea from the selected takeaways." },
      { id: index * 2 + 2, role: "ai", text: "", ai: { reviewId: run.id, run, error: null, waited: false, intent } },
    ];
  }));
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const { setNoteProposal, setIdeaProposal, findingSelection, setFindingSelection, provider, setProvider, creating, setCreating, changeCreating } = useSourceWorkspace();
  const showIn = (tab: string, line: string) => {
    reveal(() => {
      window.dispatchEvent(new CustomEvent(OPEN_TAB_EVENT, { detail: tab }));
      if (tab === "script") requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-idea-draft-title]")?.focus());
    });
    push({ role: "assistant", text: line });
  };
  const [listening, setListening] = useState(false);
  const [dictationNote, setDictationNote] = useState("");
  const [canDictate, setCanDictate] = useState(false);
  const fieldId = useId();
  const settings = useRef<HTMLDetailsElement>(null);
  const [mode, setMode] = useState<Mode>("discuss");
  const inCreation = creating && Boolean(agent);
  // Research and creation have different route histories. A paid draft must not change source requests.
  const [creationProvider, setCreationProvider] = useState<StudioTextProvider>("subscription");
  const [hasOpenedCreation, setHasOpenedCreation] = useState(inCreation);
  useEffect(() => { if (inCreation) setHasOpenedCreation(true); }, [inCreation]);
  useEffect(() => {
    function openComposer(mode: Intent, origin: unknown) {
      if (settings.current) settings.current.open = false;
      setCreating(false);
      setMode(mode);
      requestAnimationFrame(() => show(origin instanceof HTMLElement ? origin : undefined));
    }
    const openDraft = (event: Event) => openComposer("propose_idea", (event as CustomEvent<unknown>).detail);
    const discuss = (event: Event) => {
      const { statement, quote, origin } = (event as CustomEvent<{ statement: string; quote: string; origin: HTMLElement }>).detail;
      const question = `What does this takeaway mean, and how does the source support it?

Takeaway: ${statement}${quote ? `
Source quote: “${quote}”` : ""}`;
      setText(previous => [previous.trim(), question].filter(Boolean).join("\n\n").slice(0, REACTION_LIMIT));
      openComposer("discuss", origin);
    };
    window.addEventListener(DRAFT_FROM_FINDINGS_EVENT, openDraft);
    window.addEventListener(DISCUSS_KNOWLEDGE_EVENT, discuss);
    return () => {
      window.removeEventListener(DRAFT_FROM_FINDINGS_EVENT, openDraft);
      window.removeEventListener(DISCUSS_KNOWLEDGE_EVENT, discuss);
    };
  }, [setCreating, show]);

  const taskMode = mode === "template";
  const selectedIdea = mode === "propose_idea" && findingSelection;
  const intent: Intent = taskMode ? "discuss" : mode;
  const [asking, setAsking] = useState(false);
  const costId = !archived && (hasEvidence || selectedIdea) && provider !== "subscription" ? fieldId + "-cost" : undefined;
  const recognition = useRef<Recognition | null>(null);
  useEffect(() => {
    if (!open || inCreation) recognition.current?.stop();
  }, [open, inCreation]);
  const counter = useRef(initialRuns.length * 2);
  const logRef = useRef<HTMLDivElement>(null);
  const requestKey = useRef<string | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => { setCanDictate(typeof window !== "undefined" && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)); }, []);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    initialRuns.forEach((run, index) => {
      if (run.status === "running" || run.status === "queued") void poll(index * 2 + 2, run.id, controller.signal);
    });
    return () => { controller.abort(); recognition.current?.stop(); };
    // A context key remounts this conversation when the account or source changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lastEntryId = log.at(-1)?.id;
  useEffect(() => {
    if (!open || creating) return;
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [open, creating, lastEntryId]);
  const push = useCallback((entry: Omit<Entry, "id">) => { const id = ++counter.current; setLog(previous => [...previous, { ...entry, id }]); return id; }, []);
  const patchAi = (id: number, patch: Partial<AiState>) => setLog(previous => previous.map(item => item.id === id && item.ai ? { ...item, ai: { ...item.ai, ...patch } } : item));
  const reactions = log.filter(entry => entry.role === "you").map(entry => entry.text);

  function toggleDictation() {
    if (listening) { recognition.current?.stop(); return; }
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor) return;
    const engine: Recognition = new Ctor();
    engine.continuous = true; engine.interimResults = false; engine.lang = navigator.language || "en-US";
    engine.onresult = event => { let heard = ""; for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i].isFinal) heard += event.results[i][0].transcript; if (heard) setText(previous => `${previous}${previous && !/\s$/.test(previous) ? " " : ""}${heard.trim()}`.slice(0, REACTION_LIMIT)); };
    engine.onerror = event => setDictationNote(event.error === "not-allowed" ? "Microphone access was blocked. You can type instead." : "Dictation stopped. You can keep typing.");
    engine.onend = () => { setListening(false); recognition.current = null; };
    setDictationNote(""); recognition.current = engine; setListening(true);
    try { engine.start(); } catch { setListening(false); setDictationNote("Dictation could not start. You can type instead."); }
  }
  function takeText() { const value = text.trim(); if (!value) return null; recognition.current?.stop(); push({ role: "you", text: value }); setText(""); return value; }
  async function saveNote(value: string | null, entryId?: number) {
    if (!value) { push({ role: "assistant", text: "Write or dictate a reaction first.", tone: "error" }); return false; }
    setSaving(true);
    const result = await saveSourceNoteAction(locationId, sourceId, value).catch(() => ({ ok: false as const, error: "Could not reach Studio. Your words are still here; try again." }));
    setSaving(false);
    if (result.ok) { if (entryId) setLog(previous => previous.map(item => item.id === entryId ? { ...item, saved: true } : item)); push({ role: "assistant", text: "Saved to My notes." }); router.refresh(); return true; }
    push({ role: "assistant", text: result.error, tone: "error" }); return false;
  }
  async function saveAsWritten() { const value = text.trim() || null; if (await saveNote(value)) { const saved = takeText(); if (saved) setLog(previous => previous.map(item => item.role === "you" && item.text === saved && !item.saved ? { ...item, saved: true } : item)); } }
  function draftIdea() { const spoken = text.trim() ? [...reactions, text.trim()] : reactions; if (!spoken.length) { push({ role: "assistant", text: "Tell me your reaction first, or use Propose idea in Ask AI.", tone: "error" }); return; } takeText(); setIdeaProposal(draftIdeaFromReactions(sourceTitle, spoken)); showIn("script", "Drafted an idea from your words. Review it in the Script tab before it is created."); }
  function findRelated(phrase?: string) {
    const query = phrase || relatedSearchPhrase(text.trim() ? [...reactions, text.trim()] : reactions, sourceTitle);
    takeText();
    reveal(() => {
      window.dispatchEvent(new CustomEvent(RELATED_SEARCH_EVENT, { detail: { phrase: query } }));
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
    });
    push({ role: "assistant", text: `Searching related videos for “${query}”. Your Mac ranks them; results appear under Related videos.` });
  }

  async function poll(entryId: number, reviewId: string, signal: AbortSignal) {
    const started = Date.now();
    while (!signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (signal.aborted) return;
      try {
        const response = await fetch(`/studio/assistant/api?reviewId=${encodeURIComponent(reviewId)}`, { headers: { "X-Studio-Tenant": tenant }, cache: "no-store", signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not read the answer.");
        const run = data.run as SourceAssistRun;
        patchAi(entryId, { run });
        if (run.status === "done" || run.status === "failed") return;
        if (Date.now() - started > 20_000) patchAi(entryId, { waited: true });
        if (Date.now() - started > 3 * 60_000) { patchAi(entryId, { error: "Your Mac did not answer yet. It keeps the request; check Settings → Devices → Computer, then ask again if needed." }); return; }
      } catch (error) { if (!signal.aborted) patchAi(entryId, { error: error instanceof Error ? error.message : "Could not read the answer." }); return; }
    }
  }
  async function runTask() {
    if (asking) return;
    requestKey.current ??= crypto.randomUUID();
    setAsking(true);
    try {
      const body = { requestId: requestKey.current, sourceId, expectedVersion: version, ...studioTextConsent(provider, true) };
      const response = await fetch("/studio/content/templates/from-video/api", { method: "POST", headers: { "X-Studio-Tenant": tenant, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000), body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) { if (response.status < 500) requestKey.current = null; push({ role: "assistant", text: data.error || "The task could not start.", tone: "error" }); return; }
      requestKey.current = null;
      push({ role: "assistant", text: "Script template extraction started. Review the beats when it finishes:", link: { href: `/studio/content/templates/from-video/${data.reviewId}`, label: "Open template review" } });
      reveal(() => {
        window.dispatchEvent(new CustomEvent(OPEN_TAB_EVENT, { detail: "script" }));
        router.refresh();
      });
    } catch { push({ role: "assistant", text: "The outcome is unconfirmed. Press Run again to check this same request.", tone: "error" }); }
    finally { setAsking(false); }
  }
  async function ask() {
    if (settings.current) settings.current.open = false;
    if (archived || asking) return;
    if (taskMode && hasEvidence) { await runTask(); return; }
    const message = text.trim();
    const selection = intent === "propose_idea" ? findingSelection : null;
    if ((!message || !hasEvidence) && !selection) return;
    requestKey.current ??= crypto.randomUUID();
    setAsking(true);
    try {
      const response = await fetch("/studio/assistant/api", { method: "POST", headers: { "X-Studio-Tenant": tenant, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ requestId: requestKey.current, sourceId, expectedVersion: version, ...studioTextConsent(provider, true), intent, message, ...(selection ? { selection } : {}) }) });
      const data = await response.json();
      if (!response.ok) { if (response.status < 500) requestKey.current = null; push({ role: "assistant", text: data.error || "The assistant could not start.", tone: "error" }); return; }
      requestKey.current = null; recognition.current?.stop(); setText(current => current === text ? "" : current);
      if (selection) setFindingSelection(null);
      push({ role: "you", text: message || "Draft an idea from the selected takeaways." });
      const entryId = push({ role: "ai", text: "", ai: { reviewId: data.reviewId, run: null, error: null, waited: false, intent } });
      if (lifetime.current) void poll(entryId, data.reviewId, lifetime.current.signal);
    } catch { push({ role: "assistant", text: "The outcome is unconfirmed. Press Ask again to check this same request.", tone: "error" }); }
    finally { setAsking(false); }
  }

  function openCitation(evidence: SourceChatEvidence) {
    reveal(() => {
      window.dispatchEvent(new CustomEvent(OPEN_TAB_EVENT, { detail: "knowledge" }));
      window.dispatchEvent(new CustomEvent(OPEN_SOURCE_EVIDENCE_EVENT, { detail: evidence }));
    });
  }

  function renderAnswer(entry: Entry) {
    const ai = entry.ai!; const run = ai.run; const result = run?.result;
    if (ai.error || run?.status === "failed") return <div role="alert" className="mr-6 space-y-1 rounded-lg bg-muted p-3 text-destructive"><p>{ai.error || run?.error}</p><p className="text-xs text-muted-foreground">Nothing was saved or created. You can ask again.</p></div>;
    if (!result) return <p role="status" className="mr-6 flex items-center gap-2 rounded-lg bg-muted p-3 text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{run?.status === "running" ? "Your Mac is working on it…" : ai.waited ? "Waiting for your Mac… It must be on with the Studio companion running." : "Queued."}</p>;
    return <div className="mr-6 space-y-3 rounded-lg bg-muted p-3">
      <p className="whitespace-pre-wrap break-words">{result.reply}</p>
      {result.citations.length ? <ul className="space-y-2 border-l-2 pl-3 text-xs text-muted-foreground">{result.citations.map((c, i) => {
        const unit = run!.citationUnits[c.unitId];
        const time = unit?.startSeconds ?? null;
        return <li key={i}>
          <p>“{c.quote}”</p>
          {unit && !archived ? <Button type="button" variant="link" className="h-auto min-h-11 whitespace-normal px-0 text-left"
            onClick={() => openCitation({ sourceId, unitIndex: unit.unitIndex, type: unit.evidenceType, start: unit.startSeconds,
              end: unit.endSeconds, quote: c.quote, stale: run!.stale })}>
            {time === null || run!.stale ? "Open cited evidence" : `Play evidence at ${clock(time)}`}
          </Button> : time !== null ? <span className="tabular-nums">{clock(time)}</span> : null}
        </li>;
      })}</ul> : null}
      {result.limitations.length ? <ul className="list-disc pl-5 text-xs text-muted-foreground">{result.limitations.map((item, i) => <li key={i}>{item}</li>)}</ul> : null}
      {result.note ? <Button type="button" variant="secondary" disabled={archived} onClick={() => { setNoteProposal(result.note!); showIn("notes", "Showing the proposed note change in My notes. Nothing is saved until you apply it."); }}><NotebookPen aria-hidden="true" className="mr-2 h-4 w-4" />Review change in My notes</Button> : null}
      {result.ideaTitle && result.ideaConcept ? <Button type="button" variant="secondary" disabled={archived} onClick={() => { setIdeaProposal({ title: result.ideaTitle!, summary: result.ideaConcept!, ai: true, draftReviewId: run?.selectedOutline ? run.id : undefined, limitations: run?.selectedOutline ? result.limitations : undefined,
         evidence: run?.selectedOutline ? result.citations.flatMap(c => {
           const passage = run.citedPassage?.[c.unitId];
           return passage === undefined ? [] : [{ href: `/studio/knowledge/extractions/${run.selectedOutline}?passage=${passage}#unit-${passage}`,
             label: run.citedAt[c.unitId] == null ? "Source passage" : clock(run.citedAt[c.unitId]!), quote: c.quote }];
         }) : undefined }); showIn("script", "Showing the proposed idea in the Script tab. It is not created until you confirm."); }}><Lightbulb aria-hidden="true" className="mr-2 h-4 w-4" />Review proposed idea</Button> : null}
      {result.relatedQuery && canRelated ? <Button type="button" variant="outline" onClick={() => findRelated(result.relatedQuery!)}><Search aria-hidden="true" className="mr-2 h-4 w-4" />Search “{result.relatedQuery}”</Button> : null}
      <p className="text-xs text-muted-foreground">{run!.provider === "subscription" ? "Your Mac subscription" : "Location OpenAI key (paid)"} · {run!.model.replace(/^mac_/, "")} · {run!.evidence.kind === "description" ? "from the saved description only" : run!.evidence.kind === "selection" ? `${run!.evidence.selected} selected evidence references` : `${run!.evidence.selected} of ${run!.evidence.total} saved passages read`}{run!.stale ? " · source changed since" : ""}. Nothing is saved until you choose.</p>
    </div>;
  }

  function changeWorkspace(next: boolean) {
    if (settings.current) settings.current.open = false;
    changeCreating(next);
    requestAnimationFrame(() => show());
  }

  const createToggle = canCreate && <Button type="button" variant={creating ? "outline" : "secondary"} className="min-h-11 px-2 text-xs"
    data-create-entry onClick={() => changeWorkspace(!creating)}>{creating ? "Back to source research" : "Create with Studio"}</Button>;
  const latestAnswer = log.at(-1)?.ai?.run;
  const researchBody = <>
    <div ref={logRef} className="min-h-24 flex-1 space-y-3 overflow-y-auto px-4 py-3" role="log" aria-live="polite" aria-label="Conversation">
      {!creating && log.length === 0 ? <p className="text-muted-foreground">Ask about this source, inspect the cited evidence, or use its takeaways in a draft.</p> : null}
      {log.map(entry => entry.role === "you"
        ? <div key={entry.id} className="ml-6 space-y-1 rounded-lg bg-primary/10 p-3"><p className="whitespace-pre-wrap break-words">{entry.text}</p>{entry.saved ? <p className="text-xs font-medium text-form-added-text ">Saved to My notes</p> : <button type="button" disabled={saving || archived} onClick={() => void saveNote(entry.text, entry.id)} className="inline-flex min-h-9 items-center text-xs font-medium text-primary hover:underline disabled:opacity-50">Save to My notes as written</button>}</div>
        : entry.role === "ai" ? <div key={entry.id}>{renderAnswer(entry)}</div>
        : <p key={entry.id} role={entry.tone === "error" ? "alert" : undefined} className={`mr-6 whitespace-pre-wrap break-words rounded-lg bg-muted p-3 ${entry.tone === "error" ? "text-destructive" : ""}`}>{entry.text}{entry.link ? <> <a href={entry.link.href} className="font-medium text-primary underline">{entry.link.label}</a></> : null}</p>)}
      <VideoKnowledgeDraft.Provider value={{ locationId, recordId: sourceId, text, answer: latestAnswer }}>{knowledgeActions}</VideoKnowledgeDraft.Provider>
    </div>
    <div className="shrink-0 space-y-1 border-t p-3">
      {archived ? <p className="text-xs text-muted-foreground">This source is archived, so notes and ideas are read-only.</p> : null}
      {selectedIdea ? <div className="flex flex-wrap items-center gap-2 rounded-form-field bg-form-soft px-2 text-sm">
        <span>{selectedIdea.selections.length} selected finding references</span>
        <Button type="button" variant="ghost" onClick={() => setFindingSelection(null)} disabled={asking}>Clear selection</Button>
      </div> : null}
      {mode !== "discuss" ? <span className="text-xs font-medium">{INTENTS.find(item => item.value === mode)?.label}</span> : null}
      {!hasEvidence && !selectedIdea ? <p className="text-xs text-muted-foreground">Add a transcript or description in Source to start.</p> : null}
      <label htmlFor={`${fieldId}-source`} className="sr-only">Message about this source</label>
      <textarea id={`${fieldId}-source`} data-assistant-field aria-describedby={costId} value={text} maxLength={REACTION_LIMIT} rows={2} disabled={archived} placeholder={selectedIdea ? "Optional: add your reaction or filming angle" : taskMode ? "Optional: nothing to type for this task." : "Ask a question about this source…"} onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229) return; event.preventDefault(); if (!event.repeat) void ask(); }}
        className="fm-field block !min-h-0 resize-none p-2 text-base sm:text-sm" />
      {costId && <AssistantCost provider={provider} id={costId} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" aria-describedby={costId} onClick={() => void ask()} disabled={asking || archived || (!hasEvidence && !selectedIdea) || (!taskMode && !text.trim() && !selectedIdea)} className="min-h-10">{asking ? <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles aria-hidden="true" className="mr-2 h-4 w-4" />}{taskMode ? "Extract template" : selectedIdea ? "Generate idea draft" : "Ask"}</Button>
        {canDictate ? <Button type="button" variant="outline" size="icon" onClick={toggleDictation} aria-pressed={listening} aria-label={listening ? "Stop dictation" : "Dictate"} disabled={archived} className="h-10 w-10">{listening ? <MicOff aria-hidden="true" className="h-4 w-4" /> : <Mic aria-hidden="true" className="h-4 w-4" />}</Button> : null}
        <AssistantOptions menuRef={settings}>
          <AnalysisRouteNote route={route} />
        <fieldset className="pb-2" disabled={asking || archived || (!hasEvidence && !selectedIdea)}>
          <legend className="sr-only">{ASK_AI} mode</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${ASK_AI} mode`}>{INTENTS.filter(item => item.value !== "template" || canTemplate).map(item => <label key={item.value} title={item.hint} className={`inline-flex min-h-9 cursor-pointer items-center rounded-full px-3 text-xs font-medium transition-colors duration-150 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary ${mode === item.value ? "bg-form-ink text-form-canvas" : "bg-form-soft hover:bg-form-ink/10"}`}><input type="radio" className="sr-only" name={`mode-${fieldId}`} checked={mode === item.value} onChange={() => setMode(item.value)} />{item.label}</label>)}</div>
        </fieldset>
        <div className="flex flex-wrap gap-1 pb-1">
          <Button type="button" variant="ghost" onClick={draftIdea} disabled={archived} className="min-h-11 px-2 text-xs"><Lightbulb aria-hidden="true" className="size-4" />Draft idea from my words</Button>
          {canRelated ? <Button type="button" variant="ghost" onClick={() => findRelated()} className="min-h-11 px-2 text-xs"><Search aria-hidden="true" className="size-4" />Find related videos</Button> : null}
        </div>
      {hasEvidence || selectedIdea ? <StudioTextProviderChoice selectedIdea={Boolean(selectedIdea)} compact sourceAssist={!taskMode} videoTemplate={mode === "template"} provider={provider} onChange={setProvider} />
        : <p className="text-xs text-muted-foreground">Ask AI needs a saved transcript or description. Add one in the Source tab.</p>}
        {taskMode ? null : <Button type="button" variant="outline" onClick={() => void saveAsWritten()} disabled={saving || archived || !text.trim()} className="min-h-10"><NotebookPen aria-hidden="true" className="mr-2 h-4 w-4" />Save as written</Button>}
        </AssistantOptions>
      </div>
      <div className="flex flex-wrap gap-2">{createToggle}</div>
      <p role="status" className="text-xs text-muted-foreground empty:hidden">{listening ? "Listening…" : dictationNote}</p>
    </div>
  </>;
  const bodyClass = "min-h-0 flex-1 flex-col [&:not([hidden])]:flex";
  return <>
    <div hidden={inCreation} className={bodyClass}>{researchBody}</div>
    {agent && (inCreation || hasOpenedCreation) ? <div hidden={!inCreation} className={bodyClass}>
      <AgentChat key={`${agent.scope}:${agent.sessionKey}`} locationId={locationId} source={agent.source} initialTurns={agent.turns} focusProposal={agent.focusProposal}
        provider={creationProvider} onProvider={setCreationProvider} newDraftHref={agent.newDraftHref} resume={agent.resume} scope={agent.scope} />
      <div className="shrink-0 border-t px-3">{createToggle}</div>
    </div> : null}
  </>;
}
