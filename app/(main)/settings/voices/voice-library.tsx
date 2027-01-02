"use client";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import Link from "next/link";
import { useActionState, useMemo, useRef, useState } from "react";
import { interpret } from "@/lib/studio/voices/assistant";
import { facetCounts, facetLabels, filterVoices, quickFilterLabels, splitByAvailability, tagLabel, voiceStatus, type Availability, type LibraryVoice, type QuickFilter } from "@/lib/studio/voices/library";
import { providerLabels, type VoiceProvider, type VoiceRow } from "@/lib/studio/voices/policy";
import { usePreview } from "@/components/voices/use-voice-preview";
import { ConfirmFormAction } from "../_components/settings-controls";
import { deleteVoiceAction, refreshVoicesAction, setDefaultVoiceAction } from "./actions";

type State = { error?: string; notice?: string };
export const button = "fm-btn";
const chip = (_on: boolean) => "fm-chip";
const Say = ({ s }: { s: State }) => s.error ? <p role="alert" className="fm-set-status fm-set-status--error">{s.error}</p> : s.notice ? <p role="status" className="fm-set-status">{s.notice}</p> : null;

export function VoiceItem({ locationId, voice, availability, canManage }: { locationId: string; voice: VoiceRow; availability: Availability; canManage: boolean }) {
  const [def, setDef, settingDef] = useActionState(setDefaultVoiceAction.bind(null, locationId, voice.id), {} as State);
  const [del, remove, removing] = useActionState(deleteVoiceAction.bind(null, locationId, voice.id), {} as State);
  const preview = usePreview(locationId, voice.id);
  const status = voiceStatus(voice, availability);
  return <li className="fm-set-item" style={{ display: "grid", gap: "0.5rem" }}>
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="fm-h4">{voice.name}</span>
      <span className="fm-meta">{providerLabels[voice.provider as VoiceProvider]}{voice.kind === "clone" ? " · cloned" : voice.kind === "designed" ? " · designed" : ""}{voice.language ? ` · ${voice.language}` : ""}{voice.persona ? ` · ${voice.persona}` : ""}</span>
      {voice.isDefault ? <span className="fm-tag fm-tag--ok">Default</span> : null}
    </div>
    {voice.description ? <p className="fm-body">{voice.description}</p> : null}
    {voice.tags?.length ? <ul aria-label="Voice traits" className="fm-set-list" style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>{voice.tags.map(t => <li key={t} className="fm-tag">{tagLabel(t)}</li>)}</ul> : null}
    {status.usable ? <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => preview.run()} disabled={preview.state.busy} className={button}>{preview.state.busy ? "Loading…" : "Play sample"}</button>
      {canManage && voice.provider === "local" && voice.kind === "clone" ? <button type="button" onClick={() => preview.run(true)} disabled={preview.state.busy} className={button}>Make a new sample</button> : null}
      {canManage && !voice.isDefault ? <form action={setDef}><button type="submit" disabled={settingDef} className={button}>Make default</button></form> : null}
      {canManage && (voice.provider !== "local" || voice.kind === "clone") ? <ConfirmFormAction action={remove} pending={removing} size="md" triggerVariant="secondary" triggerLabel="Remove" title={`Remove ${voice.name}?`}
        description={voice.provider === "local" ? "The cloned voice's recording is deleted from Studio's private storage, and from your Mac the next time it is cleaned up." : voice.kind !== "preset" ? "The voice is removed from Studio and also deleted at the provider. You cannot undo this." : "The voice is removed from Studio. It stays in your provider account."}
        confirmLabel="Remove voice" /> : null}
    </div> : <p className="fm-meta">{status.message} <Link className="fm-link" href={status.need === "key" ? voice.provider === "fish" ? "/settings/connections/fish" : "/settings/connections/elevenlabs" : DEVICE_ROUTES.computer}>{status.need === "key" ? "Add a key" : "Open Computer settings"}</Link></p>}
    {status.usable ? <p className="fm-meta">The sample says: “Hi, this is how I sound in your videos.”{voice.provider === "local" && voice.kind === "clone" ? " If it sounds wrong, make a new sample: your Mac listens to the recording again." : ""}</p> : null}
    <audio ref={preview.audio} hidden />
    {preview.state.note ? <p role="status" className="fm-set-status">{preview.state.note}</p> : null}
    <Say s={def} /><Say s={del} />{preview.state.error ? <p role="alert" className="fm-set-status fm-set-status--error">{preview.state.error}</p> : null}
  </li>;
}

function Refresh({ locationId, provider }: { locationId: string; provider: string }) {
  const [state, action, pending] = useActionState(refreshVoicesAction.bind(null, locationId, provider), {} as State);
  return <form action={action} className="fm-set-control"><button type="submit" disabled={pending} className={button}>{pending ? "Refreshing…" : `Refresh ${providerLabels[provider as VoiceProvider]}`}</button><Say s={state} /></form>;
}

/** Plain-language helper over the same tools as the page: find, compare, preview, set default, prefill the Design form. No model call, no cost. */
function VoiceAssistant({ locationId, voices, availability, canManage, apply }: { locationId: string; voices: VoiceRow[]; availability: Availability; canManage: boolean; apply: (f: { text: string; tags: string[]; quick: QuickFilter[] }) => void }) {
  const [input, setInput] = useState(""); const [log, setLog] = useState<Array<{ role: "you" | "assistant"; text: string; ids?: string[] }>>([]);
  function send(e: React.FormEvent) {
    e.preventDefault();
    const turn = interpret(input, voices as LibraryVoice[], availability);
    if (turn.action.kind === "filter") apply({ text: turn.action.text, tags: turn.action.tags, quick: turn.action.quick });
    if (turn.action.kind === "design") window.dispatchEvent(new CustomEvent("voices:design", { detail: turn.action.fields }));
    setLog(l => [...l, { role: "you", text: input }, { role: "assistant", text: turn.reply, ids: turn.voiceIds }]); setInput("");
  }
  return <details className="fm-set-card fm-details">
    <summary>Ask about voices</summary>
    <div className="mt-3 space-y-3">
      <ol aria-live="polite" className="space-y-3">{log.map((m, i) => <li key={i} className={m.role === "you" ? "text-right" : ""} style={{ listStyle: "none" }}>
        <p className={`fm-body inline-block whitespace-pre-line rounded-lg px-3 py-2 ${m.role === "you" ? "bg-form-ink text-form-canvas" : "bg-form-surface"}`}>{m.text}</p>
        {m.ids?.length ? <ul className="fm-set-list mt-2 text-left">{m.ids.map(id => voices.find(v => v.id === id)).filter((v): v is VoiceRow => !!v).map(v => <VoiceItem key={v.id} locationId={locationId} voice={v} availability={availability} canManage={canManage} />)}</ul> : null}
      </li>)}</ol>
      <form onSubmit={send} className="flex gap-2"><label className="sr-only" htmlFor="voice-assistant-input">Message</label>
        <input id="voice-assistant-input" value={input} onChange={e => setInput(e.target.value)} placeholder="Find a warm female narrator…" maxLength={300} className="fm-field" />
        <button type="submit" className={button}>Ask</button></form>
      {!log.length ? <p className="fm-meta">Try “find a calm male narrator”, “compare Liam and Alice”, “preview Ryan”, or “design a warm young woman with a British accent”. This helper runs in your browser and never spends credits.</p> : null}
    </div>
  </details>;
}

export function VoiceLibrary({ locationId, voices, availability, canManage, connected }: { locationId: string; voices: VoiceRow[]; availability: Availability; canManage: boolean; connected: string[] }) {
  const [text, setText] = useState(""); const [quick, setQuick] = useState<QuickFilter[]>([]); const [tags, setTags] = useState<string[]>([]);
  const toggle = <T,>(list: T[], v: T) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  const shown = useMemo(() => filterVoices(voices as LibraryVoice[], availability, { text, quick, tags }) as VoiceRow[], [voices, availability, text, quick, tags]);
  const { usable, unavailable } = useMemo(() => splitByAvailability(shown as LibraryVoice[], availability) as { usable: VoiceRow[]; unavailable: VoiceRow[] }, [shown, availability]);
  const facets = useMemo(() => facetCounts(voices as LibraryVoice[]), [voices]);
  const active = text || quick.length || tags.length;
  const list = (items: VoiceRow[], label: string) => <ul aria-label={label} className="fm-set-list">{items.map(v => <VoiceItem key={v.id} locationId={locationId} voice={v} availability={availability} canManage={canManage} />)}</ul>;
  return <section aria-label="Voice library" className="fm-set">
    <VoiceAssistant locationId={locationId} voices={voices} availability={availability} canManage={canManage} apply={f => { setText(f.text); setQuick(f.quick); setTags(f.tags); }} />
    <div className="space-y-2">
      <label className="block"><span className="sr-only">Search voices</span>
        <input type="search" value={text} onChange={e => setText(e.target.value)} placeholder="Search by name or trait: warm, deep, female, narration…" className="fm-field" /></label>
      <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2">
        {(Object.keys(quickFilterLabels) as QuickFilter[]).map(f => <button key={f} type="button" aria-pressed={quick.includes(f)} onClick={() => setQuick(toggle(quick, f))} className={chip(quick.includes(f))}>{quickFilterLabels[f]}</button>)}
        {active ? <button type="button" onClick={() => { setText(""); setQuick([]); setTags([]); }} className="fm-btn fm-btn--link fm-btn--sm">Clear filters</button> : null}
      </div>
      {facets.length ? <details className="fm-details"><summary>Filter by trait{tags.length ? ` (${tags.length})` : ""}</summary>
        <div className="space-y-2 pb-2">{facets.map(f => <div key={f.facet} role="group" aria-label={facetLabels[f.facet]} className="flex flex-wrap items-center gap-2"><span className="fm-meta" style={{ width: "4.5rem" }}>{facetLabels[f.facet]}</span>
          {f.values.map(v => <button key={v.tag} type="button" aria-pressed={tags.includes(v.tag)} onClick={() => setTags(toggle(tags, v.tag))} className={chip(tags.includes(v.tag))}>{tagLabel(v.tag)} <span className="ml-1 opacity-60">{v.count}</span></button>)}</div>)}</div></details> : null}
    </div>
    <p role="status" className="fm-meta">{usable.length} available{unavailable.length ? ` · ${unavailable.length} not connected` : ""}</p>
    {usable.length ? list(usable, "Available voices") : <p className="fm-panel fm-body">{voices.length ? "No available voice matches. Clear a filter, or connect a provider below." : "No voices yet. Add a provider key in Settings → Connections and refresh, or use the built-in voices on your Mac."}</p>}
    {unavailable.length ? <details className="fm-set-card fm-details"><summary>Not connected ({unavailable.length})</summary>{list(unavailable, "Voices that need a key or the on-device model")}</details> : null}
    {canManage ? <div className="fm-set-control">{connected.map(p => <Refresh key={p} locationId={locationId} provider={p} />)}<Refresh locationId={locationId} provider="local" /></div> : null}
  </section>;
}
