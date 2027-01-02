"use client";
import { InternetResearchToggle, useInternetResearch } from "../internet-research-toggle";
import Link from "next/link";
import { FormButton, formButtonClass } from "@/components/form/button";
import { useActionState, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { getVideoModelChoicesAction, makeVideoAction } from "../../(tenant)/content/actions";
import { VoicePicker } from "@/components/voices/voice-picker";
import { voiceStatus, type Availability } from "@/lib/studio/voices/library";
import type { VoiceRow } from "@/lib/studio/voices/policy";
import { DEFAULT_MOTION_CHOICE, MOTION_STYLES, MOTION_STYLE_IDS, describeMotionStyle, type MotionChoice, type MotionStyleId } from "@/lib/studio/video-assembly/motion-style";
import { DEFAULT_MODEL_PREFS, JOB_TYPES, JOB_TYPE_LABELS, canPickModel, encodePick, modelChoices, routeLabel, type ModelPrefs, type VideoModelChoice } from "@/lib/studio/video-assembly/model-prefs";

/** The one place the options for a new video live: voice, music, vertical. Opens from the top bar, so the page itself carries no form. */
export function MakeVideoDialog({ recordings, locationId, recordId, voices, availability, soundSources, motion, modelPrefs, disabledReason, busy, trigger }: {
  recordings?: string[]; locationId: string; recordId: string; voices: VoiceRow[]; availability?: Availability; soundSources?: { music: string; effects: string }; motion?: MotionChoice; modelPrefs?: ModelPrefs; disabledReason: string | null; busy: boolean; trigger?: "primary" | "inline";
}) {
  const [open, setOpen] = useState(false);
  const webReady = useInternetResearch(locationId, "video", open);
  const [state, action, pending] = useActionState(makeVideoAction.bind(null, locationId, recordId), {} as { error?: string; notice?: string });
  // Without availability (older callers) every voice counts as usable.
  const avail: Availability = availability ?? { fish: true, elevenlabs: true, local: "ready", localClone: true };
  const ready = voices.filter(v => voiceStatus(v, avail).usable), preferred = ready.find(v => v.isDefault) ?? ready[0];
  const [voiceover, setVoiceover] = useState(false);
  const [selection,setSelection] = useState<string>();
  const recorded = !!selection && selection === recordings?.join(",");
  const [music, setMusic] = useState(false);
  const [voiceId, setVoiceId] = useState(preferred?.id ?? "");
  const saved = motion ?? DEFAULT_MOTION_CHOICE;
  const [style, setStyle] = useState<MotionStyleId>(saved.style);
  const [accent, setAccent] = useState(saved.accent ?? MOTION_STYLES[saved.style].accent);
  const [accentChosen, setAccentChosen] = useState(Boolean(saved.accent));
  const [notes, setNotes] = useState(saved.notes ?? "");
  const models = modelPrefs ?? DEFAULT_MODEL_PREFS;
  const [picks, setPicks] = useState(() => Object.fromEntries(JOB_TYPES.map(t => [t, encodePick(models.jobs[t])])) as Record<(typeof JOB_TYPES)[number], string>);
  const [catalog, setCatalog] = useState<{ location: string; choices: VideoModelChoice[] }>();
  useEffect(() => {
    if (!open) { setSelection(undefined); setCatalog(undefined); return; }
    let current = true;
    void getVideoModelChoicesAction(locationId).catch(() => []).then(choices => {
      if (current) setCatalog({ location: locationId, choices });
    });
    return () => { current = false; };
  }, [open, locationId]);
  const choices = catalog?.location === locationId ? catalog.choices : undefined;
  const missing = JOB_TYPES.some(type => !canPickModel(type, picks[type], choices ?? []));
  const [keepDesigner, setKeepDesigner] = useState(models.keepDesigner);
  useEffect(() => { if (state.notice && !state.error) setOpen(false); }, [state]);
  const blocked = Boolean(disabledReason) || busy;
  return (
    <Dialog open={open} onOpenChange={next => {
      if (next && recordings?.length) { setSelection(recordings.join(",")); setVoiceover(false); }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <FormButton disabled={blocked} title={disabledReason ?? undefined} variant={trigger === "inline" ? "surface" : "primary"}>{busy ? "Making video…" : "Make video"}</FormButton>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Make video from this script</DialogTitle>
          <DialogDescription>Your Mac cuts the footage you added to the saved script, with captions, titles and sound, and saves the result here.</DialogDescription></DialogHeader>
        <form action={action} className="space-y-3 text-sm">
          {recordings && <div>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="recorded" checked={recorded}
              onChange={e=>{setSelection(e.target.checked ? recordings.join(",") : undefined); setVoiceover(false);}} />
              Use my {recordings.length} recorded {recordings.length === 1 ? "take" : "takes"}</label>
            {recorded && <p className="pl-6 text-xs text-muted-foreground">Mute camera audio. Apply the saved finishes on your Mac. No voice generation.</p>}
            {recorded && recordings.map(id=><input key={id} type="hidden" name="take" value={id} />)}
          </div>}
          {selection && !recorded && <p role="alert">The recordings changed. Close this dialog and check Shoot.</p>}
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="voiceover" disabled={recorded} checked={voiceover} onChange={e => setVoiceover(e.target.checked)} /> Generate the voiceover from the script</label>
          {voiceover ? <div className="pl-6"><VoicePicker locationId={locationId} voices={voices} availability={avail} value={voiceId} onChange={setVoiceId} /></div> : null}
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="music" checked={music} onChange={e => setMusic(e.target.checked)} /> Add a music bed and sound effects</label>
          {music && soundSources ? <p className="pl-6 text-xs text-muted-foreground">{soundSources.music}. {soundSources.effects}. <Link href="/settings/ai/audio" className="underline underline-offset-2">Change</Link></p> : null}
          <fieldset className="space-y-2 rounded-lg bg-form-soft p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Look of titles and callouts</legend>
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="motion-style">Style</label>
              <select id="motion-style" name="motionStyle" value={style} onChange={e => { const next = e.target.value as MotionStyleId; setStyle(next); if (!accentChosen) setAccent(MOTION_STYLES[next].accent); }} className="fm-field">
                {MOTION_STYLE_IDS.map(id => <option key={id} value={id}>{MOTION_STYLES[id].label}</option>)}
              </select>
              <label className="flex min-h-11 items-center gap-2 text-xs">Accent <input type="color" name="motionAccent" value={accent} onChange={e => { setAccent(e.target.value); setAccentChosen(true); }} className="h-9 w-11 rounded" /></label>
            </div>
            <p className="text-xs">{MOTION_STYLES[style].summary}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{describeMotionStyle({ style, accent }).map(line => <li key={line}>{line}</li>)}</ul>
            <label className="block text-xs">Your notes on the look (optional)
              <textarea name="motionNotes" value={notes} onChange={e => setNotes(e.target.value)} maxLength={300} rows={2} placeholder="e.g. Use our brand blue, keep titles short, no all-caps" className="fm-field mt-1 w-full" /></label>
          </fieldset>
          <details className="rounded-lg bg-form-soft p-3" data-testid="model-options">
            <summary className="min-h-11 cursor-pointer text-xs font-medium leading-[2.75rem] text-muted-foreground">Options · Models <span className="font-normal">(Mac subscription; nothing here is paid)</span></summary>
            <div className="space-y-2 pt-1">
              {JOB_TYPES.map(type => {
                const value = picks[type], pick = value === "default" ? { provider: "default" as const } : { provider: value.startsWith("codex:") ? "codex" as const : "claude" as const, model: value.slice(value.indexOf(":") + 1) };
                const wired = JOB_TYPE_LABELS[type].agent;
                return (
                  <div key={type} className="text-xs">
                    <label className="block font-medium" htmlFor={`model-${type}`}>{JOB_TYPE_LABELS[type].label} <span className="font-normal text-muted-foreground">· {JOB_TYPE_LABELS[type].hint}</span></label>
                    <select id={`model-${type}`} name={`model_${type}`} value={value} onChange={e => setPicks(p => ({ ...p, [type]: e.target.value }))} className="fm-field mt-1 w-full">
                      <option value="default">Mac default (recommended)</option>
                      {!canPickModel(type, value, choices ?? []) && <option disabled value={value}>{value} · {choices ? "Unavailable" : "Checking…"}</option>}
                      {modelChoices(type, choices ?? []).map(m => <option key={`${m.provider}:${m.id}`} value={`${m.provider}:${m.id}`}>{m.provider === "codex" ? "Codex" : "Claude"} · {m.label}</option>)}
                    </select>
                    <span className="mt-0.5 block text-muted-foreground">Route: {routeLabel(pick)}{wired ? "" : ". Saved; script and text jobs still follow the route chosen in Settings → AI."}</span>
                  </div>
                );
              })}
              <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" name="keepDesigner" checked={keepDesigner} onChange={e => setKeepDesigner(e.target.checked)} /> Keep the model that designed a graphic for its revisions</label>
              <p className="text-xs text-muted-foreground">After each video this page shows which model actually ran.</p>
            </div>
          </details>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="portrait" /> Force vertical (9:16); otherwise match the footage</label>
          <InternetResearchToggle ready={webReady} disabled={pending} name="internetResearch" />
          {missing && <p role="status" className="text-sm">{choices ? "A saved model is unavailable. Open Options and choose another model or the Mac default." : "Checking saved models…"}</p>}
          <button type="submit" disabled={pending || missing || (!!selection && !recorded) || (voiceover && !voices.some(v => v.id === voiceId && voiceStatus(v, avail).usable))} className={formButtonClass({ variant: "primary" })}>{pending ? (voiceover ? "Preparing narration…" : "Sending…") : "Make video"}</button>
          {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
          {state.notice ? <p role="status">{state.notice}</p> : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
