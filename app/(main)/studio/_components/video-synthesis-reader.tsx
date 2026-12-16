"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Bookmark, ChevronDown } from "lucide-react";
import {
  videoBriefFits, videoBriefObservation, videoCreationMaterial, videoMaterialRefs, videoMaterialRevision,
  VIDEO_BRIEF_FIELD_LIMITS, VIDEO_BRIEF_TOO_LARGE, type VideoBriefFields, type VideoCreationChoice,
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
  const studioFits = !source || !reuseAllowed || videoBriefFits(videoBriefObservation(material, evidence.findings, source, fields));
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
      {canCreate && (!studioFits || !fieldsFit) ? <p role="status" className="text-sm text-form-muted">
        {fieldsFit ? VIDEO_BRIEF_TOO_LARGE : "Shorten the proposed direction to open the brief in Studio."}
      </p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {canCreate && replacing ? <p className="text-sm text-form-muted">
        The Assistant already has a brief. Replace it to develop this direction.
      </p> : null}
      <div className="flex flex-wrap gap-2">
        {canCreate && workspace && panel && source ? <Button type="button" disabled={!reuseAllowed || !studioFits || !fieldsFit || opening}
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
      {canReuse ? <ReuseBrief choice={{ kind: "concept", index }} result={result}
        evidence={evidence} scope={scope} canCreate={canCreate} drafts={drafts} /> : null}
      {remember}
    </div>
  </details>;
}

function Brainstorm({ result, scope, storageKey, canReuse, canCreate, evidence, drafts }: {
  result: Synthesis; scope: string; storageKey?: string; canReuse: boolean; canCreate: boolean; evidence: Evidence; drafts: BriefDrafts;
}) {
  const { ideas } = result;
  const heading = useId();
  const [shortlist, setShortlist] = useState<number[]>([]);
  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(saved)) setShortlist(saved.filter(index => Number.isInteger(index) && index >= 0 && index < ideas.length));
    } catch { /* Optional browser storage. */ }
  }, [storageKey, ideas.length]);
  function toggle(index: number) {
    const next = shortlist.includes(index) ? shortlist.filter(item => item !== index) : [...shortlist, index];
    setShortlist(next);
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the current shortlist on this page. */ }
    }
  }

  return <section aria-labelledby={heading} className="space-y-2">
    <header>
      <h4 id={heading} className="font-semibold">Brainstorm</h4>
      <p className="text-sm text-form-muted">New directions inspired by the source.{!ideas.length ? " No suggestions are available for this read." : ""}</p>
    </header>
    {shortlist.length && canReuse ? <p role="status" className="text-xs text-form-muted">{shortlist.length} on your shortlist in this browser</p> : null}
    {ideas.map((idea, index) => <article key={index} className="space-y-2 rounded-form-block border border-form-line p-3 text-sm [overflow-wrap:anywhere]">
      <h5 className="font-semibold">{idea.title}</h5>
      <p>{idea.angle}</p>
      <dl className="space-y-1">
        <div><dt className="inline font-medium">Hook</dt>{" · "}<dd className="inline">{idea.hook}</dd></div>
        <div><dt className="inline font-medium">Payoff</dt>{" · "}<dd className="inline">{idea.payoff}</dd></div>
      </dl>
      <div className="flex flex-wrap items-center gap-x-1 text-xs text-form-muted">
        Source inspiration <References refs={idea.refs} {...evidence} />
      </div>
      {canReuse ? <div className="flex flex-wrap items-center gap-2">
        <ReuseBrief choice={{ kind: "idea", index }} result={result}
          evidence={evidence} scope={scope} canCreate={canCreate} drafts={drafts} />
        <Button type="button" variant="ghost" size="sm" aria-pressed={shortlist.includes(index)} aria-label={`Shortlist ${idea.title}`}
          className="min-h-11" onClick={() => toggle(index)}>
          <Bookmark aria-hidden="true" className={shortlist.includes(index) ? "fill-current" : undefined} />{shortlist.includes(index) ? "Shortlisted" : "Shortlist"}
        </Button>
      </div> : null}
    </article>)}
  </section>;
}

export function VideoSynthesisReader({ result, citations, findings, source, outlineId, videoId, scope, personalScope, canReuse, canCreate, drafts, remember }: {
  result: Synthesis; citations: VideoEvidence; findings: Evidence["findings"]; source?: Evidence["source"];
  outlineId: string; videoId?: string; scope: string; personalScope?: string; canReuse: boolean; canCreate: boolean; drafts: BriefDrafts;
  remember?: (index: number, title: string) => React.ReactNode;
}) {
  const evidence = { citations, findings, source, videoId, outlineId };
  return <div className="min-w-0 space-y-5">
    <section aria-label="Video overview" className="space-y-2 rounded-form-block bg-form-ink p-4 text-form-canvas [overflow-wrap:anywhere] sm:p-5">
      <h4 className="text-lg font-semibold leading-snug sm:text-xl">{result.overview.title}</h4>
      <p className="text-sm leading-relaxed">{result.overview.text}</p>
      <div className="w-fit rounded-form-field bg-form-surface px-1 text-form-ink"><References refs={result.overview.refs} {...evidence} /></div>
    </section>
    {result.concepts.length ? <section aria-label="Connected concepts" className="space-y-2">
      <h4 className="font-semibold">Connected concepts</h4>
      {result.concepts.map((concept, index) => <Concept key={index} concept={concept} result={result} evidence={evidence} scope={scope} canReuse={canReuse} canCreate={canCreate} drafts={drafts} index={index} remember={remember?.(index, concept.title)} />)}
    </section> : null}
    <Brainstorm result={result} scope={scope} canReuse={canReuse} canCreate={canCreate} evidence={evidence} drafts={drafts}
      storageKey={personalScope ? `studio:video-shortlist:${personalScope}:${scope}` : undefined} />
  </div>;
}
