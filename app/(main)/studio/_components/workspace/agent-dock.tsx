"use client";
import { formButtonClass } from "@/components/form/button";
import { ASK_AI } from "@/lib/branding/ask-ai";
import { useRef } from "react";
import { AssistantOptions } from "../assistant-options";
import { X } from "lucide-react";
import { threadReplyLine, type VideoThreadMessage } from "@/lib/studio/video-assembly-policy";
import { clipLabel, focusedInstruction, suggestedPrompts, type SelectedClip } from "@/lib/studio/workspace/clip-actions";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Video editing in the shared assistant: a persisted thread, a context chip (whole video or the selected clip), and suggested prompts. */
export function AgentDock({ thread, projectKept, busy, selected, onClearSelection, onSend, pending, error, notice, draft, onDraft, onStop, stopping }: {
  thread: VideoThreadMessage[]; projectKept: boolean; busy: boolean; selected: SelectedClip | null; onClearSelection: () => void;
  onSend: (text: string) => void; pending: boolean; error?: string; notice?: string;
  /** The message being written. Held by the workspace so a clip action can start it for the user to finish. */ draft: string; onDraft: (text: string) => void;
  onStop: () => void; stopping: boolean;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = draft, setText = onDraft;
  const disabled = !projectKept || busy || pending;
  const send = (value: string) => { const t = value.trim(); if (disabled || !t) return; onSend(selected ? focusedInstruction(selected, t) : t); setText(""); };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-sm">
      <div className="flex items-center justify-between gap-2"><span className="font-medium">Video edits</span>
        <span className="inline-flex max-w-[70%] items-center gap-1 rounded-full bg-[var(--form-soft)] px-2 py-1 text-xs" title={`What ${ASK_AI} is looking at`}>
          <span className="truncate">{selected ? `Focus: ${clipLabel(selected)}` : "Focus: whole video"}</span>
          {selected ? <button type="button" aria-label="Clear focus" onClick={onClearSelection} className="inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-accent"><X aria-hidden className="h-3 w-3" /></button> : null}</span></div>
      <div className="min-h-24 flex-1 space-y-3 overflow-y-auto">
        {thread.length ? (
          <ol aria-label="Conversation" aria-live="polite" className="space-y-3">{thread.map(m => (
            <li key={m.id} className="space-y-1">
              <p className="rounded-md bg-muted/60 p-2"><span className="text-xs text-muted-foreground">You · {when(m.createdAt)}</span><br />{m.instruction}</p>
              <p className="rounded-lg bg-form-soft p-2"><span className="text-xs text-muted-foreground">{ASK_AI}</span><br />{threadReplyLine(m)}</p>
            </li>))}</ol>
        ) : <p className="text-muted-foreground">{projectKept ? "Ask for a change in plain words. The agent edits the project on your Mac and saves a new version." : "Make a video first. The agent works on the project your Mac keeps."}</p>}
      </div>
      <form onSubmit={e => { e.preventDefault(); send(text); }} className="flex shrink-0 flex-wrap items-center gap-2">
        <label className="block w-full"><span className="sr-only">Message to {ASK_AI}</span>
          <textarea ref={field} data-assistant-field value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (!e.nativeEvent.isComposing && !e.repeat && (e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); send(text); } }} maxLength={900} rows={2} disabled={disabled}
            placeholder={busy ? `${ASK_AI} is working…` : selected ? "What should change about this clip?" : "What should change?"} className="fm-field block w-full" /></label>
        <button type="submit" disabled={disabled || !text.trim()} className={formButtonClass({ variant: "primary" })}>{pending ? "Sending…" : busy ? `${ASK_AI} is working…` : "Send"}</button>
        {busy ? <button type="button" onClick={onStop} disabled={stopping} className={formButtonClass({ variant: "surface", className: "ml-2 text-form-danger" })}>{stopping ? "Stopping…" : "Stop"}</button> : null}
        <AssistantOptions menuRef={menu}>
          <div className="flex flex-wrap gap-2">{suggestedPrompts(Boolean(selected)).map(p =>
            <button key={p} type="button" disabled={disabled || (text + " " + p).length > 900} onClick={() => {
              setText([text, p].filter(Boolean).join(" "));
              if (menu.current) menu.current.open = false;
              field.current?.focus();
            }} className={formButtonClass({ variant: "surface", size: "sm" })}>{p}</button>)}</div>
        </AssistantOptions>
        <p className="text-xs text-muted-foreground">Send saves a new version on your Mac. While it runs, you can stop it.</p>
        {error ? <p role="alert" className="fm-note">{error}</p> : null}
        {notice ? <p role="status" className="text-muted-foreground">{notice}</p> : null}
      </form>
    </div>
  );
}
