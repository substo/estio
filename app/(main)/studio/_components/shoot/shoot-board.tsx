"use client";
import Link from "next/link";
import { FormButton, formButtonClass } from "@/components/form/button";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Circle, Loader2, Video } from "lucide-react";
import { useStudioTenantHeaders } from "../studio-tenant-context";
import { AutoRefresh } from "../auto-refresh";
import { MakeVideoDialog } from "../workspace/make-video-dialog";
import { currentShotFiles, nextTake, shotFileName } from "@/lib/studio/shoot/shots";
import { formatBytes } from "@/lib/studio/workspace/assets";
import { transcribeUploadAction } from "../../(tenant)/content/actions";
import { SHOT_SOUND_LABEL } from "@/lib/studio/shoot/shot-sound";
import type { ShotSoundState } from "@/lib/studio/shoot/shot-sound-server";
import { uploadRecordFile } from "./upload-client";
import { VoiceRecorder } from "./voice-recorder";
import { finishes, type Take, type RecordingSetup } from "@/lib/studio/voices/takes";
import { ShotRecorder, canRecordInBrowser } from "./shot-recorder";
import type { Beat } from "@/lib/studio/video-assembly/script";

type FootageFile = { id: string; name: string; byteSize: number };
type Props = { takes?:Take[]; version?:number; setup?:RecordingSetup; locationId: string; recordId: string; title: string; beats: Beat[]; files: FootageFile[]; soundStates?: Record<string, ShotSoundState>; archived: boolean; busy: boolean; statusLine: string | null; hasVideo: boolean; makeProps: Omit<React.ComponentProps<typeof MakeVideoDialog>, "locationId" | "recordId" | "busy" | "disabledReason" | "trigger"> };

/** The script clip by clip: what the scene is, what to say, and one place to film or upload each shot. */
export function ShootBoard({ takes = [], setup, version, locationId, recordId, title, beats, files, soundStates = {}, archived, busy, statusLine, hasVideo, makeProps }: Props) {
  const router = useRouter();
  const headers = useStudioTenantHeaders();
  const current = currentShotFiles(files);
  const filmed = beats.filter(b => current.has(b.index)).length;
  const [uploading, setUploading] = useState<{ shot: number; percent: number } | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [recording, setRecording] = useState<number | null>(null);
  const [canRecord, setCanRecord] = useState(false);
  const inFlight = useRef(false);
  const [checkNotice, setCheckNotice] = useState<Record<string, string>>({});
  const checkSound = async (uploadId: string) => {
    const r: { error?: string; notice?: string } = await transcribeUploadAction(locationId, recordId, uploadId).catch(() => ({ error: "Could not start the sound check. Try again." }));
    setCheckNotice(n => ({ ...n, [uploadId]: r.error ?? r.notice ?? "" })); router.refresh();
  };
  useEffect(() => setCanRecord(canRecordInBrowser()), []);

  const send = async (shot: number, blob: Blob | File, extension: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setErrors(e => ({ ...e, [shot]: "" })); setUploading({ shot, percent: 0 });
    try {
      const name = shotFileName(shot, nextTake(files, shot), extension);
      const file = new File([blob], name, { type: blob.type });
      await uploadRecordFile(file, { recordId, headers, onProgress: percent => setUploading({ shot, percent }) });
      router.refresh();
    } catch (error) { setErrors(e => ({ ...e, [shot]: error instanceof Error ? error.message : "Upload failed. Try again." })); }
    finally { inFlight.current = false; setUploading(null); }
  };
  const chosen = (shot: number, file: File | undefined) => {
    if (!file) return;
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const known = ["mp4", "mov", "m4v", "webm"];
    const ext = known.includes(extension) ? extension : file.type.includes("quicktime") ? "mov" : file.type.includes("webm") ? "webm" : "mp4";
    void send(shot, file, ext);
  };
  const complete = beats.length > 0 && takes.length === beats.length && takes.every((t,i) => t.beat === i + 1);
  const blocked = archived ? "This piece is archived." : filmed === 0 && !complete ? "Film one shot or record every spoken line first." : null;

  return (
    <FormPage width="narrow">
      <AutoRefresh active={busy || Object.values(soundStates).some(s => s.checking)} />
      <StudioPageHeader items={[{ label: "Content pipeline", href: "/studio/content" }, { label: title, href: `/studio/content/${recordId}` }, { label: "Shoot" }]}>
        <div className="fm-page-head">
          <h1 className="fm-title fm-title--compact">Shoot</h1>
          <MakeVideoDialog locationId={locationId} recordId={recordId} {...makeProps} recordings={complete ? takes.map(t=>t.id) : undefined} busy={busy} disabledReason={blocked} />
        </div>
        <div style={{ display: "grid", gap: "0.4rem" }} aria-live="polite">
          <p className="fm-h4" data-testid="shoot-progress">{filmed} of {beats.length} shots filmed</p>
          {setup && <p className="fm-meta">{takes.length} of {beats.length} voice takes saved · <Link className="fm-link" href="/settings/ai/voice-enhancement">Voice enhancement</Link></p>}
          <div role="progressbar" aria-label="Shots filmed" aria-valuemin={0} aria-valuemax={beats.length} aria-valuenow={filmed} className="fm-progress"><div style={{ width: `${beats.length ? (filmed / beats.length) * 100 : 0}%` }} /></div>
          {filmed < beats.length && filmed > 0 ? <p className="fm-meta">Shots you have not filmed show a labelled placeholder in the video.</p> : null}
        </div>
        {blocked && !archived && beats.length > 0 ? <p className="fm-meta">Film one shot or record every spoken line to make a video.</p> : null}
        {statusLine ? <p role="status" className="fm-meta">{statusLine} <Link className="fm-link" href={`/studio/content/${recordId}?mode=edit`}>{hasVideo ? "Open the video" : "See progress"}</Link></p> : null}
      </StudioPageHeader>
      {takes.length > 0 && <p className="fm-meta">Choose your recordings in Make video to mute the camera sound.</p>}
      {beats.length === 0 ? <EmptyState title="No script to film yet" action={<Link className={formButtonClass({ variant: "primary" })} href={`/studio/content/${recordId}?mode=script`}>Write the script</Link>}>Each line of the script becomes a shot. Write the script, then come back to film it.</EmptyState> : null}
      <ol style={{ display: "grid", gap: "0.75rem", listStyle: "none", padding: 0, margin: 0 }}>
        {beats.map(beat => {
          const take = takes.find(t=>t.beat === beat.index);
          const file = current.get(beat.index);
          const here = uploading?.shot === beat.index;
          return (
            <li key={beat.index} data-shot={beat.index} className="fm-panel" style={{ gap: "0.75rem", padding: "1.125rem 1.25rem" }}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="fm-h4">Shot {beat.index}</h2>
                <span className="fm-meta flex items-center gap-1" data-testid={`shot-status-${beat.index}`}>{here ? <><Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />Uploading {uploading!.percent}%</>
                  : file ? <><Check aria-hidden className="size-4 text-[var(--form-added-text)]" />Filmed · {formatBytes(file.byteSize)}</> : <><Circle aria-hidden className="size-4" />Not filmed</>}</span>
              </div>
              {beat.direction ? <p className="fm-body"><b>Scene: </b><span className="fm-meta">{beat.direction}</span></p> : <p className="fm-meta">No scene note. Film it however suits the line.</p>}
              <p className="fm-body"><b>Say: </b>“{beat.narration}”</p>
              {file ? <video key={file.id} controls preload="metadata" playsInline src={`/studio/uploads/${file.id}?inline=1`} className="aspect-video w-full max-w-sm rounded-[var(--form-radius-field)] bg-black" aria-label={`Shot ${beat.index} preview`} /> : null}
              {file && !here ? (() => {
                const st = soundStates[file.id];
                return <div className="fm-meta space-y-1" data-testid={`shot-sound-${beat.index}`} aria-live="polite">
                  {st?.plan ? <p><b>Sound: </b>{SHOT_SOUND_LABEL[st.plan]}</p>
                    : st?.checking ? <p className="flex items-center gap-1"><Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />Checking this clip's sound on your Mac…</p>
                    : <p><b>Sound: </b>not checked yet. If this clip has no speech matching the line, the voiceover plays over it.{st?.failed ? " The last check failed." : ""}{!archived ? <> <FormButton variant="link" size="sm" onClick={() => void checkSound(file.id)}>Check its sound on my Mac</FormButton></> : null}</p>}
                  {checkNotice[file.id] ? <p>{checkNotice[file.id]}</p> : null}
                </div>;
              })() : null}
              {here ? <div role="progressbar" aria-label={`Uploading shot ${beat.index}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploading!.percent} className="fm-progress"><div style={{ width: `${uploading!.percent}%` }} /></div> : null}
              {take && <div className="space-y-1">
                <p className="fm-meta">Your take · {take.id!==take.original && take.finish==="original" ? "Enhanced" : finishes[take.finish]}</p>
                <audio controls preload="none" src={`/studio/uploads/${take.id}?inline=1`} aria-label={`Saved voice take for shot ${beat.index}`} className="h-10 w-full min-w-0" />
                <a className="fm-link" href={`/studio/uploads/${take.original}`}>Download original</a>
                {take.id!==take.original && <a className="fm-link ml-3" href={`/studio/uploads/${take.id}`}>Download enhanced audio</a>}
              </div>}
              {!archived ? <div className="flex flex-wrap gap-2">
                {setup && version && beat.index <= 200 && <VoiceRecorder key={take?.id ?? beat.index} recordId={recordId} version={version} line={beat} setup={setup} selected={take} />}
                {canRecord ? <FormButton variant="surface" disabled={Boolean(uploading)} onClick={() => setRecording(beat.index)} icon={<Video aria-hidden="true" />}>{file ? "Record again" : "Record"}</FormButton> : null}
                <label className={`${formButtonClass({ variant: "surface" })} cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${uploading ? "pointer-events-none opacity-60" : ""}`}>{file ? "Replace with a video" : "Upload a video"}
                  <input type="file" accept="video/*" className="sr-only" disabled={Boolean(uploading)} aria-label={`${file ? "Replace" : "Upload"} video for shot ${beat.index}`} onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; chosen(beat.index, f); }} /></label>
              </div> : null}
              {errors[beat.index] ? <p role="alert" className="fm-note">{errors[beat.index]}</p> : null}
            </li>
          );
        })}
      </ol>
      {recording ? <ShotRecorder open onOpenChange={o => { if (!o) setRecording(null); }} shot={recording} line={beats.find(b => b.index === recording)?.narration ?? ""} note={beats.find(b => b.index === recording)?.direction}
        onTake={(blob, extension) => void send(recording, blob, extension)} /> : null}
    </FormPage>
  );
}
