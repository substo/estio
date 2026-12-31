"use client";
import { useStudioTenantHeaders } from "../../_components/studio-tenant-context";
import { useState } from "react";
import Link from "next/link";
import { FormButton } from "@/components/form/button";
import { EmptyState, Field } from "@/components/form/content";
import { StudioTime } from "../../_components/studio-time";
import type { ApprovedYoutubeChannel } from "@/lib/studio/youtube";
import type { YoutubeChannel, YoutubeVideo } from "@/lib/google/youtube-api";
type Results = { kind: "channels" | "videos"; channels?: YoutubeChannel[]; videos?: Array<YoutubeVideo & { ticket: string }>; identity?: string | null; nextPageToken?: string | null; provenance?: string; observedAt?: string; };
export function YoutubeDiscovery({ locationId, channels: initialChannels, canManage, connected, timeZone }: { locationId: string; channels: ApprovedYoutubeChannel[]; canManage: boolean; connected: boolean; timeZone?: string | null }) {
  const tenantHeaders = useStudioTenantHeaders();
  const [channels, setChannels] = useState(initialChannels); const [mode, setMode] = useState("search"); const [query, setQuery] = useState("");
  const [channel, setChannel] = useState(initialChannels[0]?.channel_id ?? ""); const [results, setResults] = useState<Results | null>(null);
  const [lastRequest, setLastRequest] = useState<Record<string, unknown>>({}); const [error, setError] = useState(""); const [pending, setPending] = useState(false);
  const [label, setLabel] = useState(""); const [newChannel, setNewChannel] = useState(""); const [titles, setTitles] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  async function call(body: Record<string, unknown>) {
    const response = await fetch(`/studio/youtube/api`, { method: "POST", headers: { ...tenantHeaders, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || "Request failed."); return data;
  }
  async function browse(request: Record<string, unknown>) {
    setError(""); setPending(true);
    try { const data = await call({ action: "browse", ...request }); setResults(data); setLastRequest(request); }
    catch (e) { setError((e as Error).message); } finally { setPending(false); }
  }
  async function save(id: string, ticket: string) {
    setError(""); setPending(true);
    try { const data = await call({ action: "save", ticket, title: titles[id] ?? "" }); setSaved(s => ({ ...s, [id]: data.recordId })); setNotes(n => ({ ...n, [id]: data.transcription?.status === "not_queued" ? data.transcription.message : data.transcription?.status === "queued" || data.transcription?.status === "reused" ? "Transcription queued on your Mac; it waits there if the Mac is offline." : "" })); }
    catch (e) { setError((e as Error).message); } finally { setPending(false); }
  }
  async function approve(remove: boolean, id = newChannel) {
    setError(""); setPending(true);
    try { const data = await call({ action: "channel", channelId: id, label, remove }); const resolvedId = data.channelId; setChannels(c => remove ? c.filter(item => item.channel_id !== resolvedId) : [...c.filter(item => item.channel_id !== resolvedId), { channel_id: resolvedId, label }]); if (!remove) { setChannel(resolvedId); setNewChannel(""); setLabel(""); } }
    catch (e) { setError((e as Error).message); } finally { setPending(false); }
  }
  const stack = { display: "grid", gap: "0.75rem" } as const;
  return <div style={{ display: "grid", gap: "1.5rem" }}>
    <p className="fm-body">{connected ? "Your personal YouTube connection is available." : "Connect YouTube in Social accounts to browse your subscriptions."} <Link href="/settings/connections/social" className="fm-link">Social accounts</Link></p>
    <form onSubmit={event => { event.preventDefault(); void browse({ mode, query, channelId: channel }); }} className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }}>
      <Field label="Source"><select value={mode} onChange={e => setMode(e.target.value)} className="fm-field">
        <option value="search">Public YouTube search</option><option value="channel">Approved public channel</option><option value="subscriptions">My subscriptions (private to me)</option><option value="url">Saved video URL</option>
      </select></Field>
      {mode === "search" || mode === "url" ? <Field label={mode === "url" ? "YouTube video URL" : "Search query"}><input value={query} maxLength={mode === "url" ? 300 : 160} required onChange={e => setQuery(e.target.value)} className="fm-field" /></Field> : null}
      {mode === "channel" ? <Field label="Approved channel" hint={channels.length ? undefined : "No channel is approved yet. A workspace manager can approve one below."}><select value={channel} onChange={e => setChannel(e.target.value)} required className="fm-field"><option value="">Choose a channel</option>{channels.map(c => <option key={c.channel_id} value={c.channel_id}>{c.label}</option>)}</select></Field> : null}
      <div className="fm-decision"><FormButton type="submit" variant="primary" loading={pending}>{pending ? "Loading…" : "Discover"}</FormButton></div>
    </form>
    {error ? <p role="alert" className="fm-note">{error}</p> : null}
    {results ? <section style={{ display: "grid", gap: "1rem" }} aria-label="YouTube discovery results">
      {results.identity ? <p className="fm-body">Your connected YouTube channel: {results.identity}</p> : null}
      {results.provenance ? <p className="fm-meta">Source: {results.provenance.replaceAll("_", " ")}{results.observedAt ? <> · checked <StudioTime value={results.observedAt} timeZone={timeZone} /></> : null}</p> : null}
      {results.channels?.map(c => <article key={c.id} className="fm-item" style={{ background: "var(--form-soft)", gridAutoFlow: "column", alignItems: "center", justifyContent: "space-between" }}><span className="fm-body">{c.title}</span><FormButton size="sm" disabled={pending} onClick={() => void browse({ mode: "subscription", channelId: c.id })}>View public uploads</FormButton></article>)}
      {results.videos?.map(v => <article key={v.id} className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }}>
        <h2 className="fm-h4"><a href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noopener noreferrer" className="fm-link">{v.title}<span className="fm-sr"> (opens YouTube in a new tab)</span></a></h2>
        <p className="fm-meta">{v.channelTitle}{v.publishedAt ? <> · <StudioTime value={v.publishedAt} timeZone={timeZone} style="date" /></> : null}</p>
        <Field label="Your research title"><input value={titles[v.id] ?? ""} maxLength={180} onChange={e => setTitles(t => ({ ...t, [v.id]: e.target.value }))} className="fm-field" /></Field>
        {saved[v.id] ? <div style={{ display: "grid", gap: "0.4rem" }}><div><Link href={`/studio/library/${saved[v.id]}`} className="fm-btn fm-btn--sm">Open saved research link</Link></div>{notes[v.id] ? <p role="status" className="fm-meta">{notes[v.id]}</p> : null}</div>
          : <div><FormButton size="sm" disabled={pending} onClick={() => void save(v.id, v.ticket)}>Save public link to workspace</FormButton></div>}
      </article>)}
      {!results.channels?.length && !results.videos?.length ? <EmptyState title="No results">Nothing came back on this page. Try different words or another source.</EmptyState> : null}
      {results.nextPageToken ? <div><FormButton disabled={pending} onClick={() => void browse({ ...lastRequest, pageToken: results.nextPageToken })}>Next results</FormButton></div> : null}
    </section> : null}
    {canManage ? <section className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-labelledby="approved-channels"><h2 id="approved-channels" className="fm-h3">Approved public channels</h2>
      <p className="fm-meta">Approved channels can be browsed here. New videos from them may be transcribed automatically after a relevance check.</p>
      <form onSubmit={e => { e.preventDefault(); void approve(false); }} style={stack}>
        <Field label="YouTube channel URL or @handle"><input value={newChannel} onChange={e => setNewChannel(e.target.value)} maxLength={300} required className="fm-field" /></Field>
        <Field label="Your label"><input value={label} onChange={e => setLabel(e.target.value)} maxLength={180} required className="fm-field" /></Field>
        <div><FormButton type="submit" disabled={pending}>Approve channel</FormButton></div>
      </form>
      {channels.length ? <ul style={{ display: "grid", gap: "0.5rem", margin: 0, padding: 0, listStyle: "none" }}>{channels.map(c => <li key={c.channel_id} className="fm-split"><span className="fm-body" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{c.label} <span className="fm-meta">· {c.channel_id}</span></span><FormButton size="sm" variant="ghost" disabled={pending} aria-label={`Remove approval for ${c.label}`} onClick={() => void approve(true, c.channel_id)}>Remove approval</FormButton></li>)}</ul> : <p className="fm-meta">No channels are approved yet.</p>}
    </section> : null}
  </div>;
}
