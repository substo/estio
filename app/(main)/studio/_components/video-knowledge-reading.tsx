"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Field } from "@/components/form/content";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { splitParagraphs, type SummaryView } from "@/lib/studio/source-highlights";
import { VideoQuotePreview } from "./video-quote-preview";
import {
  videoAdaptationDraft, videoAdaptationGoal,
  type VideoChapter, type VideoDraftScope, type VideoStage, type VideoTakeaway, type VideoTakeawaysView,
} from "./video-takeaways-view";

const disclosure = "cursor-pointer rounded-form-field focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";

export function VideoSavedSummary({ summary }: { summary: Pick<SummaryView, "text" | "basis" | "status"> }) {
  const text = summary.text.trim();
  if (!text) return <p className="text-sm text-form-muted">No saved summary yet.</p>;
  const sentences = typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter("und", { granularity: "sentence" }).segment(text), part => part.segment.trim())
    : splitParagraphs(text);
  const lead = sentences.slice(0, 2).join(" ");
  const clipped = lead.length > 360 ? lead.slice(0, 359).replace(/\s+\S*$/u, "") + "…" : lead;
  return <section aria-label="Video summary" className="space-y-2 rounded-form-block bg-form-soft px-4 py-3 [overflow-wrap:anywhere]">
    <h4 className="text-sm font-semibold">Summary</h4>
    <p className="text-[0.9375rem] leading-relaxed text-form-ink">{clipped}</p>
    {summary.basis ? <p className="text-xs text-form-muted">{summary.basis}</p> : null}
    {summary.status === "stale" ? <p className="text-xs text-form-muted">This summary uses an earlier version of the saved text.</p> : null}
    {sentences.length > 2 || clipped !== lead ? <details className="text-sm">
      <summary className={`${disclosure} min-h-10 w-fit content-center text-form-accent`}>Full summary</summary>
      <p className="whitespace-pre-wrap pb-1 leading-relaxed">{text}</p>
    </details> : null}
  </section>;
}

function Point({ point, videoId, stageTitle }: { point: VideoTakeaway; videoId?: string; stageTitle: string }) {
  const topic = point.path[point.path.length - 1];
  const example = point.kind === "example" || point.curation?.basis === "example";
  return <div className="min-w-0 [overflow-wrap:anywhere]">
    {point.path.length > 1 && topic !== stageTitle ? <p className="text-xs font-medium text-form-muted">{topic}</p> : null}
    <p className="text-sm leading-relaxed">
      <span>{point.statement}</span>{" "}
      {point.citations.map(citation => <VideoQuotePreview key={`${citation.index}:${citation.quote}`} citation={citation} videoId={videoId} />)}
    </p>
    {point.unverified ? <p className="text-xs text-form-muted">Claim from the source. It needs checking.</p>
      : example ? <p className="text-xs text-form-muted">Example from the source</p> : null}
    {point.alternateStatements?.length ? <details className="text-sm text-form-muted">
      <summary className={`${disclosure} min-h-10 w-fit content-center`}>Other saved wording</summary>
      <ul className="list-disc space-y-1 pl-4">{point.alternateStatements.map(text => <li key={text}>{text}</li>)}</ul>
    </details> : null}
  </div>;
}

function Stage({ stage, workflow, initialOpen, stepStart, videoId }: {
  stage: VideoStage; workflow: boolean; initialOpen: boolean; stepStart: number; videoId?: string;
}) {
  const [open, setOpen] = useState(initialOpen);
  const title = stage.title;
  const examplesByStep = new Map(stage.steps.map(step => [step.point.key, step.examples]));
  const attached = new Set(stage.steps.flatMap(step => step.examples.map(example => example.key)));
  const label = `${stage.points.length} ${stage.points.length === 1 ? "point" : "points"}${stage.time ? ` · ${stage.time}` : ""}`;

  function pointItem(point: VideoTakeaway) {
    const examples = examplesByStep.get(point.key);
    return <li key={point.key} className="min-w-0">
      <Point point={point} stageTitle={title} videoId={videoId} />
      {examples?.length ? <ul aria-label="Related examples" className="mt-1 space-y-1 border-l border-form-line pl-3">
        {examples.map(example => <li key={example.key}><Point point={example} stageTitle={title} videoId={videoId} /></li>)}
      </ul> : null}
    </li>;
  }

  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="group min-w-0 rounded-form-field bg-form-soft">
    <summary className={`${disclosure} flex min-h-11 list-none items-start gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden`}>
      <ChevronDown aria-hidden="true" className="mt-0.5 size-4 shrink-0 -rotate-90 group-open:rotate-0" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="font-semibold">{title}</span>
          <span className="text-xs tabular-nums text-form-muted">{label}</span>
        </span>
        {stage.lead.statement !== title ? <span className="mt-0.5 line-clamp-2 text-sm text-form-muted group-open:hidden">
          {stage.lead.unverified ? "Source claim · " : ""}{stage.lead.statement}
        </span> : null}
      </span>
    </summary>
    <div className="space-y-2 px-3 pb-3 sm:pl-9">
      {workflow && stage.steps.length ? <ol start={stepStart} aria-label="Workflow steps"
        className="list-decimal space-y-2 pl-4 marker:font-semibold">{stage.steps.map(step => pointItem(step.point))}</ol> : null}
      {workflow ? stage.details.length ? <ul aria-label="Supporting points" className="space-y-2">{stage.details.map(pointItem)}</ul> : null
        : <ul aria-label="Source points" className="space-y-2">{stage.points.filter(point => !attached.has(point.key)).map(pointItem)}</ul>}
    </div>
  </details>;
}

function AdaptChapter({ chapter, note, videoId }: { chapter: VideoChapter; note?: string; videoId?: string }) {
  const goalField = useRef<HTMLTextAreaElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const manualCopy = useRef<HTMLTextAreaElement>(null);
  const [opened, setOpened] = useState<{ chapter: VideoChapter; note?: string }>();
  const [scope, setScope] = useState<VideoDraftScope>("all");
  const [goal, setGoal] = useState(videoAdaptationGoal);
  const [edits, setEdits] = useState<Partial<Record<VideoDraftScope, string>>>({});
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean }>();
  const source = opened?.chapter ?? chapter;
  const sourceNote = opened ? opened.note : note;
  const scoped = source.stages.length > 1;
  const savedDraft = opened ? videoAdaptationDraft(source, { scope, note: sourceNote, videoId }) : "";
  const draft = edits[scope] ?? (scoped ? savedDraft : `${videoAdaptationGoal}\n\n${savedDraft}`);
  const prompt = scoped ? [goal, draft].filter(Boolean).join("\n\n") : draft;
  const copied = copyResult?.text === prompt ? copyResult.ok : undefined;

  useEffect(() => {
    if (copied !== false) return;
    const target = scoped ? manualCopy.current : field.current;
    target?.focus();
    target?.select();
  }, [copied, copyResult, scoped]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyResult({ text: prompt, ok: true });
    } catch {
      setCopyResult({ text: prompt, ok: false });
    }
  }

  return <Dialog onOpenChange={open => {
    if (open) {
      setOpened({ chapter, note });
      setScope(chapter.stages.length > 1 && !chapter.workflow ? "outline" : "all");
      setGoal(videoAdaptationGoal);
      setEdits({});
      setCopyResult(undefined);
    }
  }}>
    <DialogTrigger asChild>
      <Button type="button" className="min-h-10 shrink-0" variant="outline" size="sm">
        {chapter.workflow ? "Use this workflow" : "Draft a brief"}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-auto rounded-form-dialog"
      onOpenAutoFocus={event => {
        event.preventDefault();
        const target = goalField.current ?? field.current;
        target?.focus();
        target?.setSelectionRange(0, 0);
      }}>
      <DialogHeader>
        <DialogTitle>{source.workflow ? "Adapt this workflow" : "Draft a brief from this video"}</DialogTitle>
        <DialogDescription>Enter your goal and tool. Copy the prompt to use or edit elsewhere.</DialogDescription>
      </DialogHeader>
      {sourceNote ? <p className="text-sm text-form-muted">{sourceNote}</p> : null}
      {scoped ? <>
        <Field label="Goal and constraints">
          <textarea ref={goalField} className="fm-field !min-h-0" rows={3} value={goal}
            onChange={event => { setGoal(event.target.value); setCopyResult(undefined); }} />
        </Field>
        <Field label="Source scope" className="min-w-0">
          <select className="fm-field !w-full truncate" value={scope} onChange={event => {
            const value = event.target.value;
            setScope(value === "all" || value === "outline" ? value : Number(value));
            setCopyResult(undefined);
          }}>
            <option value="outline">Topic outline (partial)</option>
            <optgroup label="Focus on a section">
              {source.stages.map((stage, index) => <option key={index} value={index}>
                {stage.title}{stage.time ? ` · ${stage.time}` : ""}
              </option>)}
            </optgroup>
            <option value="all">All saved points</option>
          </select>
        </Field>
      </> : null}
      <Field label={scoped ? "Editable source prompt" : "Editable prompt"}
        hint={scoped ? "Copy includes your goal and constraints. Each scope keeps its own edits." : undefined}>
        <textarea ref={field} value={draft} className="fm-field !min-h-32 !resize-y"
          rows={scoped ? 5 : 8} spellCheck={false} onChange={event => {
            const value = event.target.value;
            setEdits(current => ({ ...current, [scope]: value }));
            setCopyResult(undefined);
          }} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={!prompt.trim()} onClick={() => void copy()}>Copy prompt</Button>
        <p role="status" className="text-sm text-form-muted">{copied === true ? "Copied." : copied === false ? "Copy is unavailable. Use your device’s copy command." : ""}</p>
      </div>
      {scoped && copied === false ? <Field label="Prompt for manual copy">
        <textarea ref={manualCopy} className="fm-field" rows={4} readOnly value={prompt} />
      </Field> : null}
    </DialogContent>
  </Dialog>;
}

export function VideoKnowledgeMap({ view, videoId }: { view: VideoTakeawaysView; videoId?: string }) {
  const id = useId();
  const [choice, setChoice] = useState<string>();
  const { chapters } = view;
  const chapter = chapters.find(item => item.key === choice) ?? chapters.find(item => item.workflow) ?? chapters[0];
  if (!chapter) return null;
  const note = view.stale ? "This draft uses an earlier version of the saved text."
    : view.saved < view.total ? "This draft uses the parts read so far." : undefined;
  let stepStart = 1;

  return <section aria-label="Video map" className="min-w-0 space-y-2">
    {chapters.length > 1 ? <nav aria-label="Video topics" className="flex max-w-full gap-1 overflow-x-auto p-1">
      {chapters.map(item => <button key={item.key} type="button" aria-pressed={item === chapter}
        aria-controls={id} onClick={() => setChoice(item.key)}
        className="fm-btn fm-btn--sm !min-h-10 !max-w-[min(100%,14rem)] !whitespace-normal text-left [overflow-wrap:anywhere] aria-pressed:bg-form-ink aria-pressed:text-form-canvas">
        {item.title}
      </button>)}
    </nav> : null}
    <div id={id} className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h4 className="font-semibold">{chapter.title}</h4>
          <p className="text-xs text-form-muted">{chapter.workflow ? "Workflow from the video" : "Points in source order"}
            {" · "}{chapter.count} {chapter.count === 1 ? "point" : "points"}</p>
        </div>
        <AdaptChapter key={chapter.key} chapter={chapter} note={note} videoId={videoId} />
      </header>
      <div className="space-y-2" key={chapter.key}>
        {chapter.stages.map((stage, index) => {
          const start = stepStart;
          stepStart += stage.steps.length;
          return <Stage key={index} stage={stage} workflow={chapter.workflow} initialOpen={chapter.count <= 4}
            stepStart={start} videoId={videoId} />;
        })}
      </div>
    </div>
  </section>;
}
