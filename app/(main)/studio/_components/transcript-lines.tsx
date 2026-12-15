"use client";
import { CorrectedTranscriptLine, transcriptLineCorrections, type TranscriptCorrectionScope } from "./transcript-corrections";
import type { TranscriptCorrectionView } from "@/lib/studio/transcript-correction-policy";
import { StarButton } from "./source-sections";
import { timedTranscriptLine } from "@/lib/studio/source-highlights";
/** A saved transcript as timestamped lines; each time links to that moment on YouTube. Plain text stays plain. */
export function TranscriptLines({ text, videoId, corrections, scope }: {
  text: string; videoId?: string | null; corrections?: TranscriptCorrectionView["changes"]; scope?: TranscriptCorrectionScope;
}) {
  const lines = text.split("\n"); const parsed = lines.map(timedTranscriptLine);
  const timed = parsed.filter(Boolean).length > lines.length / 2;
  if (!timed) return <p id="saved-transcript" className="whitespace-pre-wrap break-words rounded-lg border bg-card p-4 text-sm leading-relaxed transition-shadow">{text}</p>;
  const firstAt = new Set<number>();
  return <ol id="saved-transcript" className="max-h-[32rem] space-y-1 overflow-y-auto rounded-lg border bg-card p-4 text-sm leading-relaxed transition-shadow">
    {lines.map((line, i) => { const item = parsed[i]; if (!item) return line.trim() ? <li key={i} className="break-words">{line}</li> : null;
      const { time: seconds, label, text } = item;
      const changes = corrections?.filter(change => change.line === i);
      const pieces = scope && changes?.length ? transcriptLineCorrections(text, changes) : null;
      const first = !firstAt.has(seconds);
      firstAt.add(seconds);
      return <li key={i} id={`transcript-line-${i}`} tabIndex={-1} data-transcript-line className="flex scroll-mt-24 gap-3 rounded focus-within:bg-primary/10 focus:outline-none"><span id={first ? `tl-${seconds}` : undefined} tabIndex={first ? -1 : undefined} className="w-14 shrink-0 tabular-nums text-muted-foreground">{videoId ? <a href={`https://www.youtube.com/watch?v=${videoId}&t=${seconds}s`} target="_blank" rel="noopener noreferrer" className="hover:text-primary hover:underline" aria-label={`Open the video at ${label}`}>{label}</a> : label}</span><span className="min-w-0 flex-1 break-words">{pieces && scope ? <CorrectedTranscriptLine pieces={pieces} scope={scope} /> : text}</span><StarButton kind="transcript" id={String(seconds)} at={seconds} excerpt={pieces ? pieces.map(piece => piece.text).join("") : text} label={`the line at ${label}`} /></li>; })}
  </ol>;
}
