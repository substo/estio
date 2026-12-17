"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSourceTabActive } from "./source-tabs";
import { VideoBrainstorm } from "./video-brainstorm-dialog";
import { Bookmark, ChevronDown, X } from "lucide-react";
import {
  videoCreationMaterial, videoMaterialRefs, videoMaterialRevision,
  VIDEO_BRIEF_FIELD_LIMITS, type VideoBriefFields, type VideoCreationChoice,
  type VideoCreationEvidence, type VideoSynthesisRead, type SynthesisBlock, type SynthesisConcept,
} from "@/lib/studio/video-creation-context";
import { Field } from "@/components/form/content";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useOptionalKnowledgeChatPanel } from "./knowledge-chat-panel";
import { useOptionalSourceWorkspace } from "./source-workspace";
import { VideoQuotePreview } from "./video-quote-preview";
import { resolveVideoRefs, videoCreativeText, videoQuoteText } from "./video-reuse";
import type { VideoEvidence } from "./video-takeaways-view";

const disclosure = "cursor-pointer rounded-form-field focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";
const conceptLabel = { method: "Method", idea: "Idea", viewpoint: "Viewpoint", question: "Question" };

type Synthesis = NonNullable<VideoSynthesisRead["result"]>;
type Evidence = { citations: VideoEvidence; videoId?: string; outlineId: string;
  source?: { id: string; version: number; title: string }; findings: Record<string, VideoCreationEvidence> };

function References({ refs, citations, videoId }: Evidence & { refs: string[] }) {
  const { quotes, missing } = resolveVideoRefs(refs, citations);
  return <>
    {quotes.map(citation => <VideoQuotePreview key={citation.number} citation={citation} videoId={videoId} />)}
    {missing ? <span className="ml-1 text-xs text-form-muted">{quotes.length ? "Some quotes unavailable" : "Quotes unavailable"}</span> : null}
  </>;
}

function Block({ block, evidence }: { block: SynthesisBlock; evidence: Evidence }) {
  return <div className="space-y-0.5">
    {block.title ? <p className="font-semibold">{block.title}</p> : null}
    <p>{block.text} <References refs={block.refs} {...evidence} /></p>
  </div>;
}

type BriefDrafts = Map<string, VideoBriefFields>;

function ReuseBrief({ choice, result, evidence, scope, canCreate, drafts }: {
  choice: VideoCreationChoice; result: Synthesis; evidence: Evidence; scope: string; canCreate: boolean; drafts: BriefDrafts;
}) {
  const idea = choice.kind === "idea";
  const material = videoCreationMaterial(result, choice)!;
  const { title } = material;
  const id = `${scope}:${choice.kind}:${choice.index}`;
  const [fields, setFields] = useState<VideoBriefFields>(() => drafts.get(id) ?? {
    goal: "", audience: "", direction: idea ? `${material.proposal![0]}
Hook: ${material.proposal![1]}
Payoff: ${material.proposal![2]}` : "Adapt this concept to my goal.",
    constraints: "", example: "",
  });
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState<"copied" | "manual">();
  const goal = useRef<HTMLTextAreaElement>(null);
  const copyField = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef(false);
  const workspace = useOptionalSourceWorkspace();
  const panel = useOptionalKnowledgeChatPanel();
  const previous = workspace?.videoBrief;
  const refs = videoMaterialRefs(material);
  const { quotes, missing } = resolveVideoRefs(refs, evidence.citations);
  const source = evidence.source;
  const reuseAllowed = quotes.length > 0 && !missing && Boolean(fields.direction.trim());
  const fieldsFit = Object.entries(VIDEO_BRIEF_FIELD_LIMITS).every(([key, limit]) => fields[key as keyof VideoBriefFields].length <= limit);
  const replacing = Boolean(previous && (previous.scope !== scope || previous.command.kind !== choice.kind || previous.command.index !== choice.index
    || JSON.stringify(previous.command.creative) !== JSON.stringify(fields)));
  const copyText = () => {
    const cite = (keys: string[]) => resolveVideoRefs(keys, evidence.citations).quotes.map(quote => `[${quote.number}]`).join(" ");
    const blockText = ({ title: heading, text, refs }: SynthesisBlock) => [heading, text, cite(refs)].filter(Boolean).join(" ");
    const concepts = material.concepts.flatMap(concept => [
      blockText(concept),
      ...concept.steps.map((step, index) => `${index + 1}. ${blockText(step)}`),
      ...concept.details.map(blockText),
    ]);
    const findings = refs.map(ref => `${evidence.findings[ref].unverified ? "Attributed claim · " : ""}${evidence.findings[ref].statement} ${cite([ref])}`);
    return [title, videoCreativeText(fields), `From the source${source ? ` · ${source.title}` : ""}`, ...concepts, ...findings,
      ...quotes.map(quote => videoQuoteText(quote, evidence.videoId))].filter(Boolean).join("\n\n");
  };

  function update(key: keyof VideoBriefFields, value: string) {
    const edited = { ...fields, [key]: value };
    drafts.set(id, edited);
    setFields(edited);
    setCopyState(undefined);
    setError("");
  }
  async function openInStudio() {
    if (!workspace || !source || opening) return;
    setOpening(true);
    setError("");
    try {
      const revision = await videoMaterialRevision(material, evidence.findings);
      workspace.setVideoBrief({ scope, title, sourceId: source.id, command: {
        ...choice, outlineId: evidence.outlineId, sourceVersion: source.version, revision, creative: fields,
      } });
      handoff.current = true;
      setOpen(false);
    } catch {
      setError("Studio could not prepare this brief. Try again.");
    } finally { setOpening(false); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText());
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }
  useEffect(() => {
    if (copyState !== "manual") return;
    copyField.current?.focus();
    copyField.current?.select();
  }, [copyState]);

  return <Dialog open={open} onOpenChange={next => { if (!opening) { setOpen(next); setError(""); setCopyState(undefined); } }}>
    <DialogTrigger asChild>
      <Button ref={trigger} type="button" className="min-h-11 whitespace-normal text-left" size="sm" variant="outline">
        {idea ? "Develop this idea" : "Apply this concept"}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-auto rounded-form-dialog"
      onOpenAutoFocus={event => { event.preventDefault(); goal.current?.focus(); }}
      onCloseAutoFocus={event => {
        if (!handoff.current || !workspace || !panel) return;
        event.preventDefault();
        handoff.current = false;
        workspace.changeCreating(true);
        requestAnimationFrame(() => panel.show(trigger.current ?? undefined));
      }}>
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
        <DialogDescription>{canCreate ? "Edit the brief before opening it in the source Assistant." : "Adapt the brief to your goal and tool."}</DialogDescription>
      </DialogHeader>
      <Field label="Goal">
        <textarea ref={goal} className="fm-field !min-h-0" rows={2} maxLength={VIDEO_BRIEF_FIELD_LIMITS.goal} value={fields.goal}
          onChange={event => update("goal", event.target.value)} />
      </Field>
      <Field label="Audience">
        <input className="fm-field" maxLength={VIDEO_BRIEF_FIELD_LIMITS.audience} value={fields.audience}
          onChange={event => update("audience", event.target.value)} />
      </Field>
      <Field label={idea ? "Proposed angle, hook and payoff" : "Proposed change"}>
        <textarea className="fm-field !min-h-0" rows={4} maxLength={VIDEO_BRIEF_FIELD_LIMITS.direction} value={fields.direction}
          onChange={event => update("direction", event.target.value)} />
      </Field>
      <Field label="Tool and constraints">
        <textarea className="fm-field !min-h-0" rows={2} maxLength={VIDEO_BRIEF_FIELD_LIMITS.constraints} value={fields.constraints}
          onChange={event => update("constraints", event.target.value)} />
      </Field>
      <Field label="Your example (optional)">
        <input className="fm-field" maxLength={VIDEO_BRIEF_FIELD_LIMITS.example} value={fields.example} onChange={event => update("example", event.target.value)} />
      </Field>
      <div className="space-y-1 rounded-form-field bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
        <p className="font-semibold">From the source</p>
        {material.concepts.map((concept, index) => <div key={index} className="space-y-2">
          <Block block={concept} evidence={evidence} />
          {concept.steps.length ? <ol aria-label="Method steps" className="list-decimal space-y-2 pl-5">
            {concept.steps.map((step, index) => <li key={index}><Block block={step} evidence={evidence} /></li>)}
          </ol> : null}
          {concept.details.map((detail, index) => <Block key={index} block={detail} evidence={evidence} />)}
        </div>)}
        {idea ? <ul className="space-y-1">
          {refs.map(ref => <li key={ref}>{evidence.findings[ref]?.statement} <References refs={[ref]} {...evidence} /></li>)}
        </ul> : null}
      </div>
      {missing || !quotes.length ? <p role="status" className="text-sm text-form-muted">This brief needs its saved quotes before you can reuse it.</p> : null}
      {canCreate && !fieldsFit ? <p role="status" className="text-sm text-form-muted">
        Shorten the proposed direction to open the brief in Studio.
      </p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {canCreate && replacing ? <p className="text-sm text-form-muted">
        The Assistant already has a brief. Replace it to develop this direction.
      </p> : null}
      <div className="flex flex-wrap gap-2">
        {canCreate && workspace && panel && source ? <Button type="button" disabled={!reuseAllowed || !fieldsFit || opening}
          onClick={() => void openInStudio()}>{replacing ? "Replace brief in Studio" : "Open in Studio"}</Button> : null}
        <Button type="button" variant={canCreate ? "outline" : "default"} disabled={!reuseAllowed} onClick={() => void copy()}>Copy brief</Button>
      </div>
      {copyState ? <p role="status" className="text-sm text-form-muted">
        {copyState === "copied" ? "Brief copied." : "Copy is unavailable. Use your device’s copy command."}
      </p> : null}
      {copyState === "manual" ? <Field label="Brief for manual copy"><textarea ref={copyField} className="fm-field" rows={4} readOnly value={copyText()} /></Field> : null}
    </DialogContent>
  </Dialog>;
}

function Concept({ concept, result, evidence, scope, canReuse, canCreate, drafts, index, remember }: {
  concept: SynthesisConcept; result: Synthesis; evidence: Evidence; scope: string; canReuse: boolean; canCreate: boolean; drafts: BriefDrafts; index: number; remember?: React.ReactNode;
}) {
  const material = videoCreationMaterial(result, { kind: "concept", index });
  const points = material ? videoMaterialRefs(material).filter(ref => evidence.findings[ref]) : [];
  const steps = concept.kind === "method" && concept.steps.length > 0 && concept.steps.every(step =>
    step.refs.length > 0 && !resolveVideoRefs(step.refs, evidence.citations).missing) ? concept.steps : [];
  return <details className="group min-w-0 rounded-form-block border border-form-line [overflow-wrap:anywhere]">
    <summary className={`${disclosure} flex min-h-11 list-none items-start gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden`}>
      <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 -rotate-90 group-open:rotate-0" />
      <span className="min-w-0">
        <span className="block text-xs font-medium text-form-muted">{conceptLabel[concept.kind]}</span>
        <span className="block font-semibold">{concept.title}</span>
      </span>
    </summary>
    <div className="space-y-3 px-3 pb-3 text-sm leading-relaxed sm:pl-9">
      <p>{concept.text} <References refs={concept.refs} {...evidence} /></p>
      {steps.length ? <ol aria-label="Method steps" className="list-decimal space-y-2 pl-5 marker:font-semibold">
        {steps.map((step, index) => <li key={index}><Block block={step} evidence={evidence} /></li>)}
      </ol> : null}
      {concept.details.map((detail, index) => <Block key={index} block={detail} evidence={evidence} />)}
      {points.length ? <details className="border-t border-form-line pt-2">
        <summary className={disclosure + " py-2 font-medium"}>Supporting points ({points.length})</summary>
        <ul className="space-y-2">{points.map(ref => <li key={ref}>
          {evidence.findings[ref].unverified ? "Reported in the video · " : ""}{evidence.findings[ref].statement}
          <References refs={[ref]} {...evidence} />
        </li>)}</ul>
      </details> : null}
      {canReuse ? <ReuseBrief choice={{ kind: "concept", index }} result={result}
        evidence={evidence} scope={scope} canCreate={canCreate} drafts={drafts} /> : null}
      {remember}
    </div>
  </details>;
}

function useVideoSuggestions({ result, scope, storageKey, canReuse, canCreate, evidence, drafts }: {
  result: Synthesis; scope: string; storageKey?: string; canReuse: boolean; canCreate: boolean; evidence: Evidence; drafts: BriefDrafts;
}) {
  const { ideas } = result;
  const heading = useId();
  const [shortlist, setShortlist] = useState<number[]>([]);
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [notice, setNotice] = useState("");
  const undo = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ id: number; index: number; x: number; y: number } | null>(null);
  const dismissKey = storageKey && storageKey + ":dismissed";
  useEffect(() => {
    function read(key?: string) {
      if (!key) return [];
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(saved)) return [...new Set<number>(saved.filter(index => Number.isInteger(index) && index >= 0 && index < ideas.length))];
      } catch { /* Optional browser storage. */ }
      return [];
    }
    const hidden = read(dismissKey);
    setDismissed(hidden);
    setShortlist(read(storageKey));
  }, [storageKey, dismissKey, ideas.length]);
  function store(key: string | undefined, list: number[]) {
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(list)); }
    catch { setNotice("Your choices will only last until you leave this page."); }
  }
  function toggle(index: number) {
    const next = shortlist.includes(index) ? shortlist.filter(item => item !== index) : [...shortlist, index];
    setShortlist(next);
    store(storageKey, next);
  }
  function dismiss(index: number) {
    const next = [...dismissed, index];
    setDismissed(next);
    store(dismissKey, next);
    requestAnimationFrame(() => undo.current?.focus({ preventScroll: true }));
  }
  function restore(index: number) {
    const next = dismissed.filter(i => i !== index);
    setDismissed(next);
    store(dismissKey, next);
    requestAnimationFrame(() => document.getElementById(heading + "-" + index)?.focus({ preventScroll: true }));
  }
  const activeShortlist = shortlist.filter(index => !dismissed.includes(index));
  const last = dismissed.at(-1);
  const archive = ideas.length ? <details className="space-y-2 text-sm" aria-label="Video analysis suggestions">
      <summary className={disclosure + " py-2 text-form-muted"}>Original video suggestions ({ideas.length})</summary>
      <p className="text-xs text-form-muted">These came from the video analysis. Open Brainstorm for your rounds and feedback.</p>
    {activeShortlist.length && canReuse ? <p role="status" className="text-xs text-form-muted">{activeShortlist.length} on your shortlist in this browser</p> : null}
    {ideas.length > dismissed.length ? <div className="divide-y divide-form-line border-y border-form-line">
      {ideas.map((idea, index) => dismissed.includes(index) ? null : <article key={index} className="relative min-w-0 text-sm [overflow-wrap:anywhere]">
        <details className="group">
          <summary id={heading + "-" + index} className={disclosure + " flex min-h-12 touch-pan-y touch-pinch-zoom list-none items-center gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden " + (canReuse ? "mr-24" : "")}
            onPointerDown={event => {
              if (!canReuse || !event.isPrimary || event.pointerType !== "touch") return;
              swipe.current = { id: event.pointerId, index, x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerCancel={() => { swipe.current = null; }}
            onPointerUp={event => {
              const start = swipe.current;
              swipe.current = null;
              if (!canReuse || !start || start.id !== event.pointerId || start.index !== index) return;
              const dx = start.x - event.clientX;
              if (dx > 60 && dx > 2 * Math.abs(event.clientY - start.y)) {
                event.preventDefault();
                dismiss(index);
              }
            }}>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 -rotate-90 group-open:rotate-0" />
            <span>{idea.title}</span>
          </summary>
          <div className="max-w-[72ch] space-y-2 pb-3 pl-6">
            <p>{idea.angle}</p>
            <dl className="space-y-1">
              <div><dt className="inline font-medium">Hook</dt>{" · "}<dd className="inline">{idea.hook}</dd></div>
              <div><dt className="inline font-medium">Payoff</dt>{" · "}<dd className="inline">{idea.payoff}</dd></div>
            </dl>
            <div className="flex flex-wrap items-center gap-x-1 text-xs text-form-muted">
              Source inspiration <References refs={idea.refs} {...evidence} />
            </div>
            {canReuse ? <ReuseBrief choice={{ kind: "idea", index }} result={result}
              evidence={evidence} scope={scope} canCreate={canCreate} drafts={drafts} /> : null}
          </div>
        </details>
        {canReuse ? <div className="absolute right-0 top-0.5 flex">
          <Button type="button" variant="ghost" size="icon" aria-pressed={shortlist.includes(index)} aria-label={`Shortlist ${idea.title}`}
            title="Shortlist" className="size-11" onClick={() => toggle(index)}>
            <Bookmark aria-hidden="true" className={shortlist.includes(index) ? "size-4 fill-current" : "size-4"} />
          </Button>
          <Button type="button" variant="ghost" size="icon" aria-label={`Dismiss ${idea.title}`} title="Dismiss idea"
            className="size-11" onClick={() => dismiss(index)}><X aria-hidden="true" className="size-4" /></Button>
        </div> : null}
      </article>)}
    </div> : <p className="text-sm text-form-muted">{ideas.length ? "All ideas dismissed." : "No suggestions are available for this read."}</p>}
    {last !== undefined && canReuse ? <div className="flex flex-wrap items-center gap-2 text-sm text-form-muted">
      <details className="min-w-0 [overflow-wrap:anywhere]">
        <summary className={disclosure + " py-2"}>Dismissed ({dismissed.length})</summary>
        {dismissed.map(index => <div key={index} className="flex items-center justify-between gap-2">
          {ideas[index].title}
          <Button type="button" size="sm" variant="ghost" onClick={() => restore(index)}>Restore</Button>
        </div>)}
      </details>
      <Button ref={undo} type="button" size="sm" variant="ghost" onClick={() => restore(last)}>Undo</Button>
    </div> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </details> : null;
  return { archive, dismissed: dismissed.map(i => ideas[i].title), shortlist: activeShortlist.map(i => ideas[i].title) };
}

type ReaderProps = {
  reading: (archive: React.ReactNode) => React.ReactNode;
  result: Synthesis; citations: VideoEvidence; findings: Evidence["findings"]; source?: Evidence["source"];
  outlineId: string; videoId?: string; scope: string; personalScope?: string; brandScope?: string; brandName?: string; canReuse: boolean; canCreate: boolean; drafts: BriefDrafts;
  remember?: (index: number, title: string) => React.ReactNode;
};

export function VideoSynthesisReader(props: ReaderProps) {
  // A changed identity or source invalidates the open panel, pending requests and microphone session.
  const key = JSON.stringify([props.personalScope, props.brandScope, props.scope, props.outlineId, props.source?.id, props.source?.version]);
  return <Reader key={key} {...props} />;
}

function Reader({ reading, result, citations, findings, source, outlineId, videoId, scope, personalScope, brandScope, brandName, canReuse, canCreate, drafts, remember }: ReaderProps) {
  const evidence = { citations, findings, source, videoId, outlineId };
  const dock = useOptionalKnowledgeChatPanel();
  const workspace = useOptionalSourceWorkspace();
  const active = useSourceTabActive() && !workspace?.creating;
  const enabled = active && canReuse && canCreate && Boolean(source);
  const setMode = dock?.setModeActive;
  // A new read or a change of source cannot leave an empty dock over the regular chat.
  useLayoutEffect(() => {
    if (enabled && setMode) return () => setMode(false);
  }, [enabled, setMode]);
  const storageKey = personalScope ? `studio:video-shortlist:${personalScope}:${scope}` : undefined;
  const { archive, dismissed, shortlist } = useVideoSuggestions({ result, scope, storageKey, canReuse, canCreate, evidence, drafts });
  const triggerId = useId();
  return <div className="min-w-0 space-y-4">
    <section aria-label="Video overview" className="space-y-2 rounded-form-block bg-form-ink p-4 text-form-canvas [overflow-wrap:anywhere] sm:p-5">
      <h4 className="text-lg font-semibold leading-snug sm:text-xl">{result.overview.title}</h4>
      <p className="text-sm leading-relaxed">{result.overview.text}</p>
      <div className="w-fit rounded-form-field bg-form-surface px-1 text-form-ink"><References refs={result.overview.refs} {...evidence} /></div>
    </section>
    {result.concepts.length ? <section aria-label="Connected concepts" className="space-y-2">
      <h4 className="font-semibold">Connected concepts</h4>
      {result.concepts.map((concept, index) => <Concept key={index} concept={concept} result={result} evidence={evidence} scope={scope} canReuse={canReuse} canCreate={canCreate} drafts={drafts} index={index} remember={remember?.(index, concept.title)} />)}
    </section> : null}
    {reading(archive)}
    {dock?.modeHost && canReuse && canCreate && source ? createPortal(
      <section aria-label="Brainstorm" hidden={!active} className={dock.modeActive ? "min-h-0 min-w-0 flex-1 flex-col [&:not([hidden])]:flex" : "min-w-0"}>
        <VideoBrainstorm triggerId={triggerId} brandName={brandName}
          brandScope={brandScope} result={result} sessionKey={storageKey && storageKey + ":rounds"}
          evidence={{ ...evidence, source }} open={dock.modeActive} onOpen={dock.setModeActive}
          visible={active && dock.open} dismissed={dismissed} shortlist={shortlist} />
      </section>, dock.modeHost) : null}
  </div>;
}
