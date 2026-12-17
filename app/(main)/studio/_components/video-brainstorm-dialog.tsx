"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Settings2, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { brainstormFields, brainstormMessage, roundDirection } from "@/lib/studio/video-brainstorm";
import { brainstormIdeas } from "@/lib/studio/brainstorm-round";
import { feedbackLimit, reactionMessage, recentLimit, type Reaction } from "@/lib/studio/brainstorm-session";
import { noteLimit } from "@/lib/studio/creator-memory";
import { parseA2ui } from "@/lib/studio/a2ui";
import {
  automaticVideoChoice, videoCreationMaterial, videoMaterialRefs, videoMaterialRevision,
  VIDEO_BRIEF_FIELD_LIMITS, type VideoCreationChoice, type VideoCreationEvidence, type VideoSynthesisRead,
} from "@/lib/studio/video-creation-context";
import { A2uiView } from "./a2ui-view";
import { VoiceInput } from "./voice-input";
import { CreatorMemory } from "./creator-memory";
import { InternetResearchToggle, useInternetResearch } from "./internet-research-toggle";
import { useBrainstormRound } from "./use-brainstorm-round";

export function VideoBrainstorm({ result, evidence, sessionKey, brandScope, brandName, dismissed, shortlist, triggerId, visible, open, onOpen }: {
  result: NonNullable<VideoSynthesisRead["result"]>;
  evidence: { source: { id: string; version: number; title: string }; outlineId: string; findings: Record<string, VideoCreationEvidence> };
  sessionKey?: string; triggerId: string; brandScope?: string; brandName?: string; dismissed: string[]; shortlist: string[];
  visible: boolean; open: boolean; onOpen: (open: boolean) => void;
}) {
  const { source } = evidence;
  function materialFor(choice: VideoCreationChoice) {
    const material = videoCreationMaterial(result, choice);
    if (!material || videoMaterialRefs(material).some(ref => !evidence.findings[ref])) return null;
    return material;
  }
  const round = useBrainstormRound(source, sessionKey, async scope => {
    if (scope.outlineId !== evidence.outlineId || (scope.kind !== "concept" && scope.kind !== "overview")) return false;
    const material = materialFor(scope);
    return !!material && await videoMaterialRevision(material, evidence.findings) === scope.revision;
  });
  const { turn, session } = round;
  const [addingGoal, setAddingGoal] = useState(false);
  const [feedback, setFeedback] = useState("");
  const feedbackVersion = useRef(0);
  const [submitted, setSubmitted] = useState<{ turnId: string; text: string }>();
  const automatic = automaticVideoChoice(result, evidence.findings);
  const [focus, setFocus] = useState("automatic");
  const [context, setContext] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const signals = session?.reactions ?? [];
  const [settings, setSettings] = useState(false);
  const [web, setWeb] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const webReady = useInternetResearch(round.tenant, "text", settings || web);
  const busy = preparing || round.busy;
  const locked = busy || !!round.retry;
  const blocked = locked || (!!session && (!turn || turn.status === "running"));
  const starting = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (turn?.status === "done" && results.current) results.current.scrollTop = 0;
  }, [turn?.id, turn?.status]);
  const swipe = useRef<{ x: number; y: number; id: string; pointer: number } | null>(null);
  const key = brandScope && "studio:brainstorm:direction:" + brandScope;
  useEffect(() => {
    if (!key) return;
    try {
      const current = (localStorage.getItem(key) ?? "").slice(0, 250);
      setContext(current); setSaved(current);
    } catch { /* Continue without browser storage. */ }
  }, [key]);
  // Only unfinished human feedback lives in this tab, scoped to this draft. Web consent is never restored.
  const feedbackKey = sessionKey && session && sessionKey + ":feedback:" + session.recordId;
  useEffect(() => {
    if (!feedbackKey) return;
    try {
      const current = sessionStorage.getItem(feedbackKey);
      if (current) setFeedback(current.slice(0, feedbackLimit));
    } catch { /* Continue without tab storage. */ }
  }, [feedbackKey]);
  function editFeedback(next: string) {
    feedbackVersion.current++;
    setFeedback(next);
    if (feedbackKey) try {
      if (next) sessionStorage.setItem(feedbackKey, next);
      else sessionStorage.removeItem(feedbackKey);
    } catch { /* Changes remain in the open panel. */ }
  }
  function save(next: string) {
    if (!key) return;
    try {
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
      setSaved(next); setContext(next); setError("");
    } catch { setError("This browser cannot save your direction. You can still use it here."); }
  }
  async function generate(message: string, reaction?: Reaction) {
    if (blocked || starting.current) return;
    const choice = focus === "automatic" ? automatic : focus === "overview" ? { kind: "overview" as const, index: 0 } : { kind: "concept" as const, index: Number(focus) };
    const material = materialFor(choice);
    if (!material) {
      setError("A quote is missing. Choose another starting point in Context."); setSettings(true); return;
    }
    const creative = brainstormFields(context, "", dismissed, shortlist, brandName);
    creative.direction = roundDirection() + "\n" + creative.direction;
    if (creative.direction.length > VIDEO_BRIEF_FIELD_LIMITS.direction) {
      setError("Shorten the saved directions and try again."); setSettings(true); return;
    }
    const version = feedbackVersion.current;
    starting.current = true;
    setPreparing(true); setError("");
    try {
      const revision = await videoMaterialRevision(material, evidence.findings);
      if (!trigger.current?.isConnected) return;
      await round.run(message, { ...choice, outlineId: evidence.outlineId, revision, sourceVersion: source.version, creative }, web, reaction, turnId => {
        setSubmitted({ turnId, text: feedback.trim() });
        if (feedbackVersion.current === version) editFeedback("");
      });
    } catch { setError("Could not prepare this selection. Try again."); }
    finally { starting.current = false; setPreparing(false); }
  }
  function show() {
    onOpen(true);
    requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
    if (locked) return;
    if (session) {
      if (!turn) void round.read(session.turnIds[session.turnIds.length - 1]);
    } else void generate(feedback.trim() ? [brainstormMessage, feedback.trim()].join("\n") : brainstormMessage);
  }
  function close() {
    onOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  useEffect(() => {
    if (turn?.videoScope) setFocus(turn.videoScope.kind === "concept" ? String(turn.videoScope.index) : turn.videoScope.conceptIndexes || !automatic.conceptIndexes ? "automatic" : "overview");
  }, [turn?.id]);
  const preferences = [...new Set([context.trim(), feedback.trim(), submitted?.turnId === turn?.id ? submitted?.text : ""])]
    .filter((text): text is string => !!text && text.length <= noteLimit);
  const ideas = turn?.result ? brainstormIdeas(turn.result) : [];
  const answer = parseA2ui(turn?.result?.reply ?? "");
  const react = (i: number, like: boolean) => {
    if (!turn || blocked) return;
    void generate(reactionMessage(ideas[i], like, feedback), { id: turn.id + ":" + i, like });
  };
  function startFresh() {
    editFeedback("");
    round.reset();
    setSubmitted(undefined);
    setError("");
    setWeb(false);
    setAddingGoal(false);
    setFocus("automatic");
    setContext(saved);
    setSettings(false);
    close();
  }
  function nextRound() {
    // Restore a short instruction after a failed turn, even after reopening the draft.
    const previous = turn?.status === "failed" ? turn.message.split("\nRecent preferences (titles only) ")[0] : "";
    void generate(feedback.trim() || previous || "Suggest a new set of distinct ideas using this context.");
  }
  function answerChoice(choice: string) {
    void generate([choice, feedback.trim()].filter(Boolean).join("\n"));
  }
  return <div className={open ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0"}>
    <div className="shrink-0 border-b border-form-line px-3 py-2">
      <div role="group" aria-label="Ask AI mode" className="flex items-center gap-1 rounded-full bg-form-soft p-1">
        <Button type="button" aria-pressed={!open} variant="ghost" onClick={() => { setAddingGoal(false); onOpen(false); }}
          className="min-h-10 flex-1 rounded-full aria-pressed:bg-form-ink aria-pressed:text-form-canvas">Chat</Button>
        <Button id={triggerId} disabled={!round.ready} ref={trigger} type="button" variant="ghost"
          className="min-h-10 flex-1 rounded-full aria-pressed:bg-form-ink aria-pressed:text-form-canvas"
          aria-pressed={open} aria-controls={triggerId + "-panel"} onClick={() => { if (!open) show(); }}>
          {session && !open ? "Resume brainstorm" : "Brainstorm"}
        </Button>
      </div>
      {!open ? <div className="mt-1 flex flex-wrap items-center justify-between gap-x-1 text-xs text-form-muted">
        <span>Brainstorm uses your Mac subscription.</span>
        {!session ? <button type="button" className="min-h-8 font-medium text-form-ink underline underline-offset-2"
          aria-expanded={addingGoal} onClick={() => setAddingGoal(!addingGoal)}>{addingGoal ? "Hide goal" : "Add a goal (optional)"}</button> : null}
      </div> : null}
    </div>
    {!session && !open && addingGoal ? <div className="max-h-[34dvh] space-y-1 overflow-y-auto border-b p-3">
      {visible ? <VoiceInput label="What interests you?" placeholder="Say a few words or pick a topic below." limit={feedbackLimit} value={feedback} update={editFeedback} /> : null}
      <div className="flex flex-wrap gap-2">
        {automatic.conceptIndexes?.map(i => <Button key={i} variant="outline" type="button" size="sm"
          className="h-auto min-h-11 max-w-full whitespace-normal text-left" aria-pressed={focus === String(i)}
          onClick={() => setFocus(focus === String(i) ? "automatic" : String(i))}>
          {focus === String(i) ? "✓ " : ""}{result.concepts[i].title}
        </Button>)}
      </div>
    </div> : null}
    <div hidden={!open} id={triggerId + "-panel"} ref={panel} tabIndex={-1} onKeyDown={e => {
      if (e.key === "Escape" && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) { e.stopPropagation(); if (settings) setSettings(false); else close(); }
    }} className="min-h-0 min-w-0 flex-1 flex-col text-sm [overflow-wrap:anywhere] [&:not([hidden])]:flex">
      <div ref={results} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 pb-3">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-card py-1">
        <strong className="mr-auto">{brandName || "Your ideas"}</strong>
        {session && session.turnIds.length > 1 ? <select aria-label="Previous rounds" className="max-w-full rounded-form-field bg-form-soft p-2"
          disabled={locked} value={turn?.id ?? ""} onChange={event => { setError(""); void round.read(event.target.value); }}>
          {!turn ? <option value="" disabled>Choose a round</option> : null}
          {session.turnIds.map((id, i) => <option key={id} value={id}>Round {i + 1}{session.marked.some(k => k.startsWith(id + ":")) ? " · Saved" : ""}</option>)}
        </select> : null}
        <Button type="button" variant="ghost" size="sm" aria-expanded={settings} onClick={() => { setSettings(!settings); if (results.current) results.current.scrollTop = 0; }}><Settings2 aria-hidden />Context</Button>
      </div>
      {settings ? <div className="my-2 space-y-3 rounded-form-field bg-form-soft p-3">
        <p>Studio uses your brand profile, reviewed notes and relevant Knowledge, templates and past hooks you can access.</p>
        <label className="block font-medium">Video material
          <select className="fm-field mt-1 w-full min-w-0 max-w-full font-normal" value={focus} disabled={locked} onChange={event => setFocus(event.target.value)}>
            <option value="automatic">Automatic</option>
            <option value="overview">Overview only</option>
            {result.concepts.map((item, index) => <option key={index} value={index}>{item.title}</option>)}
          </select>
        </label>
        {focus === "automatic" ? <p className="text-sm text-form-muted">
          {automatic.conceptIndexes?.length
            ? "Overview and complete concepts with quotes · " + automatic.conceptIndexes.map(i => result.concepts[i].title).join(" · ")
            : "Only the overview has complete supporting quotes."}
        </p> : null}
        {open && visible ? <VoiceInput label="Direction for this brand" placeholder="Who is this for? What can you show?" limit={250} value={context} update={setContext} /> : null}
        {key && context.trim() && context.trim() !== saved ? <Button type="button" size="sm" variant="outline" onClick={() => save(context.trim())}>Remember on this device</Button> : null}
        {saved ? <Button type="button" size="sm" variant="ghost" onClick={() => save("")}>Forget direction</Button> : null}
        {saved ? <p className="text-xs text-form-muted">Saved on this device for your videos in this brand.</p> : null}
        {dismissed.length ? <p>Avoid · {dismissed.join(" · ")}</p> : null}
        {shortlist.length ? <p>Shortlist · {shortlist.join(" · ")}</p> : null}
        {signals.length ? <div>
          <p>Feedback for this brainstorm</p>
          <p className="text-xs text-form-muted">Up to {recentLimit} recent votes guide the next round. Earlier messages stay in the draft.</p>
          {signals.slice().reverse().map(({ id, like }) => {
            const [turnId, index] = id.split(":");
            const label = "Round " + ((session?.turnIds.indexOf(turnId) ?? -1) + 1) + " · Idea " + (Number(index) + 1);
            const title = round.titles.get(id) ?? label;
            return <div key={id} className="flex items-center justify-between gap-2">
              <span>{like ? "Keep" : "Avoid"} · {title}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={"Forget feedback on " + title} disabled={locked}
                onClick={() => round.forget(id)}>Forget</Button>
            </div>;
          })}
        </div> : null}
        <InternetResearchToggle ready={webReady} disabled={locked} checked={web} onChange={setWeb} />
        {turn?.inputs?.context?.length ? <details><summary className="cursor-pointer">What this round used</summary>
          <ul className="list-disc pl-5">{turn.inputs.context.map(line => <li key={line}>{line}</li>)}</ul></details> : null}
        {turn?.memoryLocation ? <div className="space-y-1">
          <p>Review a preference before you save it for your team. A note can have up to {noteLimit} characters.</p>
          <CreatorMemory locationId={round.tenant} locationName={turn.memoryLocation} preferences={preferences} />
        </div> : null}
      </div> : null}
      {!settings && focus === "overview" && automatic.conceptIndexes?.length ? <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Next round uses only the overview.</span>
        <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => setFocus("automatic")}>Include all supported concepts</Button>
      </div> : null}
      {web ? <p>Internet research enabled for this session.</p> : null}
      {turn?.status === "done" && turn.result ? <div key={turn.id} className="space-y-2">
        <p className="whitespace-pre-wrap">{answer.text}</p>
        {ideas.map((idea, i) => {
          const id = turn.id + ":" + i;
          const vote = signals.find(item => item.id === id);
          return <article key={id} className="touch-pan-y border-t border-form-line py-2"
            onPointerDown={e => { if (e.pointerType === "touch" && e.isPrimary && !blocked && !(e.target as Element).closest("button")) {
              swipe.current = { x: e.clientX, y: e.clientY, id, pointer: e.pointerId };
            } }}
            onPointerCancel={() => { swipe.current = null; }}
            onPointerUp={e => {
              const start = swipe.current; swipe.current = null;
              if (start?.id === id && start.pointer === e.pointerId && start.x - e.clientX > 80 && Math.abs(start.y - e.clientY) < 32) { e.preventDefault(); react(i, false); }
            }}>
            <details><summary className="cursor-pointer py-1 font-semibold">{idea.title}</summary>
              <p className="whitespace-pre-wrap py-1">{idea.brief}</p></details>
            <p className="text-form-muted">{idea.text}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <Button type="button" size="sm" disabled={locked} onClick={() => round.choose(i)}>Use idea</Button>
              <Button type="button" variant="ghost" size="icon" aria-pressed={vote?.like === true} className="aria-pressed:bg-form-ink aria-pressed:text-form-canvas" aria-label={"More like " + idea.title} disabled={locked} onClick={() => react(i, true)}><ThumbsUp /></Button>
              <Button type="button" variant="ghost" size="icon" aria-pressed={vote?.like === false} className="aria-pressed:bg-form-ink aria-pressed:text-form-canvas" aria-label={"Reject " + idea.title} disabled={locked} onClick={() => react(i, false)}><ThumbsDown /></Button>
              <Button type="button" variant="ghost" size="icon" aria-pressed={session?.marked.includes(id)} aria-label={"Save for later: " + idea.title}
                disabled={locked} onClick={() => round.toggle(id)}><Bookmark className={session?.marked.includes(id) ? "fill-current" : ""} /></Button>
            </div>
          </article>;
        })}
        {!ideas.length && answer.text && !turn.result.choices.length ? <Button type="button" variant="outline" disabled={locked} onClick={() => round.choose()}>Use reply as brief</Button> : null}
        <div className="flex flex-wrap gap-1">{turn.result.choices.map(choice => <Button key={choice} type="button" className="h-auto whitespace-normal" variant="outline" disabled={locked} onClick={() => answerChoice(choice)}>{choice}</Button>)}</div>
        <A2uiView components={answer.components.filter(c => !ideas.length || c.type !== "cards")} disabled={locked} onSend={answerChoice} />
      </div> : null}
      {busy ? <p role="status" className="my-3">{turn?.status === "running" ? turn.activity.at(-1) || (turn.waiting === "queued" ? "Waiting for your Mac…" : "Developing ideas…") : "Working…"}</p> : null}
      {round.notice ? <p role="status">{round.notice}</p> : null}
      {error || round.error || (!busy && turn?.error) ? <p role="alert" className="my-2 text-destructive">{error || round.error || turn?.error}</p> : null}
      {round.retry ? <Button type="button" disabled={busy} onClick={round.retry}>Retry same request</Button> : null}
      </div>
      <div className="max-h-[42%] shrink-0 overflow-y-auto border-t border-form-line p-3">
        {open && visible ? <VoiceInput label="Feedback" placeholder="A few words are enough. What should change?" limit={feedbackLimit} value={feedback} update={editFeedback} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={blocked} onClick={nextRound}>{turn?.status === "failed" ? "Try again" : "New ideas"}</Button>
          {session && turn ? <a className="text-xs underline" href={"/studio/content/" + session.recordId + "?mode=script&brief=open"}>Open editor</a> : null}
          {(session || round.retry) && !busy ? <Button type="button" variant="ghost" size="sm" onClick={startFresh}>Start fresh</Button> : null}
        </div>
      </div>
    </div>
  </div>;
}
