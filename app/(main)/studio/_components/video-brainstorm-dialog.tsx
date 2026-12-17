"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Settings2, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { brainstormFields, brainstormMessage, roundDirection } from "@/lib/studio/video-brainstorm";
import { brainstormIdeas } from "@/lib/studio/brainstorm-round";
import { parseA2ui } from "@/lib/studio/a2ui";
import {
  videoBriefFits, videoBriefObservation, videoCreationMaterial, videoMaterialRefs, videoMaterialRevision,
  VIDEO_BRIEF_FIELD_LIMITS, VIDEO_BRIEF_TOO_LARGE, type VideoCreationEvidence, type VideoSynthesisRead,
} from "@/lib/studio/video-creation-context";
import { A2uiView } from "./a2ui-view";
import { VoiceInput } from "./voice-input";
import { CreatorMemory } from "./creator-memory";
import { InternetResearchToggle, useInternetResearch } from "./internet-research-toggle";
import { useBrainstormRound } from "./use-brainstorm-round";

export function VideoBrainstorm({ result, evidence, sessionKey, brandScope, brandName, dismissed, shortlist, triggerId, open, onOpen }: {
  result: NonNullable<VideoSynthesisRead["result"]>;
  evidence: { source: { id: string; version: number; title: string }; outlineId: string; findings: Record<string, VideoCreationEvidence> };
  sessionKey?: string; triggerId: string; brandScope?: string; brandName?: string; dismissed: string[]; shortlist: string[];
  open: boolean; onOpen: (open: boolean) => void;
}) {
  const { source } = evidence;
  const round = useBrainstormRound(source, sessionKey);
  const { turn, session } = round;
  const [feedback, setFeedback] = useState("");
  const submitted = useRef<string | null>(null);
  const [focus, setFocus] = useState("overview");
  const [context, setContext] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [signals, setSignals] = useState<{ title: string; like: boolean }[]>([]);
  const [settings, setSettings] = useState(false);
  const [web, setWeb] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const webReady = useInternetResearch(round.tenant, "text", settings || web);
  const busy = preparing || round.busy;
  const starting = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number; index: number } | null>(null);
  const key = brandScope && "studio:brainstorm:direction:" + brandScope;
  useEffect(() => {
    if (!key) return;
    try {
      const current = (localStorage.getItem(key) ?? "").slice(0, 250);
      setContext(current); setSaved(current);
    } catch { /* Continue without browser storage. */ }
  }, [key]);
  function save(next: string) {
    if (!key) return;
    try {
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
      setSaved(next); setContext(next); setError("");
    } catch { setError("This browser cannot save your direction. You can still use it here."); }
  }
  async function generate(message: string, preferences = signals) {
    if (busy || starting.current || round.retry) return;
    const choice = focus === "overview" ? { kind: "overview" as const, index: 0 } : { kind: "concept" as const, index: Number(focus) };
    const material = videoCreationMaterial(result, choice);
    if (!material || videoMaterialRefs(material).some(ref => !evidence.findings[ref])) {
      setError("A quote is missing. Choose another starting point in Context."); setSettings(true); return;
    }
    const creative = brainstormFields(context, "", dismissed, shortlist, brandName);
    creative.direction = roundDirection() + "\n" + creative.direction;
    if (creative.direction.length > VIDEO_BRIEF_FIELD_LIMITS.direction || !videoBriefFits(videoBriefObservation(material, evidence.findings, source, creative))) {
      setError(VIDEO_BRIEF_TOO_LARGE); setSettings(true); return;
    }
    const recent = preferences.map(({ title, like }) => [like ? "Keep" : "Avoid", title]);
    const reminder = "\nRecent preferences (titles only) " + JSON.stringify(recent);
    if (recent.length && message.length + reminder.length <= 2000) message += reminder;
    starting.current = true;
    setPreparing(true); setError("");
    try {
      const revision = await videoMaterialRevision(material, evidence.findings);
      if (!trigger.current?.isConnected) return;
      submitted.current = feedback;
      await round.run(message, { ...choice, outlineId: evidence.outlineId, revision, sourceVersion: source.version, creative }, web);
    } catch { setError("Could not prepare this selection. Try again."); }
    finally { starting.current = false; setPreparing(false); }
  }
  function show() {
    onOpen(true);
    requestAnimationFrame(() => { panel.current?.focus(); panel.current?.scrollIntoView({ block: "nearest" }); });
    if (session) {
      if (!turn) void round.read(session.turnIds[session.turnIds.length - 1]);
    } else void generate(brainstormMessage);
  }
  function close() {
    onOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  useEffect(() => {
    if (turn?.status !== "done" || submitted.current === null) return;
    const sent = submitted.current;
    submitted.current = null;
    setFeedback(value => value === sent ? "" : value);
  }, [turn?.id, turn?.status]);
  const ideas = turn?.result ? brainstormIdeas(turn.result) : [];
  const answer = parseA2ui(turn?.result?.reply ?? "");
  const react = (i: number, like: boolean) => {
    const idea = ideas[i];
    const note = like ? "I like this direction. Give me distinct variations." : "Drop this direction and any rewordings. Try different angles.";
    const preferences = [...signals.filter(item => item.title !== idea.title), {title: idea.title, like}].slice(-4);
    setSignals(preferences);
    const message = [note, idea.brief, feedback.trim()].filter(Boolean).join("\n");
    // All Concept texts fit with feedback. Long optional verification notes stay in the saved turn.
    void generate(message.length <= 2000 ? message : [note, idea.title, idea.text, feedback.trim()].filter(Boolean).join("\n"), preferences);
  };
  return <div className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button id={triggerId} ref={trigger} type="button" className="min-h-11" aria-expanded={open} aria-controls={triggerId + "-panel"}
        onClick={open ? close : show}>{open ? "Hide brainstorm" : session ? "Resume brainstorm" : "Brainstorm with AI"}</Button>
      <span className="text-xs text-form-muted">{open ? "Feedback starts a new round." : "Uses your Mac subscription."}</span>
    </div>
    <div hidden={!open} id={triggerId + "-panel"} ref={panel} tabIndex={-1} onKeyDown={e => {
      if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); if (settings) setSettings(false); else close(); }
    }} className="min-w-0 rounded-form-block border border-form-line p-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">{brandName || "Your ideas"}</strong>
        {session && session.turnIds.length > 1 ? <select aria-label="Previous rounds" className="max-w-full rounded-form-field bg-form-soft p-2"
          disabled={busy} value={turn?.id ?? session.turnIds.at(-1)} onChange={event => void round.read(event.target.value)}>
          {session.turnIds.map((id, i) => <option key={id} value={id}>Round {i + 1}{session.marked.some(k => k.startsWith(id + ":")) ? " · Saved" : ""}</option>)}
        </select> : null}
        <Button type="button" variant="ghost" size="sm" aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 aria-hidden />Context</Button>
      </div>
      {settings ? <div className="my-2 space-y-3 rounded-form-field bg-form-soft p-3">
        <p>Studio uses your brand profile, reviewed notes and relevant Knowledge, templates and past hooks you can access.</p>
        <label className="block font-medium">Video material
          <select className="fm-field mt-1 w-full min-w-0 max-w-full font-normal" value={focus} disabled={busy} onChange={event => setFocus(event.target.value)}>
            <option value="overview">Video overview</option>
            {result.concepts.map((item, index) => <option key={index} value={index}>{item.title}</option>)}
          </select>
        </label>
        <VoiceInput label="Direction for this brand" placeholder="Who is this for? What can you show?" limit={250} value={context} update={setContext} />
        {key && context.trim() && context.trim() !== saved ? <Button type="button" size="sm" variant="outline" onClick={() => save(context.trim())}>Remember on this device</Button> : null}
        {saved ? <Button type="button" size="sm" variant="ghost" onClick={() => save("")}>Forget direction</Button> : null}
        {dismissed.length ? <p>Avoid · {dismissed.join(" · ")}</p> : null}
        {shortlist.length ? <p>Shortlist · {shortlist.join(" · ")}</p> : null}
        {signals.length ? <div>
          <p>Recent feedback in this session</p>
          {signals.map(({ title, like }) => <div key={title} className="flex items-center justify-between gap-2">
            <span>{like ? "Keep" : "Avoid"} · {title}</span>
            <Button type="button" size="sm" variant="ghost" aria-label={"Forget feedback on " + title} disabled={busy}
              onClick={() => setSignals(items => items.filter(item => item.title !== title))}>Forget</Button>
          </div>)}
        </div> : null}
        <InternetResearchToggle ready={webReady} disabled={busy} checked={web} onChange={setWeb} />
        {turn?.inputs?.context?.length ? <details><summary className="cursor-pointer">What this round used</summary>
          <ul className="list-disc pl-5">{turn.inputs.context.map(line => <li key={line}>{line}</li>)}</ul></details> : null}
        {turn?.memoryLocation ? <CreatorMemory locationId={round.tenant} locationName={turn.memoryLocation} /> : null}
      </div> : null}
      {web ? <p>Internet research enabled for this session.</p> : null}
      {turn?.status === "done" && turn.result ? <div key={turn.id} className="space-y-2">
        <p className="whitespace-pre-wrap">{answer.text}</p>
        {ideas.map((idea, i) => {
          const id = turn.id + ":" + i;
          return <article key={id} className="touch-pan-y border-t border-form-line py-2"
            onPointerDown={e => { if (e.pointerType === "touch" && e.isPrimary && !busy) swipe.current = { x: e.clientX, y: e.clientY, index: i }; }}
            onPointerCancel={() => { swipe.current = null; }}
            onPointerUp={e => {
              const start = swipe.current; swipe.current = null;
              if (start?.index === i && start.x - e.clientX > 80 && Math.abs(start.y - e.clientY) < 32) { e.preventDefault(); react(i, false); }
            }}>
            <details><summary className="cursor-pointer py-1 font-semibold">{idea.title}</summary>
              <p className="whitespace-pre-wrap py-1">{idea.brief}</p></details>
            <p className="text-form-muted">{idea.text}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <Button type="button" size="sm" disabled={busy} onClick={() => round.choose(i)}>Use idea</Button>
              <Button type="button" variant="ghost" size="icon" aria-label={"More like " + idea.title} disabled={busy} onClick={() => react(i, true)}><ThumbsUp /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={"Reject " + idea.title} disabled={busy} onClick={() => react(i, false)}><ThumbsDown /></Button>
              <Button type="button" variant="ghost" size="icon" aria-pressed={session?.marked.includes(id)} aria-label={"Save for later: " + idea.title}
                disabled={busy} onClick={() => round.toggle(id)}><Bookmark className={session?.marked.includes(id) ? "fill-current" : ""} /></Button>
            </div>
          </article>;
        })}
        {!ideas.length && answer.text && !turn.result.choices.length ? <Button type="button" variant="outline" disabled={busy} onClick={() => round.choose()}>Use reply as brief</Button> : null}
        <div className="flex flex-wrap gap-1">{turn.result.choices.map(choice => <Button key={choice} type="button" className="h-auto whitespace-normal" variant="outline" disabled={busy} onClick={() => void generate([choice, feedback.trim()].filter(Boolean).join("\n"))}>{choice}</Button>)}</div>
        <A2uiView components={answer.components.filter(c => !ideas.length || c.type !== "cards")} disabled={busy} onSend={message => void generate(message)} />
        {turn.memoryLocation && turn.result.memorySuggestions?.length ? <CreatorMemory locationId={round.tenant} locationName={turn.memoryLocation}
          comment={{ message: turn.message, decisions: turn.result.decisions, brief: turn.inputs.videoBrief, proposed: turn.result.memorySuggestions }} /> : null}
      </div> : null}
      {busy ? <p role="status" className="my-3">{turn?.status === "running" ? turn.activity.at(-1) || (turn.waiting === "queued" ? "Waiting for your Mac…" : "Developing ideas…") : "Working…"}</p> : null}
      {error || round.error || turn?.error ? <p role="alert" className="my-2 text-destructive">{error || round.error || turn?.error}</p> : null}
      {round.retry ? <Button type="button" disabled={busy} onClick={round.retry}>Retry same request</Button> : null}
      <div className="mt-2 border-t border-form-line pt-2">
        <VoiceInput label="Feedback" placeholder="Tell me what to keep, drop or look up…" limit={600} value={feedback} update={setFeedback} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={busy || !!round.retry} onClick={() => void generate(feedback.trim() || "Suggest a new set of distinct ideas using this context.")}>New ideas</Button>
          {session ? <a className="text-xs underline" href={"/studio/content/" + session.recordId + "?mode=script&brief=open"}>Open editor</a> : null}
          {session && !busy ? <Button type="button" variant="ghost" size="sm" onClick={() => { round.reset(); setSignals([]); setWeb(false); setFocus("overview"); setFeedback(""); setContext(saved); setSettings(false); close(); }}>Start fresh</Button> : null}
        </div>
      </div>
    </div>
  </div>;
}
