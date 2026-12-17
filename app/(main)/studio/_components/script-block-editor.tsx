"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, GripVertical, Lightbulb, Loader2, Plus, Redo2, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { scriptEditRequest } from "@/lib/studio/script-edit-request";
import { SCRIPT_BRIEF_LIMIT } from "@/lib/studio/script-brief-edit-policy";
import { FormButton } from "@/components/form/button";
import { autosaveBriefAction, autosaveScriptAction, regenerateBlockAudioAction, type AutosaveResult } from "../(tenant)/content/actions";
import {
  BLOCK_LABELS, MAX_BLOCKS, blockAudioStatus, blocksDoc, blocksToScript, insertBlockAfter, makeBlockId, moveBlockTo, narrationBlocks, removeBlock, setBlockAudio, setBlockSpeaker, setBlockText, setBlockType, splitBlock,
  type BlockAudio, type BlockType, type ScriptBlock,
} from "@/lib/studio/script-blocks";
import { SourceQuoteDialog } from "./source-quote-dialog";
import { MAX_SOURCE_QUOTES, readSourceQuoteCue, sourceQuoteCue, type SourceClipReference } from "@/lib/studio/script-source-quotes";
import { ScriptReadingDialog } from "./script-reading-dialog";
import { MAX_SCRIPT_SPEAKER } from "@/lib/studio/script-speakers";
import type { AgentSelection } from "@/lib/studio/agent-policy";
import type { RegenerateResult } from "@/lib/studio/script-audio";
import { providerLabels, type VoiceRow } from "@/lib/studio/voices/policy";

const TYPES = ["narration", "heading", "visual", "break"] as const satisfies readonly BlockType[];
const btn = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";
const placeholders: Record<BlockType, string> = { narration: "What you say out loud…", heading: "Section title", visual: "What the viewer sees (b-roll, screen, on-screen text)", break: "" };
type Save = "saved" | "unsaved" | "saving" | "error";

/** Notion-style script editor. Blocks autosave through the version-fenced record save; the plain `script` is derived from them on the server. Every drag has a button and keyboard equivalent. */
export function ScriptBlockEditor({ locationId, recordId, version, appliedVersion, initialBlocks, voices, initialVoiceId, archived, onVersion, initialBrief = "", briefOpen, onWriteScript, onScriptChange, onSaveState, onAskAboutBlock, savedScript, quoteMedia = [], clipReference }: {
  locationId: string; recordId: string; version: number; appliedVersion?: number; initialBlocks: ScriptBlock[]; voices: readonly VoiceRow[]; initialVoiceId: string; archived: boolean;
  onVersion: (version: number, savedHere?: boolean) => void; initialBrief?: string; briefOpen?: boolean;
  onWriteScript?: (brief: string, origin: HTMLElement) => void;
  onScriptChange?: (hasScript: boolean) => void;
  onSaveState?: (saved: boolean, scriptChanged: boolean) => void;
  savedScript: string;
  clipReference?: SourceClipReference | null;
  quoteMedia?: readonly { id: string; name: string }[];
  onAskAboutBlock?: (selection: AgentSelection, label: string, origin: HTMLElement, prompt: string, version: number) => void;
}) {
  const router = useRouter();
  const [brief, setBrief] = useState(initialBrief);
  const draftBrief = useRef(initialBrief), savedBrief = useRef(initialBrief);
  const [expanded, setExpanded] = useState(Boolean(briefOpen || (!savedScript && initialBrief)));
  const [starting, setStarting] = useState(false);
  const [selected, setSelected] = useState<{ id: string; from: number; to: number } | null>(null);
  // Keep the first textarea mounted through the first keystroke, paste or IME
  // composition. The empty view itself is never written to the record.
  const [starter] = useState<ScriptBlock>(() => ({ id: makeBlockId(), text: "", type: "narration" }));
  const [blocks, setBlocks] = useState(initialBlocks);
  const [voiceOverride, setVoiceOverride] = useState(initialVoiceId);
  const [save, setSave] = useState<Save>("saved");
  const [saveError, setSaveError] = useState("");
  const [focusError, setFocusError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);     // block id, "all", or null while generating audio
  const [audioMessage, setAudioMessage] = useState("");
  const [slashFor, setSlashFor] = useState<string | null>(null);
  const [quoteDialog, setQuoteDialog] = useState<{ block?: ScriptBlock; reference?: SourceClipReference } | null>(null);
  const handledReference = useRef<string | null>(null);
  useEffect(() => {
    if (archived || !clipReference) { handledReference.current = null; return; }
    if (handledReference.current === clipReference.key) return;
    handledReference.current = clipReference.key;
    setQuoteDialog({ reference: clipReference });
  }, [archived, clipReference]);
  function closeQuote() {
    setQuoteDialog(null);
    if (quoteDialog?.reference) {
      const url = new URL(window.location.href);
      for (const field of ["clipTurn", "clipProposal", "clipSource", "clipItem"]) url.searchParams.delete(field);
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }
    requestAnimationFrame(() => quoteTrigger.current?.focus());
  }
  const quoteTrigger = useRef<HTMLButtonElement | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const pointer = useRef<{ pointerId: number; id: string; blocks: ScriptBlock[] } | null>(null);
  const [moveNotice, setMoveNotice] = useState("");
  const past = useRef<ScriptBlock[][]>([]), future = useRef<ScriptBlock[][]>([]), lastPush = useRef({ key: "", at: 0 });
  const blocksRef = useRef(blocks), voiceRef = useRef(voiceOverride);
  const versionRef = useRef(version), lastSaved = useRef(JSON.stringify(blocksDoc(initialBlocks)) + "\n" + initialVoiceId);
  const chain = useRef<Promise<unknown>>(Promise.resolve()), conflict = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fields = useRef(new Map<string, HTMLTextAreaElement | HTMLElement>()), focusNext = useRef<{ id: string; caret?: number } | null>(null);
  const serverScript = useRef(savedScript);
  useEffect(() => {
    if (version <= versionRef.current) return;
    const appliedHere = version === appliedVersion;
    if (!appliedHere && initialBrief !== savedBrief.current) {
      if (draftBrief.current !== savedBrief.current) {
        conflict.current = true;
        setSave("error");
        setSaveError("Your brief changed elsewhere. Copy your edits before reloading.");
        return;
      }
      draftBrief.current = savedBrief.current = initialBrief;
      setBrief(initialBrief);
      if (initialBrief) setExpanded(true);
    }
    if (savedScript !== serverScript.current || (!appliedHere && initialVoiceId !== voiceRef.current)) {
      if (`${JSON.stringify(blocksDoc(blocksRef.current))}\n${voiceRef.current}` !== lastSaved.current) {
        conflict.current = true;
        setSave("error");
        setSaveError("This piece changed while you were editing. Your edits are still here; reload the latest piece and review before saving.");
        return;
      }
      const previous = blocksRef.current;
      serverScript.current = savedScript;
      blocksRef.current = initialBlocks;
      if (!appliedHere) voiceRef.current = initialVoiceId;
      lastSaved.current = `${JSON.stringify(blocksDoc(initialBlocks))}\n${voiceRef.current}`;
      past.current = appliedHere ? [...past.current.slice(-99), previous] : [];
      future.current = [];
      lastPush.current = { key: "", at: 0 };
      setSelected(null); setSlashFor(null); setFocusError("");
      setBlocks(initialBlocks); setVoiceOverride(voiceRef.current); setSave("saved"); setSaveError("");
    }
    versionRef.current = version;
    onVersion(version, false);
  }, [appliedVersion, initialBrief, initialBlocks, initialVoiceId, onVersion, savedScript, version]);

  const effectiveVoice = voices.find(v => v.id === voiceOverride) ?? voices.find(v => v.isDefault) ?? voices[0] ?? null;
  const hosted = Boolean(effectiveVoice && effectiveVoice.provider !== "local");
  const json = JSON.stringify(blocksDoc(blocks));

  useEffect(() => {
    const changed = `${json}\n${voiceOverride}` !== lastSaved.current;
    onSaveState?.(save === "saved" && !busy && brief === savedBrief.current && !changed,
      changed && blocksToScript(blocks) !== serverScript.current);
  }, [save, busy, brief, json, blocks, voiceOverride, onSaveState]);

  // ---- saving: one request at a time, always with the newest version. A stale version is refused by the database and never overwritten. ----
  const persisted = useRef(false); // legacy scripts get fresh block ids on every server read until the blocks are saved once
  const persist = useCallback((force = false): Promise<boolean> => {
    chain.current = chain.current.then(async () => {
      if (conflict.current) return false;
      const requestedBrief = draftBrief.current;
      if (requestedBrief !== savedBrief.current) {
        setSave("saving");
        const result: AutosaveResult = await autosaveBriefAction(locationId, recordId, versionRef.current, requestedBrief)
          .catch(() => ({ ok: false as const, error: "Could not reach Studio. Your brief is still here." }));
        if (!result.ok) {
          if (result.conflict) conflict.current = true;
          setSave("error"); setSaveError(result.error);
          return false;
        }
        versionRef.current = result.version;
        savedBrief.current = requestedBrief;
        onVersion(result.version);
      }
      const currentBlocks = blocksRef.current;
      const payload = JSON.stringify(blocksDoc(currentBlocks)), voice = voiceRef.current, key = `${payload}\n${voice}`;
      if (key === lastSaved.current && !(force && !persisted.current)) { setSave(draftBrief.current === savedBrief.current ? "saved" : "unsaved"); setSaveError(""); return true; }
      setSave("saving");
      const result: AutosaveResult = await autosaveScriptAction(locationId, recordId, versionRef.current, payload, voice).catch(() => ({ ok: false as const, error: "Could not reach Studio. Your edits are still here; retrying." }));
      if (result.ok) {
        const nextScript = blocksToScript(currentBlocks);
        if (nextScript !== serverScript.current) onScriptChange?.(!!nextScript);
        versionRef.current = result.version; serverScript.current = nextScript; lastSaved.current = key; persisted.current = true; onVersion(result.version);
        const stillDirty = draftBrief.current !== savedBrief.current || `${JSON.stringify(blocksDoc(blocksRef.current))}\n${voiceRef.current}` !== key;
        setSave(stillDirty ? "unsaved" : "saved"); setSaveError(""); return true;
      }
      if (result.conflict) conflict.current = true;
      setSave("error"); setSaveError(result.error); return false;
    });
    return chain.current as Promise<boolean>;
  }, [locationId, recordId, onVersion, onScriptChange]);

  useEffect(() => {
    if (archived || conflict.current) return;
    if (brief === savedBrief.current && `${json}\n${voiceOverride}` === lastSaved.current) {
      setSave(previous => previous === "unsaved" ? "saved" : previous);
      return;
    }
    setSave(s => s === "saving" ? s : "unsaved");
  }, [brief, json, voiceOverride, archived]);
  // An undo can restore the old saved text while a newer save is in flight.
  // Schedule again when its acknowledgement leaves the editor dirty.
  useEffect(() => {
    if (save !== "unsaved" || archived || conflict.current) return;
    timer.current = setTimeout(() => { void persist(); }, 1200);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [save, brief, json, voiceOverride, archived, persist]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (draftBrief.current !== savedBrief.current || `${JSON.stringify(blocksDoc(blocksRef.current))}\n${voiceRef.current}` !== lastSaved.current) e.preventDefault(); }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, []);
  // A save that failed (offline, a blip) tries again on its own; a conflict never does.
  useEffect(() => { if (save !== "error" || conflict.current) return; const t = setTimeout(() => { void persist(); }, 6000); return () => clearTimeout(t); }, [save, persist]);

  // ---- editing: every change goes through commit() so undo sees it ----
  const commit = (next: ScriptBlock[], coalesce?: string) => {
    if (archived) return;
    setSelected(null); setFocusError("");
    const now = Date.now();
    if (!(coalesce && lastPush.current.key === coalesce && now - lastPush.current.at < 1200)) { past.current = [...past.current.slice(-99), blocksRef.current]; }
    lastPush.current = { key: coalesce ?? "", at: now }; future.current = [];
    blocksRef.current = next; setBlocks(next);
  };
  const undo = () => { if (archived) return; setSlashFor(null); setSelected(null); const prev = past.current.pop(); if (!prev) return; future.current.push(blocksRef.current); lastPush.current = { key: "", at: 0 }; blocksRef.current = prev; setBlocks(prev); };
  const redo = () => { if (archived) return; setSlashFor(null); setSelected(null); const next = future.current.pop(); if (!next) return; past.current.push(blocksRef.current); blocksRef.current = next; setBlocks(next); };
  useEffect(() => { const f = focusNext.current; if (!f) return; focusNext.current = null; const el = fields.current.get(f.id); if (el) { el.focus(); if (f.caret !== undefined && el instanceof HTMLTextAreaElement) el.setSelectionRange(f.caret, f.caret); } });

  const addAfter = (afterId: string | null, type: BlockType) => { const id = makeBlockId(); focusNext.current = { id }; commit(insertBlockAfter(blocksRef.current, afterId, type, id)); };
  const reorder = (id: string, index: number, handle?: HTMLButtonElement) => {
    const current = blocksRef.current;
    const from = current.findIndex(block => block.id === id);
    if (archived || from < 0 || from === index || !current[index]) return;
    if (handle) requestAnimationFrame(() => handle.focus());
    else focusNext.current = { id };
    commit(moveBlockTo(current, id, index));
    setMoveNotice(`Moved ${BLOCK_LABELS[current[from].type]} to position ${index + 1} of ${current.length}.`);
  };
  const cancelDrag = () => { pointer.current = null; setDragId(null); setOverId(null); };
  const pointerTarget = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = pointer.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.blocks !== blocksRef.current) return null;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-script-block]");
    return row && row.parentElement === event.currentTarget.closest("ol") ? drag.blocks[Number(row.dataset.scriptBlock)]?.id : null;
  };
  const changeType = (id: string, type: BlockType) => { focusNext.current = { id }; setSlashFor(null); commit(setBlockType(blocksRef.current, id, type)); };

  const onKey = (event: React.KeyboardEvent<HTMLTextAreaElement>, block: ScriptBlock, index: number) => {
    const el = event.currentTarget;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (slashFor === block.id) { const first = slashOptions(block.text)[0]; if (first) { commit(setBlockText(setBlockType(blocksRef.current, block.id, first), block.id, ""), "slash"); setSlashFor(null); focusNext.current = { id: block.id }; } return; }
      if (blocksRef.current.length >= MAX_BLOCKS) { setFocusError("This script has reached the block limit."); return; }
      const id = makeBlockId(); focusNext.current = { id, caret: 0 };
      const current = blocksRef.current.length ? blocksRef.current : [starter];
      const input = el.selectionStart === el.selectionEnd ? current :
        setBlockText(current, block.id, block.text.slice(0, el.selectionStart) + block.text.slice(el.selectionEnd));
      commit(splitBlock(input, block.id, el.selectionStart, id)); return;
    }
    if (event.key === "Backspace" && block.text === "" && index > 0) { event.preventDefault(); const prev = blocksRef.current[index - 1]; focusNext.current = { id: prev.id, caret: prev.text.length }; commit(removeBlock(blocksRef.current, block.id)); return; }
    if (event.key === "Escape") setSlashFor(null);
  };
  const slashOptions = (text: string) => TYPES.filter(t => BLOCK_LABELS[t].toLowerCase().startsWith(text.slice(1).toLowerCase()) || t.startsWith(text.slice(1).toLowerCase()));
  const onText = (block: ScriptBlock, text: string) => { setSlashFor(/^\/[a-z ]*$/i.test(text) ? block.id : null); commit(setBlockText(blocksRef.current.length ? blocksRef.current : [starter], block.id, text), `text:${block.id}`); };

  // ---- audio ----
  const regenerate = async (only: string[] | null, label: string) => {
    if (!hosted || busy) return;
    setBusy(label); setAudioMessage("");
    if (timer.current) clearTimeout(timer.current);
    const ok = await persist(true);
    if (!ok) { setBusy(null); setAudioMessage("Save the script first: it could not be saved yet."); return; }
    const snapshot = blocksRef.current;
    const result: RegenerateResult = await regenerateBlockAudioAction(locationId, recordId, versionRef.current, only).catch(() => ({ ok: false as const, error: "Could not reach Studio. Try again." }));
    const audio: Record<string, BlockAudio> = result.audio ?? {};
    if (Object.keys(audio).length || result.ok) {
      const apply = (list: ScriptBlock[]) => Object.entries(audio).reduce((acc, [id, a]) => setBlockAudio(acc, id, a), list);
      const merged = apply(snapshot);
      if (result.version) { versionRef.current = result.version; onVersion(result.version); }
      lastSaved.current = `${JSON.stringify(blocksDoc(merged))}\n${voiceRef.current}`;
      blocksRef.current = apply(blocksRef.current); setBlocks(blocksRef.current);
    }
    setAudioMessage(result.ok ? (result.rendered ? `Audio ready for ${result.rendered} block${result.rendered === 1 ? "" : "s"}.` : "Everything is already up to date.") : result.error);
    setBusy(null);
  };
  const stale = narrationBlocks(blocks).filter(b => blockAudioStatus(b, effectiveVoice?.id ?? null) !== "fresh");

  const write = async (origin: HTMLElement) => {
    if (!onWriteScript || !draftBrief.current.trim() || starting || archived) return;
    setStarting(true);
    try {
      const before = blocksRef.current, beforeBrief = draftBrief.current;
      if (!await persist()) return;
      if (before !== blocksRef.current || beforeBrief !== draftBrief.current || savedBrief.current !== draftBrief.current || `${JSON.stringify(blocksDoc(blocksRef.current))}\n${voiceRef.current}` !== lastSaved.current) {
        setFocusError("Your draft changed while saving. Review your edits and select Write script again.");
        return;
      }
      setFocusError("");
      onWriteScript(savedBrief.current, origin);
    } finally { setStarting(false); }
  };
  const suggest = async (index: number, origin: HTMLElement, range?: { from: number; to: number }) => {
    if (!onAskAboutBlock || starting || archived || busy) return;
    const before = blocksRef.current, beforeBrief = draftBrief.current;
    setStarting(true);
    setFocusError("");
    try {
      if (!await persist()) return;
      if (before !== blocksRef.current || beforeBrief !== draftBrief.current || beforeBrief !== savedBrief.current) {
        setFocusError("Your script or brief changed while saving. Select the text again.");
        return;
      }
      const request = scriptEditRequest(before, index, serverScript.current, beforeBrief, range);
      if (!request) {
        setFocusError("Select up to 1,800 characters that match the saved text in one block.");
        return;
      }
      onAskAboutBlock(request.selection, request.label, origin, request.message, versionRef.current);
    } finally { setStarting(false); }
  };

  const statusLabel = save === "saving" ? "Saving…" : save === "unsaved" ? "Unsaved changes" : save === "error" ? "Not saved" : "All changes saved";
  return (
    <section aria-label="Script editor" className="space-y-4" onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && event.currentTarget.contains(event.target as Node) && !(event.target instanceof HTMLTextAreaElement)) { event.preventDefault(); if (event.shiftKey) redo(); else undo(); } }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FormButton type="button" aria-expanded={expanded} aria-controls={`brief-${recordId}`} variant="surface"
          onClick={() => setExpanded(!expanded)}>{expanded ? "Hide brief" : brief ? "Edit brief" : "Add brief"}</FormButton>
        <div className="flex flex-wrap items-center gap-2">
          <ScriptReadingDialog blocks={blocks} />
          <span role="status" aria-live="polite" className={`text-xs ${save === "error" ? "text-destructive" : "text-muted-foreground"}`}>{statusLabel}</span>
          <button type="button" className={btn} onClick={undo} aria-label="Undo" disabled={archived || !past.current.length}><Undo2 aria-hidden className="size-4" /></button>
          <button type="button" className={btn} onClick={redo} aria-label="Redo" disabled={archived || !future.current.length}><Redo2 aria-hidden className="size-4" /></button>
        </div>
      </div>
      <div id={`brief-${recordId}`} hidden={!expanded} className="space-y-3">
        <label className="grid gap-2 text-sm font-medium">Script brief
          <textarea value={brief} readOnly={archived || !onWriteScript} rows={Math.min(14, Math.max(4, brief.split("\n").length + 1))}
            className="min-h-28 w-full min-w-0 resize-y rounded-xl border bg-background p-3 text-base font-normal leading-relaxed focus-visible:outline-ring"
            maxLength={SCRIPT_BRIEF_LIMIT} placeholder="Who is this for? Describe what to show and what the viewer should learn."
            onChange={event => { draftBrief.current = event.target.value; setBrief(event.target.value); }} />
        </label>
        {onWriteScript && !archived ? <div className="flex flex-wrap items-center gap-2">
          <FormButton variant="primary" loading={starting} disabled={!brief.trim() || !!busy} onClick={event => void write(event.currentTarget)}>Write script</FormButton>
          <span className="fm-meta">Uses your Mac subscription. Review the suggestion before applying it.</span>
        </div> : <p className="fm-meta">This brief is read-only.</p>}
      </div>
      {save === "error" || focusError ? <p role="alert" className="text-sm text-destructive">{saveError || focusError}</p> : null}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Script</h2>
        <details className="min-w-0 max-w-full">
          <summary className="cursor-pointer py-2 text-sm text-muted-foreground">Voice settings</summary>
          {voices.length ? <label className="block text-sm font-medium">Voice for this piece
            <select value={voiceOverride} onChange={event => { voiceRef.current = event.target.value; setVoiceOverride(voiceRef.current); }} disabled={archived} className="mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-md border bg-background px-3 text-sm">
              <option value="">Location default{voices.find(v => v.isDefault) ? ` (${voices.find(v => v.isDefault)!.name})` : voices[0] ? ` (${voices[0].name})` : ""}</option>
              {voices.map(v => <option key={v.id} value={v.id}>{v.name} · {providerLabels[v.provider]}</option>)}
            </select></label>
            : <p className="text-sm text-muted-foreground">No voices yet. <Link className="text-primary hover:underline" href="/settings/voices?from=studio">Set up voices</Link> to hear your narration.</p>}
          {effectiveVoice && !hosted ? <p className="text-xs text-muted-foreground">This voice runs on this Mac. Its audio is made when you make the video.</p> : null}
        </details>
      </div>
      <span className="sr-only" role="status">{moveNotice}</span>
      <ol className="space-y-2" aria-label="Script blocks">
        {(blocks.length ? blocks : [starter]).map((block, index) => {
          const empty = !blocks.length;
          const status = blockAudioStatus(block, effectiveVoice?.id ?? null);
          const sourceQuote = block.type === "visual" ? readSourceQuoteCue(block.text) : null;
          const isBreak = block.type === "break";
          // The nth spoken block is the nth line of the transcript, so the transcript can jump here.
          const spoken = narrationBlocks(blocks).findIndex(b => b.id === block.id);
          return (
            <li key={block.id} data-script-block={index}
              onKeyDown={event => {
                if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                event.preventDefault();
                const handle = event.currentTarget.querySelector<HTMLButtonElement>("[data-grip]");
                reorder(block.id, index + (event.key === "ArrowUp" ? -1 : 1), event.target instanceof HTMLTextAreaElement ? undefined : handle ?? undefined);
              }}
              data-narration={spoken >= 0 ? spoken : undefined} onDragOver={event => { if (dragId) { event.preventDefault(); setOverId(block.id); } }} onDragLeave={() => setOverId(o => o === block.id ? null : o)}
              onDrop={event => { event.preventDefault(); if (dragId) reorder(dragId, index); cancelDrag(); }}
              className={`relative rounded-lg border border-transparent bg-background p-1 ${empty ? "" : "pl-11"} hover:border-border focus-within:border-border ${overId === block.id && dragId !== block.id ? "border-primary ring-1 ring-primary" : ""} ${dragId === block.id ? "opacity-50" : ""}`}>
                {!empty ? <button type="button" key="grip" data-grip disabled={archived} draggable={!archived}
                  onDragStart={event => {
                    if (pointer.current) { event.preventDefault(); return; }
                    event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", block.id); setDragId(block.id);
                  }} onDragEnd={cancelDrag}
                  onPointerDown={event => {
                    if (event.pointerType === "mouse" || !event.isPrimary || archived) return;
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    pointer.current = { pointerId: event.pointerId, id: block.id, blocks: blocksRef.current };
                    setDragId(block.id);
                  }}
                  onPointerMove={event => { if (pointer.current?.pointerId === event.pointerId) setOverId(pointerTarget(event) ?? null); }}
                  onPointerUp={event => {
                    if (pointer.current?.pointerId !== event.pointerId) return;
                    const target = pointerTarget(event);
                    if (target) reorder(pointer.current.id, blocksRef.current.findIndex(row => row.id === target), event.currentTarget);
                    cancelDrag();
                  }}
                  onPointerCancel={cancelDrag} onLostPointerCapture={event => { if (pointer.current?.pointerId === event.pointerId) cancelDrag(); }}
                  className={`${btn} absolute left-0 top-1 touch-none cursor-grab select-none border-transparent text-muted-foreground`}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  aria-label={`Drag to reorder ${BLOCK_LABELS[block.type]} ${index + 1}. Or use Move up and Move down, or Alt plus arrow keys.`}><GripVertical aria-hidden className="size-4" /></button> : null}
              {sourceQuote ? <div className="space-y-1 p-2 text-sm">
                <p className="font-medium">Source clip · {sourceQuote.credit}</p>
                <p className="text-xs text-muted-foreground">{sourceQuote.start}s to {sourceQuote.end}s · Original audio</p>
                {sourceQuote.url ? <a href={sourceQuote.url} target="_blank" rel="noreferrer" className="text-xs text-primary underline">Original source (new tab)</a> : null}
              </div> : isBreak ? <div ref={el => { if (el) fields.current.set(block.id, el); else fields.current.delete(block.id); }} tabIndex={0} role="separator" aria-label="Section break" className="flex items-center gap-3 py-2 text-xs uppercase tracking-wide text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><span className="h-px flex-1 bg-border" />Section break<span className="h-px flex-1 bg-border" /></div>
                : <textarea key="body" ref={el => { if (el) { fields.current.set(block.id, el); el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } else fields.current.delete(block.id); }}
                  aria-label={empty ? "Start writing" : `${BLOCK_LABELS[block.type]} ${index + 1}`} value={block.text} rows={empty ? 4 : 1} maxLength={4500} disabled={archived} placeholder={empty ? "Start writing here or type / to choose a block…" : placeholders[block.type]}
                  onFocus={() => setSelected(null)}
                  onSelect={event => {
                    const { selectionStart: from, selectionEnd: to } = event.currentTarget;
                    setSelected(to > from ? { id: block.id, from, to } : null);
                  }}
                  onChange={event => onText(block, event.target.value)} onKeyDown={event => onKey(event, block, index)}
                  className={`block w-full resize-none rounded-md bg-transparent p-2 text-base ${empty ? "min-h-32 border" : "border-0 sm:text-sm"} leading-relaxed focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${block.type === "heading" ? "text-lg font-semibold" : block.type === "visual" ? "italic text-muted-foreground" : ""}`} />}
              {selected?.id === block.id && onAskAboutBlock && !archived ? <div role="group" aria-label="Edit selection" className="flex flex-wrap items-center gap-1">
                <FormButton disabled={starting || !!busy} onClick={event => void suggest(index, event.currentTarget, selected)}>
                  <Lightbulb aria-hidden className="size-4" />Suggest edits
                </FormButton>
                <span className="fm-meta">Review the request in Ask AI before sending.</span>
              </div> : null}
              {slashFor === block.id ? <div role="listbox" aria-label="Change block type" className="mt-1 flex flex-wrap gap-2">
                {slashOptions(block.text).map(type => <button key={type} type="button" role="option" aria-selected="false" className={btn} onClick={() => { commit(setBlockText(setBlockType(blocksRef.current, block.id, type), block.id, ""), "slash"); setSlashFor(null); focusNext.current = { id: block.id }; }}>{BLOCK_LABELS[type]}</button>)}
              </div> : null}
              {!empty ? <details className="min-w-0">
                <summary className="w-fit cursor-pointer px-2 py-1 text-xs text-muted-foreground" aria-label={`Options for block ${index + 1}`}>
                  {sourceQuote ? "Source clip" : BLOCK_LABELS[block.type]}{block.speaker ? ` · ${block.speaker}` : ""} · Options
                </summary>
              {block.type === "narration" ? <details className="px-2 text-xs text-muted-foreground">
                <summary className="min-h-8 cursor-pointer py-2">{block.speaker ? `Speaker · ${block.speaker}` : "Add speaker label"}</summary>
                <label className="flex flex-wrap items-center gap-2">
                  Speaker for block {index + 1}
                  <input type="text" value={block.speaker ?? ""} maxLength={MAX_SCRIPT_SPEAKER} disabled={archived}
                    onChange={event => commit(setBlockSpeaker(blocksRef.current, block.id, event.target.value), `speaker:${block.id}`)}
                    placeholder="Host or guest name" className="min-h-10 min-w-0 max-w-full rounded-md border bg-background px-2 text-foreground" />
                </label>
                <p className="mt-1">Shown as a credit. The voice reads only the narration.</p>
              </details> : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className={btn} onClick={event => reorder(block.id, index - 1, event.currentTarget)} disabled={archived || index === 0} aria-label={`Move ${BLOCK_LABELS[block.type]} ${index + 1} up`}><ArrowUp aria-hidden className="size-4" /></button>
                <button type="button" className={btn} onClick={event => reorder(block.id, index + 1, event.currentTarget)} disabled={archived || index === blocks.length - 1} aria-label={`Move ${BLOCK_LABELS[block.type]} ${index + 1} down`}><ArrowDown aria-hidden className="size-4" /></button>
                <select value={block.type} onChange={event => changeType(block.id, event.target.value as BlockType)} disabled={archived} aria-label={`Type of block ${index + 1}`} className="min-h-11 rounded-md border bg-background px-2 text-xs">
                  {TYPES.map(type => <option key={type} value={type}>{BLOCK_LABELS[type]}</option>)}
                </select>
                {sourceQuote ? <button type="button" className={btn} disabled={archived}
                  onClick={event => { quoteTrigger.current = event.currentTarget; setQuoteDialog({ block }); }}>Edit source clip</button> : null}
                {onAskAboutBlock && !isBreak && !sourceQuote && !archived ? <button type="button" className={btn}
                  onClick={event => void suggest(index, event.currentTarget)} disabled={starting || !!busy || !block.text.trim()}>
                  <Lightbulb aria-hidden className="size-4" />Suggest edits to block
                </button> : null}
                <button type="button" className={btn} onClick={() => { const prev = blocks[index - 1] ?? blocks[index + 1]; if (prev) focusNext.current = { id: prev.id }; commit(removeBlock(blocksRef.current, block.id)); }} disabled={archived} aria-label={`Delete ${BLOCK_LABELS[block.type]} ${index + 1}`}><Trash2 aria-hidden className="size-4" /></button>
              </div>
              {status && hosted ? <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border px-2 py-1 font-medium">{!hosted ? "Audio is made on this Mac" : status === "fresh" ? "Audio is up to date" : status === "stale" ? "Changed since audio" : "No audio yet"}</span>
                {hosted ? <button type="button" className={btn} disabled={archived || busy !== null} onClick={() => void regenerate([block.id], block.id)}>
                  {busy === block.id ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <RefreshCw aria-hidden className="size-4" />}{status === "none" ? "Generate audio" : "Regenerate audio"}</button> : null}
                {block.audio && hosted ? <audio controls preload="none" src={`/studio/uploads/${block.audio.uploadId}`} aria-label={status === "stale" ? "Play previous audio" : "Play audio"} className="h-11 min-w-0 max-w-full" /> : null}
              </div> : null}
              </details> : null}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Add block">
        <span className="inline-flex min-h-11 items-center gap-1 text-sm font-medium"><Plus aria-hidden className="size-4" />Add block</span>
        {TYPES.map(type => <button key={type} type="button" className={btn} disabled={archived || blocks.length >= MAX_BLOCKS} onClick={() => addAfter(blocks.at(-1)?.id ?? null, type)}>{BLOCK_LABELS[type]}</button>)}
        <button type="button" className={btn} disabled={archived || blocks.length >= MAX_BLOCKS || blocks.filter(b => readSourceQuoteCue(b.text)).length >= MAX_SOURCE_QUOTES}
          onClick={event => { quoteTrigger.current = event.currentTarget; setQuoteDialog({}); }}>Source clip</button>
      </div>
      {quoteDialog ? <SourceQuoteDialog key={quoteDialog.reference?.key ?? quoteDialog.block?.id ?? "new"} locationId={locationId}
        media={quoteMedia} reference={clipReference?.key === quoteDialog.reference?.key ? clipReference ?? undefined : quoteDialog.reference}
        positions={narrationBlocks(blocks).map((block, index) => ({ id: block.id, label: `Beat ${index + 1} · ${block.text.slice(0, 78)}` }))}
        atCapacity={!quoteDialog.block && (blocks.length >= MAX_BLOCKS || blocks.filter(block => readSourceQuoteCue(block.text)).length >= MAX_SOURCE_QUOTES)} initial={quoteDialog.block ? readSourceQuoteCue(quoteDialog.block.text) ?? undefined : undefined}
        onClose={closeQuote}
        onSave={(quote, after) => {
          const cue = sourceQuoteCue(quote);
          if (quoteDialog.block) commit(setBlockText(blocksRef.current, quoteDialog.block.id, cue));
          else commit(insertBlockAfter(blocksRef.current, after ?? blocksRef.current.at(-1)?.id ?? null, "visual", makeBlockId(), cue));
          closeQuote();
        }} /> : null}
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer py-2">Keyboard shortcuts</summary>
        Enter splits a block. Backspace removes an empty block. Type / to change the block type. Alt+↑/↓ moves a block. Ctrl/⌘+Z undoes.
      </details>

      {hosted ? <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
        <button type="button" className={btn} disabled={archived || busy !== null || !stale.length} onClick={() => void regenerate(null, "all")}>
          {busy === "all" ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <RefreshCw aria-hidden className="size-4" />}Regenerate changed ({stale.length})</button>
        <span className="text-muted-foreground">Hosted voices are billed to your own provider account. Only blocks that changed are voiced again; selecting part of a block to voice again is not available yet.</span>
      </div> : null}
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{audioMessage}</p>
    </section>
  );
}
