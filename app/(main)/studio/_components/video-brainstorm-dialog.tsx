"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { brainstormFields } from "@/lib/studio/video-brainstorm";
import {
  videoBriefFits, videoBriefObservation, videoCreationMaterial, videoMaterialRefs, videoMaterialRevision,
  VIDEO_BRIEF_FIELD_LIMITS, VIDEO_BRIEF_TOO_LARGE, type VideoCreationEvidence, type VideoSynthesisRead,
} from "@/lib/studio/video-creation-context";
import { useOptionalKnowledgeChatPanel } from "./knowledge-chat-panel";
import { useOptionalSourceWorkspace } from "./source-workspace";
import { useDictation } from "./use-dictation";

function VoiceInput({ label, placeholder, limit, value, update }: {
  label: string; placeholder: string; limit: number; value: string; update: (next: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation(heard => {
    if (!field.current) return;
    const current = field.current.value;
    update([current.trimEnd(), heard].filter(Boolean).join(" ").slice(0, limit));
  });
  return <div className="space-y-1">
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1 text-sm">
        <label className="font-medium" htmlFor={id}>{label}</label>
        <textarea id={id} className="fm-field mt-1 !min-h-0 w-full font-normal" ref={field} rows={2} placeholder={placeholder}
          maxLength={limit} value={value} onChange={event => update(event.target.value)} />
      </div>
      {voice.supported ? <Button type="button" className="size-11 shrink-0" variant="outline" aria-pressed={voice.listening}
        aria-label={voice.listening ? "Stop dictation" : "Dictate " + label} onClick={voice.toggle}>
        {voice.listening ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
      </Button> : null}
    </div>
    <p role="status" className="text-xs text-form-muted">{voice.listening ? "Listening…" : voice.note ||
      (!voice.supported ? "Type or use your keyboard’s microphone." : "")}</p>
  </div>;
}

export function VideoBrainstormDialog({ result, evidence, scope, brandScope, brandName, dismissed, shortlist, triggerId }: {
  result: NonNullable<VideoSynthesisRead["result"]>;
  evidence: { source?: { id: string; version: number; title: string }; outlineId: string; findings: Record<string, VideoCreationEvidence> };
  scope: string; triggerId: string; brandScope?: string; brandName?: string; dismissed: string[]; shortlist: string[];
}) {
  const workspace = useOptionalSourceWorkspace();
  const panel = useOptionalKnowledgeChatPanel();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [focus, setFocus] = useState("overview");
  const [context, setContext] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef(false);
  const key = brandScope && "studio:brainstorm:direction:" + brandScope;
  useEffect(() => {
    if (!key) return;
    try {
      const current = (localStorage.getItem(key) ?? "").slice(0, 250);
      setContext(current);
      setSaved(current);
    } catch { /* Continue without browser storage. */ }
  }, [key]);
  const source = evidence.source;
  if (!workspace || !panel || !source) return null;
  function save(next: string) {
    if (!key) return;
    try {
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
      setSaved(next);
      setContext(next);
      setError("");
    } catch { setError("This browser cannot save your direction. You can still use it here."); }
  }
  async function prepare() {
    if (!source || !workspace || busy) return;
    const choice = focus === "overview" ? { kind: "overview" as const, index: 0 } : { kind: "concept" as const, index: Number(focus) };
    const material = videoCreationMaterial(result, choice);
    if (!material || videoMaterialRefs(material).some(ref => !evidence.findings[ref])) {
      setError("A quote is missing. Choose another starting point.");
      return;
    }
    const creative = brainstormFields(context, feedback, dismissed, shortlist, brandName);
    if (creative.direction.length > VIDEO_BRIEF_FIELD_LIMITS.direction || !videoBriefFits(videoBriefObservation(material, evidence.findings, source, creative))) {
      setError(VIDEO_BRIEF_TOO_LARGE);
      return;
    }
    setBusy(true);
    try {
      const revision = await videoMaterialRevision(material, evidence.findings);
      if (!trigger.current?.isConnected) return;
      workspace.setVideoBrief({ scope, title: material.title, sourceId: source.id, brainstorm: true,
        command: { ...choice, outlineId: evidence.outlineId, revision, sourceVersion: source.version, creative } });
      handoff.current = true;
      setOpen(false);
    } catch { setError("Studio could not prepare these ideas. Try again."); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!busy) { setOpen(next); setError(""); } }}>
    <DialogTrigger asChild>
      <Button id={triggerId} ref={trigger} type="button" size="sm" className="min-h-11">Brainstorm with Ask AI</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-auto rounded-form-dialog [overflow-wrap:anywhere]"
      onCloseAutoFocus={event => {
        if (!handoff.current) return;
        handoff.current = false;
        event.preventDefault();
        workspace.changeCreating(true);
        requestAnimationFrame(() => panel.show(trigger.current ?? undefined));
      }}>
      <DialogHeader>
        <DialogTitle>New ideas for {brandName || "my brand"}</DialogTitle>
        <DialogDescription>Ask AI uses this video and your saved brand profile, including your offer, audience and voice when available. Add anything missing below.</DialogDescription>
      </DialogHeader>
      <label className="min-w-0 text-sm font-medium">Start with
        <select className="fm-field mt-1 w-full min-w-0 max-w-full font-normal" value={focus} onChange={event => setFocus(event.target.value)}>
          <option value="overview">Video overview</option>
          {result.concepts.map((item, index) => <option key={index} value={index}>{item.title}</option>)}
        </select>
      </label>
      <div>
        <VoiceInput label="What should we promote?" placeholder="Your product, audience or a feature to show" limit={VIDEO_BRIEF_FIELD_LIMITS.example} value={context} update={setContext} />
        {key ? <div className="flex flex-wrap items-center gap-2 text-xs text-form-muted">
          {saved ? <span>Saved for this brand in this browser.</span> : null}
          {context.trim() && context.trim() !== saved ? <Button type="button" size="sm" variant="ghost" onClick={() => save(context.trim())}>
            {saved ? "Update saved direction" : "Remember for this brand in this browser"}
          </Button> : null}
          {saved ? <Button type="button" size="sm" variant="ghost" onClick={() => save("")}>Forget direction</Button> : null}
        </div> : null}
      </div>
      {dismissed.length ? <p className="text-sm"><strong>Avoid</strong> · {dismissed.join(" · ")}</p> : null}
      {shortlist.length ? <p className="text-sm"><strong>Shortlist</strong> · {shortlist.join(" · ")}</p> : null}
      <VoiceInput label="What would you change?" placeholder="Tell us why an idea missed, or suggest another direction." limit={600} value={feedback} update={setFeedback} />
      <p className="text-sm text-form-muted">Review your brief in the video chat. Only Send starts the AI request.</p>
      {workspace.videoBrief ? <p className="text-sm">This replaces the attached brief. Your draft message stays in the chat.</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="button" disabled={busy} onClick={() => void prepare()}>{workspace.videoBrief ? "Replace brief in Ask AI" : "Continue in Ask AI"}</Button>
    </DialogContent>
  </Dialog>;
}
