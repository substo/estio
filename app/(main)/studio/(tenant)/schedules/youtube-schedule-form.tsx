"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { useStudioCommand } from "@/app/(main)/studio/_components/use-studio-command";
export function YoutubeScheduleForm({ locationId, scheduleId, version, stateVersion, settings, active }: {
 locationId: string; scheduleId: string; version: number; stateVersion: number; active: boolean;
 settings: { connected: boolean; connectionVersion: string | null; channels: Array<{ channel_id: string; label: string }> };
}) {
 const router = useRouter(); const command = useStudioCommand(`/studio/schedules/api`);
 const [source, setSource] = useState("approved_channel"); const [channelId, setChannelId] = useState(settings.channels[0]?.channel_id ?? "");
 const [titlePrefix, setTitlePrefix] = useState("Research link"); const [confirmed, setConfirmed] = useState(false); const [recurring, setRecurring] = useState(false);
 const [mode, setMode] = useState<"run_youtube_now" | "enable_youtube">("run_youtube_now");
 async function submit(next: typeof mode) {
  setMode(next);
  const result = await command.run({ action: next, requestId: crypto.randomUUID(), scheduleId, version, stateVersion, source, channelId, titlePrefix, connectionVersion: settings.connectionVersion, confirmShare: confirmed && (next === "run_youtube_now" || recurring) });
  if (result?.ok) {
   setConfirmed(false); setRecurring(false);
   if (next === "run_youtube_now") router.push(`/studio/schedules/${scheduleId}/discoveries/${result.data.discoveryRunId}`);
   router.refresh();
  }
 }
 const blocked = command.pending || !settings.connected || !confirmed;
 const runLabel = command.pending && mode === "run_youtube_now" ? "Queuing…" : command.retry && mode === "run_youtube_now" ? "Retry same request" : "Run now";
 const onLabel = command.pending && mode === "enable_youtube" ? "Turning on…" : command.retry && mode === "enable_youtube" ? "Retry same request" : "Turn on";
 return <form className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} onSubmit={event => event.preventDefault()} aria-labelledby="yt-run-title">
  <h2 id="yt-run-title" className="fm-h3">Run now</h2>
  {!settings.connected ? <p className="fm-body"><Link className="fm-link" href="/settings/connections/social">Connect YouTube in Social accounts</Link> before you run discovery.</p> : null}
  <fieldset disabled={command.pending || command.retry || !settings.connected} style={{ display: "grid", gap: "0.9rem", border: 0, padding: 0, margin: 0, minWidth: 0 }}>
   <legend className="fm-h4" style={{ marginBottom: "0.5rem" }}>Uses my current YouTube connection on this app</legend>
   <Field label="Source"><select value={source} onChange={event => { setSource(event.target.value); setChannelId(event.target.value === "approved_channel" ? settings.channels[0]?.channel_id ?? "" : ""); setConfirmed(false); }} className="fm-field">
    <option value="approved_channel">One workspace-approved public channel</option><option value="search">Public search using the saved focus</option><option value="subscription">One channel from my subscriptions</option>
   </select></Field>
   {source === "approved_channel" ? <Field label="Approved channel" hint={settings.channels.length ? undefined : "No channel is approved yet. Approve one in YouTube discovery."}><select required value={channelId} onChange={event => setChannelId(event.target.value)} className="fm-field"><option value="">Choose a channel</option>{settings.channels.map(channel => <option key={channel.channel_id} value={channel.channel_id}>{channel.label}</option>)}</select></Field> : null}
   {source === "subscription" ? <Field label="Subscribed channel ID" hint="Use one channel ID from your own subscriptions. It is checked when you turn the schedule on and at every run. Your subscription list stays private. Only public result links that you authorize are shared."><input required value={channelId} onChange={event => setChannelId(event.target.value)} placeholder="UC…" maxLength={24} className="fm-field" /></Field> : null}
   <Field label="My label for saved links"><input required value={titlePrefix} onChange={event => setTitlePrefix(event.target.value)} maxLength={100} className="fm-field" /></Field>
   <p className="fm-meta">Each run reads one page of results and saves up to ten public links as pending research, titled with your label and the video ID. Research you already edited is kept. Studio saves no provider titles, descriptions, statistics, media, transcripts or full subscription lists. No AI call is made.</p>
   <label className="fm-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I authorize this app to use my current YouTube connection and to share these public result links with this workspace under my label. Team members will see the shared links.</span></label>
  </fieldset>
  <p className="fm-meta">Running now does not turn the schedule on. Only one run per schedule can be active.</p>
  <div className="fm-decision"><FormButton variant="primary" loading={command.pending && mode === "run_youtube_now"} onClick={event => { if (event.currentTarget.form?.reportValidity()) void submit("run_youtube_now"); }} disabled={command.retry ? command.pending || mode !== "run_youtube_now" : blocked}>{runLabel}</FormButton></div>
  {!active ? <div style={{ display: "grid", gap: "0.75rem", paddingTop: "1rem", borderTop: "1px solid var(--form-line)" }}>
   <h3 className="fm-h4">Turn on</h3>
   <label className="fm-check"><input type="checkbox" checked={recurring} disabled={command.pending || command.retry || !settings.connected} onChange={event => setRecurring(event.target.checked)} /><span>Also repeat this at the saved frequency for 30 days, using my YouTube connection, until I turn it off. Removing or reconnecting my connection turns it off.</span></label>
   <div><FormButton loading={command.pending && mode === "enable_youtube"} onClick={event => { if (event.currentTarget.form?.reportValidity()) void submit("enable_youtube"); }} disabled={command.retry ? command.pending || mode !== "enable_youtube" : blocked || !recurring}>{onLabel}</FormButton></div>
  </div> : null}
  {command.error ? <p role="alert" className="fm-note">{command.error}</p> : null}
 </form>;
}
