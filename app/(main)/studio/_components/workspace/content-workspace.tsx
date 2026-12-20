"use client";
import { KnowledgeChatPanel, type AssistantPanelHandle } from "../knowledge-chat-panel";
import { WebResearchSources } from "../web-research-sources";
import Link from "next/link";
import { FormButton, formButtonClass } from "@/components/form/button";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { FormPage } from "@/components/form/content";
import { startTransition, useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { stageDraft, type CreationRecord } from "@/lib/studio/creation-policy";
import type { AgentSelection } from "@/lib/studio/agent-policy";
import { ScriptWritingAgent, type WritingAgentData } from "./script-writing-agent";
import { askVideoEditAction, openEditorAction, retryVideoJobAction, stopVideoAction } from "../../(tenant)/content/actions";
import { ContentRecordForm } from "../content-record-form";
import { AutoRefresh } from "../auto-refresh";
import { openEditorLine, type VideoAssemblyView, type NarrationView, type VideoLoopState } from "@/lib/studio/video-assembly-policy";
import type { VoiceRow } from "@/lib/studio/voices/policy";
import type { Availability } from "@/lib/studio/voices/library";
import { groupAssets, type AssetUpload, type PendingUpload } from "@/lib/studio/workspace/assets";
import { addVideoPrompt, clipStarter, type ClipAction, type SelectedClip } from "@/lib/studio/workspace/clip-actions";
import { defaultMode, modeLabels, parseMode, workspaceModes, type WorkspaceMode } from "@/lib/studio/workspace/modes";
import { jobStepper } from "@/lib/studio/workspace/stepper";
import { AgentDock } from "./agent-dock";
import { BinDeleteButton } from "../bin-delete-button";
import { AssetsRail } from "./assets-rail";
import { MakeVideoDialog } from "./make-video-dialog";
import { PlayerStage } from "./player-stage";
import { TimelineView } from "./timeline-view";
import { StoryboardPanel, BRAINSTORM_MESSAGE } from "./storyboard-panel";
import { storyboardDirectionSpan } from "@/lib/studio/storyboard-edit";
import type { StoryboardView } from "@/lib/studio/storyboard";
import type { ClipSuggestion, ClipVideo } from "@/lib/studio/clip-suggestions";
import { TranscriptPanel } from "./transcript-panel";
import { buildTranscript } from "@/lib/studio/workspace/transcript";

type Form = { error?: string; notice?: string };
type FormProps = Omit<React.ComponentProps<typeof ContentRecordForm>, "visible">;

/** The content page as a mode-based workspace (Script | Edit | Details). Every field of the piece stays mounted, so switching modes never loses an unsaved edit. */
export function ContentWorkspace(props: {
  locationId: string; recordId: string; title: string; archived: boolean; hasScript: boolean; initialMode: string | null;
  form: FormProps; uploads: AssetUpload[]; pending: PendingUpload[];
  loop: VideoLoopState | null; assembly: VideoAssemblyView | null; narration: NarrationView | null; /** Every voice in the Location; the picker groups them by availability. */ voices: VoiceRow[]; availability?: Availability; /** Where music and sound effects will be made, from the Location's generation sources (labels only). */ soundSources?: { music: string; effects: string }; /** The Location's saved look for titles and callouts. */ motion?: import("@/lib/studio/video-assembly/motion-style").MotionChoice; /** The Location's model per kind of video work. */ modelPrefs?: import("@/lib/studio/video-assembly/model-prefs").ModelPrefs;
  /** The script's spoken beats in order, for the transcript. */ beats?: string[];
  uploadSlot: React.ReactNode; scriptNavigation?: React.ReactNode; nextSteps: React.ReactNode; detailsExtra: React.ReactNode; writingAgent?: WritingAgentData | null; storyboard?: StoryboardView | null; clips?: { suggestions: ClipSuggestion[]; videos: ClipVideo[] };
}) {
  const { locationId, recordId, loop, writingAgent } = props;
  const router = useRouter();
  const assistant = useRef<AssistantPanelHandle>(null);
  const [prompt, setPrompt] = useState<{ message: string; nonce: number; writeScript?: boolean } | null>(null);
  const [writingFocus, setWritingFocus] = useState<{ selection: AgentSelection; label: string; version?: number } | null>(null);
  const [editorSaved, setEditorSaved] = useState(true);
  const [savedVersion, setSavedVersion] = useState(props.form.version);
  const applyingScript = useRef(false);
  const [scriptLock, setScriptLock] = useState(false);
  const [scriptRevision, setScriptRevision] = useState<{ version: number; text: string } | null>(null);
  const focusStale = writingFocus?.version !== undefined &&
    (!editorSaved || writingFocus.version < Math.max(props.form.version, savedVersion, scriptRevision?.version ?? 0));
  const promptSequence = useRef(0);
  const showWritingAgent = (origin: HTMLElement, focus?: NonNullable<typeof writingFocus>) => {
    setWritingFocus(focus ?? null);
    assistant.current?.show(origin);
  };
  const askAboutShot = (beat: number, origin: HTMLElement) => {
    const row = props.storyboard?.beats.find(item => item.n === beat);
    if (!row) return;
    const span = storyboardDirectionSpan(props.form.payload ?? {}, beat);
    showWritingAgent(origin, span ? { selection: { stage: "Script", action: "rewrite", ...span }, label: `Shot ${beat} visual direction` } : undefined);
    const context = `Shot ${beat} narration: ${row.narration.slice(0, 480)}`;
    const message = span
      ? `Revise only the selected visual direction for shot ${beat}. Give a single line of visual direction without brackets or narration. ${context}\n\nWhat I want to change: `
      : `Suggest a visual direction for shot ${beat} in your reply. Keep the saved script as it is. ${context}\n\nWhat I want to change: `;
    setPrompt({ message, nonce: ++promptSequence.current });
  };
  const startApply = () => {
    if (!editorSaved || applyingScript.current) return false;
    applyingScript.current = true;
    setScriptLock(true);
    return true;
  };
  const endApply = () => { applyingScript.current = false; setScriptLock(false); };
  const syncProposal = (record: CreationRecord, stage: string) => {
    if (stage === "Script") setScriptRevision({ version: record.version, text: stageDraft(record.state, "Script").text });
    router.refresh();
  };
  const refreshSavedScript = useCallback(() => { router.refresh(); }, [router]);
  const scriptSaved = useCallback((version: number) => {
    setSavedVersion(version);
    router.refresh();
  }, [router]);
  const versions = loop?.versions ?? [];
  const hasVideo = versions.length > 0;
  const [mode, setMode] = useState<WorkspaceMode>(() => parseMode(props.initialMode) ?? defaultMode({ hasScript: props.hasScript, hasVideo }));
  const [versionId, setVersionId] = useState(versions[0]?.id ?? "");
  const [selected, setSelected] = useState<SelectedClip | null>(null);
  const [askState, ask, asking] = useActionState(askVideoEditAction.bind(null, locationId, recordId), {} as Form);
  const [stopState, stop, stopping] = useActionState(stopVideoAction.bind(null, locationId, recordId), {} as Form);
  const retryJobId = props.assembly?.status === "failed" ? props.assembly.jobId : props.loop?.retryJobId ?? "";
  const [retryState, retry, retrying] = useActionState(retryVideoJobAction.bind(null, locationId, recordId, retryJobId), {} as Form);
  const [draft, setDraft] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [openState, open, opening] = useActionState(openEditorAction.bind(null, locationId, recordId), {} as Form);
  const latestId = versions[0]?.id;
  useEffect(() => { if (latestId) setVersionId(latestId); }, [latestId]);   // a new export shows itself
  useEffect(() => { // remembered per piece; the URL stays shareable and nothing reloads
    if (!parseMode(props.initialMode)) { const saved = parseMode(window.localStorage.getItem(`studio-mode:${recordId}`)); if (saved) setMode(saved); }
  }, [props.initialMode, recordId]);
  const choose = (next: WorkspaceMode) => {
    setMode(next); window.localStorage.setItem(`studio-mode:${recordId}`, next);
    const url = new URL(window.location.href); url.searchParams.set("mode", next); window.history.replaceState(null, "", url);
  };
  const send = (text: string) => { const form = new FormData(); form.set("instruction", text); startTransition(() => ask(form)); setSelected(null); };
  const onStop = () => startTransition(() => stop());
  const onRetry = () => startTransition(() => retry());
  // Choosing an action sends nothing. It focuses the clip and starts a message in the agent's box for the user to finish (how long, how, what instead) and send.
  const previousStarter = useRef("");
  function prepareVideoPrompt(starter: string) {
    const next = addVideoPrompt(draft, previousStarter.current, starter);
    previousStarter.current = next === starter ? starter : "";
    setDraft(next);
    assistant.current?.show();
  }
  const onClipAction = (action: ClipAction, clip: SelectedClip) => { setSelected(clip); prepareVideoPrompt(clipStarter(action)); };

  const current = versions.find(v => v.id === versionId) ?? versions[0];
  const voiceClips = current?.timeline?.tracks.find(t => t.n === "Voice")?.c ?? [];
  const transcript = useMemo(() => (props.beats?.length ? buildTranscript(props.beats, voiceClips.map(c => ({ s: c.s, e: c.e }))) : null), [props.beats, current?.timeline]);
  // From the transcript: open the script editor on that spoken line (editing and "regenerate audio" already work there).
  const editLine = (index: number) => { choose("script"); window.setTimeout(() => { const box = document.querySelector<HTMLElement>(`[data-narration="${index}"] textarea`); box?.scrollIntoView({ block: "center", behavior: "smooth" }); box?.focus(); }, 80); };
  // From the transcript: start a note to the agent about this moment. Nothing is sent until the user finishes it and presses Send.
  const commentOn = (line: { start: number; end: number; words: { text: string }[] }) => {
    const at = `${Math.floor(line.start / 60)}:${String(Math.floor(line.start % 60)).padStart(2, "0")}`;
    const said = line.words.map(w => w.text).join(" ").slice(0, 120);
    setSelected(null); prepareVideoPrompt(`At ${at}, where it says "${said}": `);
  };
  const groups = useMemo(() => groupAssets(props.uploads, props.pending), [props.uploads, props.pending]);
  const steps = jobStepper({ narration: props.narration, assembly: props.assembly });
  const busy = Boolean(loop?.busy) || steps?.some(s => s.state === "active") === true;
  const editorPending = loop?.openEditor?.status === "queued" || loop?.openEditor?.status === "running";
  const makeBlock = props.archived ? "This piece is archived." : !props.hasScript ? "Save a script first (Script mode)." : null;

  return (
    <FormPage width="page" frame={false} style={{ width: "min(96%, 94rem)" }}>
      <AutoRefresh active={busy || editorPending || props.narration?.status === "running" || props.storyboard?.status === "queued" || props.storyboard?.status === "running"} />
      <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: props.title }]}>
        <div className="fm-page-head">
          <div className="min-w-0">
            {mode === "script" ? <p className="fm-meta">Script editor</p> : null}
            <h1 className="fm-title fm-title--compact break-words">{props.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {props.hasScript && !props.archived ? <Link href={`/studio/content/${recordId}/shoot`} className={formButtonClass({ variant: "surface" })}><Video aria-hidden="true" />Shoot</Link> : null}
            {loop?.projectKept ? <form action={open}><FormButton type="submit" variant="surface" loading={opening || editorPending}>{editorPending ? "Opening…" : "Open in editor"}</FormButton></form> : null}
            <BinDeleteButton locationId={locationId} kind="content" id={recordId} name={props.title} afterDelete="/studio/content" />
            <MakeVideoDialog locationId={locationId} recordId={recordId} voices={props.voices} availability={props.availability} soundSources={props.soundSources} motion={props.motion} modelPrefs={props.modelPrefs} disabledReason={makeBlock} busy={busy} />
          </div>
        </div>
        <WebResearchSources sources={props.assembly?.webSources} />
        {openEditorLine(loop?.openEditor ?? null) ? <p role="status" className="fm-meta">{openEditorLine(loop?.openEditor ?? null)}</p> : null}
        {openState.error ? <p role="alert" className="fm-note">{openState.error}</p> : null}
      </StudioPageHeader>

      <KnowledgeChatPanel control={assistant} contextKey={`${locationId}:content:${recordId}`} description={props.title}
        active={mode === "edit" || (Boolean(writingAgent) && mode !== "details")} openOnDesktop
        toolbar={
        <div role="tablist" aria-label="Workspace mode" className="fm-tabs">
          {workspaceModes.map(m => <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => choose(m)}
            onKeyDown={e => { const i = workspaceModes.indexOf(mode); if (e.key === "ArrowRight") choose(workspaceModes[(i + 1) % workspaceModes.length]); if (e.key === "ArrowLeft") choose(workspaceModes[(i + workspaceModes.length - 1) % workspaceModes.length]); }}
            className="fm-tab">{modeLabels[m]}</button>)}
        </div>
        }
        chat={<>
          {writingAgent ? <div hidden={mode === "edit" || mode === "details"} className="min-h-0 flex-1 flex-col [&:not([hidden])]:flex">
            <ScriptWritingAgent locationId={locationId} data={writingAgent} onClose={() => assistant.current?.close()}
              focus={writingFocus} focusStale={focusStale} startApply={startApply} endApply={endApply} onApplied={syncProposal} onSent={refreshSavedScript}
              prompt={prompt} onPromptHandled={nonce => setPrompt(current => current?.nonce === nonce ? null : current)} clearFocus={() => {
                setWritingFocus(null);
                if (writingFocus?.version !== undefined) setPrompt({ message: "", nonce: ++promptSequence.current });
              }} />
          </div> : null}
          {mode === "edit" ? <div className="min-h-0 flex-1 p-3">
              <AgentDock thread={loop?.thread ?? []} projectKept={Boolean(loop?.projectKept)} busy={busy} selected={selected} onClearSelection={() => setSelected(null)} onSend={send} pending={asking} error={askState.error ?? stopState.error} notice={stopState.notice ?? askState.notice} draft={draft} onDraft={value => { previousStarter.current = ""; setDraft(value); }} onStop={onStop} stopping={stopping} />
          </div> : null}
        </>}>
      {/* One form instance, never unmounted: Script and Details show their own parts of it. */}
      <div className={mode === "details" ? "mx-auto w-full max-w-3xl space-y-6" : mode === "script" || mode === "storyboard" ? "space-y-4" : "hidden"}>
        {mode === "script" ? props.scriptNavigation : null}
        <div className="space-y-6"><ContentRecordForm {...props.form} scriptLock={scriptLock} scriptRevision={scriptRevision} onScriptSaved={writingAgent ? scriptSaved : undefined} onScriptSaveState={setEditorSaved}
          onAskAboutBlock={writingAgent ? (selection, label, origin, message, version) => {
            showWritingAgent(origin, { selection, label, version });
            setPrompt({ message, nonce: ++promptSequence.current });
          } : undefined}
          onWriteScript={writingAgent ? (_brief, origin) => {
            showWritingAgent(origin);
            setPrompt({ message: "Write a complete script proposal from my current saved brief. Follow its audience, goal, timing and constraints. Use the linked research and flag any claims to verify. Leave the existing script unchanged until I accept.", nonce: ++promptSequence.current, writeScript: true });
          } : undefined} visible={mode === "script" ? "script" : mode === "details" ? "details" : "none"} />{mode === "details" ? props.detailsExtra : null}
          {mode === "storyboard" ? <StoryboardPanel locationId={locationId} recordId={recordId} view={props.storyboard ?? null} hasScript={props.hasScript} archived={props.archived} canPlan={Boolean(writingAgent)} clips={props.clips ?? { suggestions: [], videos: [] }}
            version={props.form.version} startSave={startApply} endSave={endApply}
            onAskShot={writingAgent ? askAboutShot : undefined}
            onPlan={origin => { showWritingAgent(origin); setPrompt({ message: BRAINSTORM_MESSAGE, nonce: ++promptSequence.current }); }} onMake={() => choose("edit")} /> : null}</div>
        {mode === "script" ? props.nextSteps : null}
      </div>

      {mode === "edit" ? (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[200px_minmax(0,1fr)]">
          <div className="order-2 lg:order-1"><AssetsRail locationId={locationId} groups={groups} uploadSlot={props.uploadSlot} /></div>
          <div className="order-1 min-w-0 space-y-4 lg:order-2">
            <PlayerStage versions={versions} versionId={versionId} onVersion={setVersionId} steps={steps} onStop={busy ? onStop : undefined} stopping={stopping} onRetry={retryJobId ? onRetry : undefined} retrying={retrying} retryError={retryState.error} videoRef={videoRef}
              empty={<><p className="fm-h4">No video yet</p><p className="fm-meta">Add your footage on the left, then press Make video. Your Mac does the editing.</p>
                <MakeVideoDialog locationId={locationId} recordId={recordId} voices={props.voices} availability={props.availability} soundSources={props.soundSources} motion={props.motion} modelPrefs={props.modelPrefs} disabledReason={makeBlock} busy={busy} trigger="inline" /></>} />
            {hasVideo ? <TimelineView snapshot={current?.timeline ?? null} selected={selected} onSelect={setSelected} onAction={onClipAction} canEdit={Boolean(loop?.projectKept)} busy={busy || asking} /> : null}
            {transcript ? <TranscriptPanel lines={transcript} videoRef={videoRef} onEditLine={editLine} onComment={commentOn} /> : null}
          </div>
        </div>
      ) : null}
      </KnowledgeChatPanel>
    </FormPage>
  );
}
