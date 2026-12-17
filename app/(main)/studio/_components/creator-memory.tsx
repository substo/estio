"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { AgentDecision } from "@/lib/studio/agent-policy";
import type { VideoBriefFields } from "@/lib/studio/video-creation-context";
import { memoryKinds, memoryLimit, memorySuggestions, noteLimit, type MemoryChange, type MemoryKind,
  type MemoryNote, type MemorySuggestion, type MemoryState } from "@/lib/studio/creator-memory";
import { VoiceInput } from "./voice-input";

type Props = {
  locationId: string; locationName: string;
  /** Only raw text from the creator's own inputs. Never pass a composed agent request here. */
  preferences?: string[];
  comment?: { message: string; decisions: AgentDecision[]; brief?: VideoBriefFields; proposed?: MemorySuggestion[] };
};

export function CreatorMemory(props: Props) {
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant={props.comment ? "ghost" : "outline"}
        className={props.comment ? "h-auto min-h-9 px-0 text-xs text-form-muted" : ""}>
        {props.preferences?.length ? "Review preferences for team" : props.comment?.proposed?.length ? "Review suggested notes" : props.comment ? "Remember for future chats" : "Manage memory"}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-auto rounded-form-dialog [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>Studio memory for {props.locationName}</DialogTitle>
        <DialogDescription>Save only what your team can use in future creative chats. The selected AI can read saved notes. This does not publish anything.</DialogDescription>
      </DialogHeader>
      <MemoryEditor key={props.locationId} {...props} />
    </DialogContent>
  </Dialog>;
}

const endpoint = "/studio/assistant/memory/api";
function MemoryEditor({ locationId, comment, preferences }: Props) {
  const suggestions = comment ? memorySuggestions(comment.message, comment.decisions, comment.brief, comment.proposed) :
    (preferences ?? []).map(text => ({ kind: "preference" as const, text })).filter(item => item.text.length <= noteLimit);
  const [state, setState] = useState<MemoryState>();
  const [id, setId] = useState<string | null>(null);
  const [kind, setKind] = useState<MemoryKind>("purpose");
  const [text, setText] = useState("");
  const [forget, setForget] = useState<string>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const [conflict, setConflict] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  // Focus the newly mounted editor in this commit. A later animation frame can
  // steal focus after the user has already moved to Save with the keyboard.
  useLayoutEffect(() => {
    if (focusRequest) field.current?.querySelector("textarea")?.focus();
  }, [focusRequest]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    fetch(endpoint, { headers: { "X-Studio-Tenant": locationId }, cache: "no-store", signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!signal.aborted) setState(data);
      }).catch(() => { if (!signal.aborted) setError("Could not load notes. Check your admin access and selected workspace."); });
    return () => controller.abort();
  }, [locationId, reload]);

  function select(note?: Pick<MemoryNote, "kind" | "text"> & { id?: string }) {
    setId(note?.id ?? null);
    setKind(note?.kind ?? "purpose");
    setText(note?.text ?? "");
    setForget(undefined);
    setStatus("");
    setError("");
    if (note) setFocusRequest(n => n + 1);
  }
  async function change(command: MemoryChange) {
    if (pending || conflict) return;
    setPending(true);
    setStatus("");
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "X-Studio-Tenant": locationId, "Content-Type": "application/json" },
        body: JSON.stringify(command) });
      const data = await response.json();
      if (!response.ok) {
        setConflict(response.status === 409);
        setError(data.error || "Could not change Studio memory.");
        return;
      }
      setState(data);
      setForget(undefined);
      if (command.action === "save" || command.id === id) select();
      setStatus(command.action === "save" ? "Saved for future chats." : "Forgotten. Earlier messages stay unchanged.");
    } catch {
      setConflict(true);
      setError("Could not confirm the change. Check the latest notes.");
    } finally { setPending(false); }
  }
  const full = state && state.notes.length >= memoryLimit && !id;
  return <div className="min-w-0 space-y-3 text-sm">
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    {conflict || (!state && error) ? <Button type="button" variant="outline" onClick={() => {
      setState(undefined); setId(null); setForget(undefined); setConflict(false); setReload(v => v + 1);
    }}>Load latest notes</Button> : null}
    {!state && !error ? <p role="status">Loading notes…</p> : null}
    {state ? <fieldset disabled={pending || conflict} className="min-w-0 space-y-3">
      {suggestions.length && !id ? <div className="space-y-1">
        <p className="font-medium">{preferences ? "Your words" : "From your message"}</p>
        {suggestions.map(item => <button key={item.text} className="block min-h-10 w-full rounded-lg bg-form-soft p-2 text-left" type="button"
          onClick={() => select(item)}><span className="block text-xs text-form-muted">{memoryKinds[item.kind]}</span>“{item.text}”</button>)}
        <p className="text-xs text-form-muted">Choose a phrase to edit or write your own note.</p>
      </div> : null}
      <label className="block font-medium">Type of note
        <select className="fm-field mt-1 w-full font-normal" value={kind} onChange={event => setKind(event.target.value as MemoryKind)}>
          {Object.entries(memoryKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div ref={field}><VoiceInput key={id ?? "new"} label={id ? "Edit note" : "New note"} value={text} limit={noteLimit}
        placeholder="One detail that should guide future work" update={setText} /></div>
      {full ? <p>Edit or forget a note to make room.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={!text.trim() || full} onClick={() => void change({ action: "save", id, version: state.version, kind, text: text.trim().replace(/\s+/g, " ") })}>
          {id ? "Save changes" : "Save for team"}
        </Button>
        {id ? <Button type="button" variant="ghost" onClick={() => select()}>Cancel edit</Button> : null}
        <span className="text-xs text-form-muted">{text.length}/{noteLimit}</span>
      </div>
      <p role="status">{pending ? "Saving…" : status}</p>
      <h3 className="font-semibold">Saved notes ({state.notes.length}/{memoryLimit})</h3>
      {!state.notes.length ? <p>No saved notes yet.</p> : null}
      {state.notes.map(note => <div key={note.id} className="border-t pt-2">
        <p className="text-xs text-form-muted">{memoryKinds[note.kind]}</p>
        <p>{note.text}</p>
        {forget === note.id ? <>
          <p>Forget this note for future chats?</p>
          <Button type="button" variant="outline" onClick={() => void change({ action: "forget", id: note.id, version: state.version })}>Confirm forget</Button>
          <Button type="button" variant="ghost" onClick={() => setForget(undefined)}>Cancel</Button>
        </> : <>
          <Button type="button" size="sm" variant="ghost" onClick={() => select(note)}>Edit</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setForget(note.id)}>Forget</Button>
        </>}
      </div>)}
    </fieldset> : null}
  </div>;
}
