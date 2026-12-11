"use client";
import { useMemo, useState } from "react";
import type { VideoFrameView } from "@/lib/studio/video-transcription";
import { timedTranscriptLine } from "@/lib/studio/source-highlights";
import { usableSlideText } from "@/lib/studio/video-slide-terms";
import { StarButton } from "./source-sections";

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}
const ranges = (frame: VideoFrameView) => frame.occurrences?.length
  ? frame.occurrences
  : [{ start: frame.scene_start, end: frame.scene_end }];

/** The filmstrip has one preview per slide. The ruler tracks all its appearances. */
export function VideoSlideTimeline({ transcriptionId, frames, duration, transcript, videoId, focusFrame }: {
  transcriptionId: string; frames: VideoFrameView[]; duration: number | null; transcript: string; videoId?: string; focusFrame?: number | null;
}) {
  const length = Math.max(duration ?? 0, ...frames.map(f => f.time_seconds + 1), 1);
  const [active, setActive] = useState(() => ({ slide: Math.max(0, frames.findIndex(f => f.frame_index === focusFrame)), appearance: 0 }));
  const lines = useMemo(() => transcript.split("\n").map(timedTranscriptLine).filter(line => line !== null), [transcript]);
  const current = frames[active.slide];
  if (!current) return null;
  const currentRanges = ranges(current);
  const selected = currentRanges[active.appearance] ?? currentRanges[0];
  const shownAt = selected.start <= current.time_seconds && current.time_seconds < selected.end
    ? current.time_seconds : selected.start;
  const around = shownAt === current.time_seconds && current.audio_context
    ? current.audio_context
    : lines.filter((line, index) => line.time <= shownAt + 15 && (lines[index + 1]?.time ?? line.time) >= shownAt - 15)
      .map(line => line.text).join(" ").slice(0, 1000);
  const readable = usableSlideText(current.ocr_text);
  const src = (f: VideoFrameView) => `/studio/video-frames/${transcriptionId}/${f.frame_index}`;
  function selectSlide(slide: number) {
    setActive(state => state.slide === slide ? state : { slide, appearance: 0 });
  }
  return <div className="space-y-3" aria-label="Slides along the video">
    <div className="relative h-7 rounded-md bg-muted" role="presentation">
      {frames.flatMap((f, slide) => ranges(f).map((range, appearance) => <button key={`${f.frame_index}:${appearance}`}
        type="button" tabIndex={-1} aria-label={`Slide on screen from ${clock(range.start)} to ${clock(range.end)}`}
        onClick={() => setActive({ slide, appearance })}
        className={`absolute top-0 h-full min-w-px rounded-sm ${slide === active.slide ? "bg-primary" : "bg-primary/35 hover:bg-primary/70"}`}
        style={{ left: `${(range.start / length) * 100}%`, width: `${((range.end - range.start) / length) * 100}%` }} />))}
      <span className="absolute -bottom-4 left-0 text-[10px] text-muted-foreground">0:00</span>
      <span className="absolute -bottom-4 right-0 text-[10px] text-muted-foreground">{clock(length)}</span>
    </div>
    <div className="mt-6 flex snap-x gap-2 overflow-x-auto pb-2" role="group" aria-label="Slide previews">
      {frames.map((f, slide) => <button key={f.frame_index} id={`slide-${f.frame_index}`} type="button" aria-pressed={slide === active.slide}
        onMouseEnter={() => selectSlide(slide)} onFocus={() => selectSlide(slide)} onClick={() => selectSlide(slide)}
        aria-label={`Slide first shown at ${clock(ranges(f)[0].start)}`}
        className={`group relative aspect-video w-36 shrink-0 snap-start overflow-hidden rounded-md border bg-muted text-left outline-none ${slide === active.slide ? "ring-2 ring-primary" : "opacity-80 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-primary"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src(f)} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain" />
        <span className="absolute bottom-0 left-0 rounded-tr bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums">{clock(ranges(f)[0].start)}</span>
      </button>)}
    </div>
    <div className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-[minmax(0,16rem)_1fr]">
      <a href={src(current)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-md bg-muted" aria-label={`Open the slide at ${clock(shownAt)} full size`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src(current)} alt={`Slide at ${clock(shownAt)}`} className="aspect-video w-full object-contain" />
      </a>
      <div className="min-w-0 space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {currentRanges.length > 1 ? <label className="flex flex-wrap items-center gap-2">
            <span className="font-medium">On screen ({currentRanges.length} times)</span>
            <select className="min-h-9 rounded-md border bg-background px-2 tabular-nums" value={active.appearance}
              onChange={event => setActive({ slide: active.slide, appearance: Number(event.target.value) })}>
              {currentRanges.map((range, index) => <option key={range.start} value={index}>{clock(range.start)}–{clock(range.end)}</option>)}
            </select>
          </label> : <p className="tabular-nums">On screen from {clock(selected.start)} to {clock(selected.end)}</p>}
          {videoId ? <a href={`https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(selected.start)}s`} target="_blank" rel="noopener noreferrer"
            className="text-primary underline underline-offset-2">Watch at {clock(selected.start)}</a> : null}
          <StarButton kind="slide" id={current.occurrences ? `${transcriptionId}:${current.frame_index}:${shownAt}` : `f${current.frame_index}`}
            at={Math.floor(shownAt)} label={`the slide at ${clock(shownAt)}`} excerpt={(readable ? current.ocr_text : around) || `Slide at ${clock(shownAt)}`} />
        </div>
        <div><p className="text-xs font-medium text-muted-foreground">Said around then</p><p className="break-words">{around || "Nothing was said."}</p></div>
        <div><p className="text-xs font-medium text-muted-foreground">Text on the slide</p>
          <p className="break-words">{readable ? current.ocr_text : "No readable text (a picture, or the text was too small)."}</p>
        </div>
      </div>
    </div>
  </div>;
}
