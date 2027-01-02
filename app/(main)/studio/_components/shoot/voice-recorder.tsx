"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FormButton } from "@/components/form/button";
import { models, MAX_SECONDS, voiceWave, type Enhancement, type RecordingSetup, type Take } from "@/lib/studio/voices/takes";
import type { Beat } from "@/lib/studio/video-assembly/script";
import { useStudioTenantHeaders } from "../studio-tenant-context";
import { takeClient, preferences, type Clip, type Preference } from "./take-client";
import { TakePlayer } from "./take-player";
import { selectRecording } from "./recording-actions";

type Props = {recordId:string; version:number; line:Beat; setup:RecordingSetup; selected?:Take};
export function VoiceRecorder(props:Props) {
  const [open,setOpen] = useState(false);
  const [locked,lock] = useState(false);
  return <Dialog open={open} onOpenChange={next=>{if(!locked)setOpen(next);}}>
    <DialogTrigger asChild><FormButton variant="surface" icon={<Mic aria-hidden="true" />} aria-label={(props.selected?"Review":"Record")+" voice for shot " + props.line.index}>{props.selected ? "Review voice" : "Record voice"}</FormButton></DialogTrigger>
    {open && <Recorder {...props} lock={lock} close={() => setOpen(false)} />}
  </Dialog>;
}

function Recorder({recordId, version, line, setup, selected, close, lock}: Props & {close:()=>void; lock:(v:boolean)=>void}) {
  const headers = useStudioTenantHeaders();
  const router = useRouter();
  // Keep the selection and script version the user opened, even if Shoot refreshes in the background.
  const [initialTake] = useState(selected);
  const [openedVersion] = useState(version);
  const [client] = useState(()=>takeClient(recordId,headers));
  const [phase,setPhase] = useState<"idle"|"opening"|"recording"|"reading"|"local"|"paying"|"saving">(selected?"reading":"idle");
  const [seconds,setSeconds] = useState(0);
  const [clip,setClip] = useState<Clip>();
  const [results,setResults] = useState<Partial<Record<Enhancement,Clip>>>({});
  const [previous,setPrevious] = useState<Clip>();
  const [useB,choose] = useState(false);
  const [pref,setPref] = useState(()=>preferences(setup));
  const {model,auto} = pref;
  const paid = model === "isolated";
  const enhanced = (model && results[model]) || previous;
  const [error,setError] = useState("");
  const [status,setStatus] = useState("");
  const [attempted,setAttempted] = useState(false);
  const pending = useRef<AbortController | null>(null);
  function remember(next:Preference) {
    setPref(next);
    try { localStorage.setItem(setup.preferenceKey,JSON.stringify(next)); } catch {}
  }
  const active = useRef(true), recorder = useRef<MediaRecorder | null>(null);
  const timeout = useRef<number | undefined>(undefined), timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  function release() {
    window.clearTimeout(timeout.current);
    window.clearInterval(timer.current);
    const r = recorder.current;
    recorder.current = null;
    if (r) {
      r.onstop = r.onerror = r.ondataavailable = null;
      if (r.state !== "inactive") r.stop();
      r.stream.getTracks().forEach(track => track.stop());
    }
  }
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    async function reopen(take:Take) {
      try {
        const original = await client.read(take.original,controller.signal);
        if (controller.signal.aborted) return;
        setClip(original);
        if (take.id !== take.original) {
          const saved = await client.read(take.id,controller.signal);
          if (!controller.signal.aborted) { setPrevious(saved); choose(true); }
        }
      } catch {
        if (!controller.signal.aborted) setError("Could not load the saved audio. Reopen this shot or record again.");
      } finally { if (!controller.signal.aborted) setPhase("idle"); }
    }
    if (initialTake) void reopen(initialTake);
    return () => {active.current = false; controller.abort(); pending.current?.abort(); release();};
  }, [client,initialTake]);
  const locked = phase === "paying" || phase === "saving";
  async function load(blob:Blob, fromMic=false) {
    setPhase("reading"); setError("");
    try {
      const file = await voiceWave(blob);
      if (!active.current) return;
      const next = {file,id:crypto.randomUUID()};
      setClip(next); setResults({}); setPrevious(undefined); choose(false); setAttempted(false);
      if (fromMic && auto && model && model !== "isolated") return enhance(next,model);
    } catch (e) {setError(e instanceof Error ? e.message : "Could not read the audio.");}
    setPhase("idle");
  }
  async function record() {
    setPhase("opening"); setError("");
    let stream:MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,autoGainControl:false,noiseSuppression:false,echoCancellation:false}});
      if (!active.current) {stream.getTracks().forEach(t => t.stop()); return;}
      const chunks:Blob[] = [];
      const r = new MediaRecorder(stream);
      recorder.current = r;
      r.ondataavailable = e => {if (e.data.size) chunks.push(e.data);};
      r.onstop = () => {
        release();
        if (active.current) void load(new Blob(chunks,{type:r.mimeType}),true);
      };
      r.onerror = () => {release(); setPhase("idle"); setError("Recording stopped. Check the microphone and try again.");};
      r.start(500); setSeconds(0); setPhase("recording");
      timer.current = window.setInterval(() => setSeconds(s => s + 1),1000);
      timeout.current = window.setTimeout(() => {if (r.state === "recording") r.stop();}, (MAX_SECONDS - 1) * 1000);
    } catch {
      release(); stream?.getTracks().forEach(t => t.stop()); setPhase("idle");
      setError("Allow microphone access in this browser, or choose an audio file.");
    }
  }
  async function enhance(source:Clip, choice:Enhancement) {
    const bill = choice === "isolated";
    if (busy.current || (bill && attempted)) return;
    const controller = new AbortController();
    pending.current = controller;
    busy.current = true; setError(""); setStatus("Sending to your Mac…");
    setPhase(bill?"paying":"local");
    if (bill) { lock(true); setAttempted(true); }
    try {
      const result = bill ? await client.paid(source) :
        await client.local(source,choice,controller.signal,s=>{if (!controller.signal.aborted) setStatus(s);});
      if (controller.signal.aborted) return;
      setResults(current=>({...current,[choice]:result})); setPrevious(undefined); choose(true);
      remember({model:choice,auto});
    } catch (e) {
      if (!controller.signal.aborted) setError(bill
        ? "No usable result. Check ElevenLabs usage before sending another take."
        : e instanceof Error && e.name==="Error" ? e.message : "Could not reach your Mac. Retry or use the original.");
    } finally {
      if (!controller.signal.aborted) {pending.current=null; busy.current=false; lock(false); setPhase("idle");}
    }
  }
  function stopWaiting() {
    pending.current?.abort(); pending.current=null; busy.current=false;
    setPhase("idle"); choose(false);
  }
  async function save() {
    if (!clip || busy.current) return;
    lock(true); busy.current = true; setPhase("saving"); setError("");
    const chosen = useB && enhanced ? enhanced : clip;
    try {
      if (chosen.id === selected?.id && selected.finish === "original") { close(); return; }
      // A prior selection owns its upload ID. Switching back to A or adopting
      // a legacy finish unchanged must create a new selection, never rewrite history.
      const copy = chosen.id === selected?.id || (chosen === clip && clip.stored);
      const output = copy ? {file:chosen.file,id:crypto.randomUUID()} : chosen;
      const source = chosen === clip ? output : clip;
      await client.upload(source);
      if (source !== output) await client.upload(output);
      const ok = await selectRecording({locationId:headers["X-Studio-Tenant"],recordId,version:openedVersion,beat:line.index,
        id:output.id,original:source.id,previous:selected?.id ?? null,finish:"original"});
      if (!ok) throw Error();
      close(); router.refresh();
    } catch {setError("Could not confirm this take. Check the connection and reload Shoot if the script changed.");}
    finally {lock(false); busy.current = false; setPhase("idle");}
  }

  return <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto" onEscapeKeyDown={e=>{if(locked)e.preventDefault();}} onInteractOutside={e=>{if(locked)e.preventDefault();}}>
    <DialogHeader>
      <DialogTitle>{selected?"Review":"Record"} voice · Shot {line.index}</DialogTitle>
      <DialogDescription>Record one line or choose up to 60 seconds of audio.</DialogDescription>
    </DialogHeader>
    <p className="rounded-lg bg-muted p-3 text-base leading-relaxed">{line.narration}</p>
    {phase === "recording" ? <div className="flex items-center gap-3"><FormButton variant="danger" onClick={()=>recorder.current?.stop()}>Stop recording</FormButton><span role="timer">{seconds} s</span></div>
      : phase === "idle" ? <div className="flex flex-wrap items-center gap-3">
        <FormButton variant={clip?"surface":"primary"} onClick={record}>{clip?"Record again":"Start recording"}</FormButton>
        <label className="fm-link cursor-pointer focus-within:ring-2">Choose audio<input type="file" className="sr-only" accept="audio/*" onChange={e=>{const f=e.target.files?.[0]; e.target.value=""; if(f) void load(f);}} /></label>
      </div> : <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span role="status">{{opening:"Waiting for microphone…",reading:"Reading audio…",local:status,paying:"Enhancing with ElevenLabs…",saving:"Saving take…"}[phase]}</span>
        {phase==="local" && <FormButton variant="link" onClick={stopWaiting}>Stop waiting</FormButton>}
      </div>}
    {phase!=="recording" && phase!=="opening" && phase!=="reading" && <>
      {model ? <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Enhancement model" className="min-h-11 min-w-0 flex-[1_1_13rem] rounded-xl border bg-background px-2 text-sm" value={model} disabled={phase!=="idle"}
            onChange={e=>{
              const next = e.target.value as Enhancement;
              remember({model:next,auto}); choose(Boolean(results[next] || previous)); setError("");
            }}>
            {setup.models.map(m=><option key={m} value={m}>{models[m]}</option>)}
          </select>
          {clip && !results[model] && <FormButton variant="primary" className="max-sm:grow" icon={<Sparkles aria-hidden />} disabled={phase!=="idle" || (paid && attempted)}
            onClick={()=>enhance(clip,model)}>Enhance</FormButton>}
        </div>
        {paid ? <p className="fm-meta">Enhance sends this take to ElevenLabs. The connected account may pay $0.12/min.</p>
          : <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={auto} disabled={phase!=="idle"}
            onChange={e=>remember({model,auto:e.target.checked})}/>Auto-enhance after recording</label>}
        {!paid && phase==="local" && setup.message && <p className="fm-meta">{setup.message}</p>}
      </div> : <p className="fm-meta">{setup.message || "No enhancement model is available. You can still save the original."}</p>}
      {clip && <TakePlayer key={clip.id} original={clip} enhanced={enhanced} useB={useB} choose={choose} shot={line.index} locked={locked} />}
      {previous && <p className="fm-meta">B plays the saved take. Enhance uses the original.</p>}
      {error && <p role="alert" className="fm-note">{error}</p>}
      <p className="fm-meta">Studio stores originals and Mac previews privately in this piece. You choose which version to use.</p>
      {clip && <FormButton disabled={phase!=="idle"} variant={enhanced || !model?"primary":"surface"} onClick={save}>{useB?"Use enhanced":"Use original"}</FormButton>}
    </>}
  </DialogContent>;
}
