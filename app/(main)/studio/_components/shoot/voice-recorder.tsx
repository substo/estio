"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FormButton } from "@/components/form/button";
import { finishes, MAX_SECONDS, voiceWave, type Finish, type RecordingSetup, type Take } from "@/lib/studio/voices/takes";
import type { Beat } from "@/lib/studio/video-assembly/script";
import { useStudioTenantHeaders } from "../studio-tenant-context";
import { uploadRecordFile } from "./upload-client";
import { selectRecording } from "./recording-actions";

type Props = {recordId:string; version:number; line:Beat; setup:RecordingSetup; selected?:Take};
type Clip = {file:File; id:string};
function Listen({clip, label}:{clip:Clip; label:string}) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(clip.file);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [clip]);
  return <div className="space-y-1 text-sm">{label}<audio controls ref={ref} aria-label={label} className="w-full min-w-0" /></div>;
}

export function VoiceRecorder(props:Props) {
  const [open,setOpen] = useState(false);
  const [locked,lock] = useState(false);
  return <Dialog open={open} onOpenChange={next=>{if(!locked)setOpen(next);}}>
    <DialogTrigger asChild><FormButton variant="surface" icon={<Mic aria-hidden="true" />} aria-label={"Record voice for shot " + props.line.index}>{props.selected ? "Retake voice" : "Record voice"}</FormButton></DialogTrigger>
    {open && <Recorder {...props} lock={lock} close={() => setOpen(false)} />}
  </Dialog>;
}

function Recorder({recordId, version, line, setup, selected, close, lock}: Props & {close:()=>void; lock:(v:boolean)=>void}) {
  const headers = useStudioTenantHeaders();
  const router = useRouter();
  const [phase,setPhase] = useState<"idle"|"opening"|"recording"|"reading"|"paying"|"saving">("idle");
  const [seconds,setSeconds] = useState(0);
  const [clip,setClip] = useState<Clip>();
  const [isolated,setIsolated] = useState<Clip>();
  const [finish,setFinish] = useState<Finish>(setup.finish);
  const [error,setError] = useState("");
  const [consent,setConsent] = useState(false);
  const [attempted,setAttempted] = useState(false);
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
    return () => {active.current = false; release();};
  }, []);
  const locked = phase === "paying" || phase === "saving";
  async function load(blob:Blob) {
    setPhase("reading"); setError("");
    try {
      const file = await voiceWave(blob);
      if (active.current) {
        setClip({file,id:crypto.randomUUID()}); setIsolated(undefined);
        setConsent(false); setAttempted(false);
      }
    } catch (e) {setError(e instanceof Error ? e.message : "Could not read the audio.");}
    finally {setPhase("idle");}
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
        if (active.current) void load(new Blob(chunks,{type:r.mimeType}));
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
  async function isolate() {
    if (!clip || busy.current || !consent || attempted) return;
    lock(true); busy.current = true; setAttempted(true); setPhase("paying"); setError("");
    try {
      const response = await fetch("/api/studio/voices/enhance", {method:"POST",body:clip.file,signal:AbortSignal.timeout(100_000),
        headers:{...headers,"Content-Type":"audio/wav","X-Record":recordId,"X-Attempt":clip.id,"X-Confirm-Isolation":"elevenlabs-paid"}});
      if (!response.ok) {setError((await response.json()).error || "Isolation failed."); return;}
      const file = await voiceWave(await response.blob());
      if (Math.abs(file.size-clip.file.size) > 9600) throw Error("duration");
      setIsolated({file,id:crypto.randomUUID()}); setFinish("isolated");
    } catch {setError("No usable result. Check provider usage before making another paid request.");}
    finally {setPhase("idle"); lock(false); busy.current = false;}
  }
  async function save() {
    if (!clip || busy.current) return;
    lock(true); busy.current = true; setPhase("saving"); setError("");
    const chosen = finish === "isolated" ? isolated : clip;
    const upload = (c:Clip) => uploadRecordFile(c.file,{recordId,headers,voiceTake:true,uploadId:c.id,onProgress:()=>{}});
    try {
      if (!chosen) throw Error();
      await upload(clip);
      if (chosen !== clip) await upload(chosen);
      const ok = await selectRecording({locationId:headers["X-Studio-Tenant"],recordId,version,beat:line.index,
        id:chosen.id,original:clip.id,previous:selected?.id ?? null,finish});
      if (!ok) throw Error();
      close(); router.refresh();
    } catch {setError("Could not confirm this take. Check the connection and reload Shoot if the script changed.");}
    finally {lock(false); busy.current = false; setPhase("idle");}
  }

  return <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto" onEscapeKeyDown={e=>{if(locked)e.preventDefault();}} onInteractOutside={e=>{if(locked)e.preventDefault();}}>
    <DialogHeader>
      <DialogTitle>Record voice · Shot {line.index}</DialogTitle>
      <DialogDescription>Read one line in a quiet room. Keep the same microphone distance. Up to 60 seconds.</DialogDescription>
    </DialogHeader>
    <p className="rounded-lg bg-muted p-3 text-base leading-relaxed">{line.narration}</p>
    {phase === "recording" ? <div className="flex items-center gap-3"><FormButton variant="danger" onClick={()=>recorder.current?.stop()}>Stop recording</FormButton><span role="timer">{seconds} s</span></div>
      : phase === "idle" ? <div className="flex flex-wrap items-center gap-3">
        <FormButton variant={clip?"surface":"primary"} onClick={record}>{clip?"Record again":"Start recording"}</FormButton>
        <label className="fm-link cursor-pointer focus-within:ring-2">Choose audio<input type="file" className="sr-only" accept="audio/*" onChange={e=>{const f=e.target.files?.[0]; e.target.value=""; if(f) void load(f);}} /></label>
      </div> : <p role="status">{{opening:"Waiting for microphone…",reading:"Reading audio…",paying:"Isolating voice…",saving:"Saving take…"}[phase]}</p>}
    {clip && phase !== "recording" && <>
      <Listen clip={clip} label="Original" />
      {isolated && <Listen clip={isolated} label="Isolated voice" />}
      <label className="text-sm font-medium">Finish when you make the video
        <select className="mt-1 min-h-11 w-full rounded-md border bg-background px-2" value={finish} disabled={phase!=="idle"} onChange={e=>setFinish(e.target.value as Finish)}>
          {(Object.keys(finishes) as Finish[]).filter(f=>f!=="isolated"||isolated).map(f=><option key={f} value={f}>{finishes[f]}</option>)}
        </select>
      </label>
      {setup.message && <p className="fm-note">{setup.message} You can save the take now.</p>}
      {finish==="restore" && !setup.installed && !setup.message && <p className="fm-note">Install RE-USE before making the video, or choose another finish.</p>}
      {setup.hosted && !attempted && <details>
        <summary className="cursor-pointer text-sm">Optional paid isolation</summary>
        <label className="my-2 flex gap-2 text-sm"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>Send this recording to ElevenLabs now. It can charge the connected account even if I discard the result. List rate $0.12/min.</label>
        <FormButton variant="surface" disabled={!consent || phase!=="idle"} onClick={isolate}>Send to ElevenLabs</FormButton>
      </details>}
      <p className="fm-meta">Saving adds the original and any selected isolation to this piece in private Studio storage. Your paired Mac processes the video. A new take replaces the selection and keeps earlier files.</p>
      <FormButton disabled={phase!=="idle"} variant="primary" onClick={save}>Use this take</FormButton>
    </>}
    {error && <p role="alert" className="fm-note">{error}</p>}
  </DialogContent>;
}
