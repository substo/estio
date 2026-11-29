"use client";
/* eslint-disable @next/next/no-img-element -- previews are short-lived private links */
import { useEffect, useRef, useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { SHOT_DIRECTION_LIMIT } from "@/lib/studio/storyboard-edit";
import { useRouter } from "next/navigation";
import { approveClipAction, drawStoryboardAction, saveStoryboardDirectionAction, transcribeUploadAction } from "../../(tenant)/content/actions";
import type { ClipSuggestion, ClipVideo } from "@/lib/studio/clip-suggestions";
import { StoryboardDrawingStatus, storyboardTime } from "./storyboard-drawing-status";
import type { StoryboardView } from "@/lib/studio/storyboard";

export const BRAINSTORM_MESSAGE = "Review the storyboard for this saved script. In chat, list the shots by narration beat. Tell me what each shot should show and why, which beats can reuse a setup, and which should use real footage. Read a visual note as direction for the narration that follows it. Keep the saved script unchanged and give me the plan as a reply, without a Script replacement proposal.";

/** Step between the script and the edit: plan the shots with the agent, draw a preview of each on the creator's own Mac, then make the video from them. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function StoryboardPanel({ locationId, recordId, view, hasScript, archived, canPlan, onPlan, onMake, clips, version, startSave, endSave, onAskShot }: {
  locationId: string; recordId: string; view: StoryboardView | null; hasScript: boolean; archived: boolean; canPlan: boolean; onPlan: (origin: HTMLElement) => void; onMake: () => void; clips: { suggestions: ClipSuggestion[]; videos: ClipVideo[] };
  version: number; startSave: () => boolean; endSave: () => void;
  onAskShot?: (beat: number, origin: HTMLElement) => void;
}) {
  const [clipResult, setClipResult] = useState<{ error?: string; notice?: string }>({});
  const [adding, setAdding] = useState<string | null>(null);
  const approve = (c: ClipSuggestion) => { setAdding(c.blockId); start(async () => { setClipResult(await approveClipAction(locationId, recordId, { blockId: c.blockId, uploadId: c.uploadId, start: c.start, end: c.end })); setAdding(null); router.refresh(); }); };
  const router = useRouter();
  const transcribe = (uploadId: string) => { setAdding(uploadId); start(async () => { setClipResult(await transcribeUploadAction(locationId, recordId, uploadId)); setAdding(null); router.refresh(); }); };
  const transcribing = clips.videos.some(v => v.status === "queued" || v.status === "running") && !clips.videos.every(v => v.transcribed);
  useEffect(() => { if (!transcribing) return; const t = setInterval(() => router.refresh(), 8000); return () => clearInterval(t); }, [transcribing, router]);   // the page reads the finished lines once the Mac is done
  const [vertical, setVertical] = useState(false);
  const [picked, setPicked] = useState<Set<number> | null>(null);   // null: the default choice
  const [pending, start] = useTransition();
  const [sendingDraw, startDrawing] = useTransition();
  const [result, setResult] = useState<{ error?: string; notice?: string }>({});
  const working = view?.status === "queued" || view?.status === "running";
  const beats = view?.beats ?? [];
  const narration = beats.map(beat => beat.narration).join("\n");
  useEffect(() => { setPicked(null); }, [narration]);
  const drawn = beats.filter(b => b.url).length, stale = beats.filter(b => b.stale).length;
  // Which beats get a picture is the creator's call, starting from the shots the agent planned (every beat when none are planned yet).
  const planned = beats.filter(b => b.direction).map(b => b.n);
  const chosen = picked ?? new Set(planned.length ? planned : beats.map(b => b.n));
  const toggle = (n: number) => setPicked(() => { const next = new Set(chosen); if (next.has(n)) next.delete(n); else next.add(n); return next; });
  const count = beats.filter(b => chosen.has(b.n)).length;
  const draw = (selection: number[]) => startDrawing(async () => {
    setResult({});
    try { setResult(await drawStoryboardAction(locationId, recordId, version, vertical, selection)); router.refresh(); }
    catch { setResult({ error: "Could not confirm the drawing request. Check the board and try again." }); }
  });
  const [editing, setEditing] = useState<{ beat: number; version: number; narration: string; text: string } | null>(null);
  const editOrigin = useRef<HTMLElement | null>(null);
  const [editError, setEditError] = useState("");
  const [saving, saveTransition] = useTransition();
  const openEdit = (beat: typeof beats[number], origin: HTMLElement) => {
    editOrigin.current = origin;
    setEditError("");
    setEditing({ beat: beat.n, version, narration: beat.narration, text: beat.direction ?? "" });
  };
  const save = () => {
    if (!editing || saving) return;
    if (!startSave()) { setEditError("Wait for your script changes to finish saving."); return; }
    setEditError("");
    saveTransition(async () => {
      try {
        const response = await saveStoryboardDirectionAction(locationId, recordId, editing.version, editing.beat, editing.text);
        if (response.ok) {
          setEditing(null);
          setResult({ notice: `Shot ${editing.beat} direction saved.` });
          router.refresh();
        } else {
          setEditError(response.error ?? "Could not save this shot.");
          if (response.conflict) router.refresh();
        }
      } catch { setEditError("Could not confirm the save. Reload and check this shot."); }
      finally { endSave(); }
    });
  };
  if (!hasScript) return <section aria-label="Storyboard" className="rounded-xl border p-5 text-sm"><h2 className="font-medium">Storyboard</h2><p className="mt-1 text-muted-foreground">Save a script first (Script mode). The storyboard is planned from it.</p></section>;
  return (
    <section aria-label="Storyboard" className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Storyboard</h2>
        <p className="text-sm text-muted-foreground">Review shot directions, then draw previews for the shots you need.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canPlan ? <button type="button" onClick={event => onPlan(event.currentTarget)} className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Discuss shot plan</button> : null}
        <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={vertical} onChange={e => setVertical(e.target.checked)} className="size-4" />Vertical (9:16)</label>
        <button type="button" onClick={() => draw(beats.filter(b => chosen.has(b.n)).map(b => b.n))} disabled={sendingDraw || working || saving || archived || count === 0} className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
          {sendingDraw ? "Sending…" : working ? "Drawing requested" : `${drawn ? "Draw again" : "Draw"} ${count} ${count === 1 ? "preview" : "previews"}`}</button>
      </div>
      <StoryboardDrawingStatus run={view?.run ?? null} sending={sendingDraw} error={view?.run && !result.error ? view.error : null} />
      <div aria-live="polite" className="space-y-1 text-sm">
        {result.error ? <p role="alert" className="text-destructive">{result.error}</p> : null}
        {!result.error && !view?.run && view?.error ? <p role="alert" className="text-destructive">The last drawing did not finish: {view.error}</p> : null}
        {result.notice && !result.error ? <p className="text-muted-foreground">{result.notice}</p> : null}
        {stale ? <p className="text-amber-700 dark:text-amber-400">{stale === 1 ? "One picture was drawn before the script changed" : `${stale} pictures were drawn before the script changed`}. Draw those beats again, or the video leaves them out.</p> : null}
        <p className="text-muted-foreground">{planned.length ? "The beats with a planned shot are ticked." : "No shots are planned yet, so every beat is ticked."} Tick the beats that need a picture.{view?.truncated ? " Only the first 40 beats can be drawn at once." : ""}</p>
      </div>
      <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {beats.map(b => {
          const run = view?.run;
          const shot = run?.shots[b.n];
          const reported = run?.completed.includes(b.n);
          const requested = run?.selected.includes(b.n);
          const phase = reported ? shot?.elapsedMs ? `Ready · ${storyboardTime(shot.elapsedMs / 1000)}` : "Ready"
            : requested && (!working || shot?.phase === "failed") ? "Preview missing"
              : requested && working ? shot?.phase === "drawing" ? "Drawing" : run?.status === "queued" ? "Queued" : "In this drawing batch" : null;
          return (
          <li key={b.n} className="space-y-2 rounded-xl border p-3">
            <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted text-xs text-muted-foreground">
              {b.url ? <img src={b.url} alt={`Preview of beat ${b.n}`} className="size-full object-contain" /> : phase || "No picture yet"}
            </div>
            <label className="flex min-h-8 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={chosen.has(b.n)} onChange={() => toggle(b.n)} className="size-4" />Shot {b.n}{phase && b.url ? <span className="text-xs font-normal text-muted-foreground">{phase}{!reported ? " · previous preview shown" : ""}</span> : null}{b.stale ? <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">changed since drawn</span> : null}</label>
            <p className="line-clamp-3 text-sm">{b.narration}</p>
            <p className="break-words text-sm">{b.direction || "No shot direction yet."}</p>
            {!archived ? <div className="flex flex-wrap gap-1">
              <Button type="button" variant="outline" size="sm" className="min-h-11" aria-label={`Edit shot ${b.n}`} onClick={event => openEdit(b, event.currentTarget)}>Edit shot</Button>
              {onAskShot ? <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-label={`Ask AI about shot ${b.n}`} onClick={event => onAskShot(b.n, event.currentTarget)}><Sparkles aria-hidden="true" className="mr-1 size-4" />Ask AI</Button> : null}
              <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-label={`${b.url ? "Redraw" : "Draw"} shot ${b.n}`}
                disabled={working || sendingDraw || saving} onClick={() => draw([b.n])}>{b.url ? "Redraw" : "Draw"}</Button>
            </div> : null}
          </li>); })}
      </ol>
      <Dialog open={editing !== null} onOpenChange={open => { if (!open && !saving) setEditing(null); }}>
        <DialogContent onCloseAutoFocus={event => { event.preventDefault(); editOrigin.current?.focus(); }}
          onEscapeKeyDown={event => { if (saving) event.preventDefault(); }}>
          {editing ? <form className="min-w-0 space-y-3" onSubmit={event => { event.preventDefault(); save(); }}>
            <DialogTitle>Edit shot {editing.beat}</DialogTitle>
            <DialogDescription>Describe what the viewer should see during this beat.</DialogDescription>
            <p className="line-clamp-3 break-words rounded-md bg-muted p-2 text-sm">{editing.narration}</p>
            <label htmlFor="storyboard-shot-direction" className="block text-sm font-medium">Shot direction</label>
            <Textarea id="storyboard-shot-direction" rows={4} maxLength={SHOT_DIRECTION_LIMIT} value={editing.text} disabled={saving}
              onChange={event => setEditing(current => current && { ...current, text: event.target.value })} />
            {editError ? <p role="alert" className="text-sm text-destructive">{editError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={saving}>{saving ? "Saving…" : "Save shot"}</Button>
            </DialogFooter>
          </form> : null}
        </DialogContent>
      </Dialog>
      <section aria-label="Clips from your source videos" className="space-y-3 rounded-xl border p-4">
        <h3 className="font-medium">Clips from your source videos</h3>
        <p className="text-sm text-muted-foreground">Where a line of your script says what a moment in one of your uploaded videos says, it is suggested here with its time. Add the ones you want: they join the script as source clips and Make video places them, with their original sound.</p>
        {clips.suggestions.length ? <ul className="space-y-3">
          {clips.suggestions.map(c => <li key={`${c.blockId}:${c.start}`} className="space-y-1 rounded-lg border p-3 text-sm">
            <p className="font-medium">Beat {c.beat} · {c.name} · {clock(c.start)}–{clock(c.end)}</p>
            <p className="text-muted-foreground">“{c.quote}”</p>
            <button type="button" onClick={() => approve(c)} disabled={pending || archived} className="inline-flex min-h-11 items-center rounded-md border px-3 font-medium hover:bg-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{adding === c.blockId ? "Adding…" : "Add to the script"}</button>
          </li>)}
        </ul> : <p className="text-sm">{clips.videos.some(v => v.transcribed) ? "No line of your script matches something said in your uploaded videos yet. Add or change a line, then come back." : "Upload a video with the footage or source you want to quote (Edit → Add footage). Once it is transcribed on your Mac, matching moments are suggested here."}</p>}
        {clips.videos.length ? <ul aria-label="Your uploaded videos" className="space-y-1 text-sm">
          {clips.videos.map(v => <li key={v.uploadId} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{v.name}</span>
            {v.transcribed ? <span className="text-muted-foreground">Transcribed</span> : v.status === "queued" || v.status === "running"
              ? <span role="status" className="text-muted-foreground">{v.status === "running" ? "Your Mac is transcribing it…" : "Waiting for your Mac…"}</span>
              : <button type="button" onClick={() => transcribe(v.uploadId)} disabled={pending || archived} className="inline-flex min-h-11 items-center rounded-md border px-3 font-medium hover:bg-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{adding === v.uploadId ? "Starting…" : v.status === "failed" ? "Transcribe again" : "Transcribe on my Mac"}</button>}
            {!v.transcribed && v.status === "failed" && v.error ? <span role="alert" className="text-destructive">{v.error}</span> : null}
          </li>)}
        </ul> : null}
        {clipResult.error ? <p role="alert" className="text-sm text-destructive">{clipResult.error}</p> : null}
        {clipResult.notice && !clipResult.error ? <p role="status" className="text-sm text-muted-foreground">{clipResult.notice}</p> : null}
        <p className="text-xs text-muted-foreground">Only videos you upload to this piece can be cut. Clips from related videos you approve will join this same list.</p>
      </section>
      {drawn && !working ? <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-sm">
        <p className="min-w-0 flex-1">Happy with the previews? Next, upload your footage and press Make video.</p>
        <button type="button" onClick={onMake} className="inline-flex min-h-11 items-center rounded-md border px-3 font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Go to Edit</button>
      </div> : null}
    </section>
  );
}
