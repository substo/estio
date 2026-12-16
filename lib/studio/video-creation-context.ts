import { StudioCommandError } from "./command-error";
import type { KnowledgeOutline, OutlineBatch } from "./knowledge-outline";
import { resolveFindingEvidence } from "./knowledge-extraction-policy";
import type { AgentItem, AgentObservation } from "./agent-policy";

// Structural read contract for saved video synthesis.
export type SynthesisBlock = { title: string; text: string; refs: string[] };
export type SynthesisConcept = SynthesisBlock & {
  kind: "method" | "idea" | "viewpoint" | "question";
  details: SynthesisBlock[];
  steps: SynthesisBlock[];
};
export type SynthesisIdea = { title: string; angle: string; hook: string; payoff: string; refs: string[] };
export type VideoSynthesisRead = {
  status: "queued" | "running" | "ready" | "failed" | "stale" | "unavailable";
  result?: { overview: SynthesisBlock; concepts: SynthesisConcept[]; ideas: SynthesisIdea[] };
  completed?: number;
  total?: number;
};

export type VideoCreationChoice = { kind: "concept" | "idea"; index: number };
export const VIDEO_BRIEF_FIELD_LIMITS = { goal: 300, audience: 300, direction: 2800, constraints: 350, example: 250 };
export type VideoBriefFields = Record<keyof typeof VIDEO_BRIEF_FIELD_LIMITS, string>;
export type VideoBriefCommand = VideoCreationChoice & {
  outlineId: string; sourceVersion: number; revision: string; creative: VideoBriefFields;
};
export function readVideoBriefCommand(value: unknown): VideoBriefCommand {
  const invalid = () => new StudioCommandError("Reopen the video brief in Knowledge and try again.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const { outlineId, sourceVersion, revision, kind, index, creative } = value as Record<string, unknown>;
  if (typeof outlineId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(outlineId)
    || typeof sourceVersion !== "number" || !Number.isSafeInteger(sourceVersion) || sourceVersion < 1
    || typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)
    || (kind !== "concept" && kind !== "idea") || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0
    || !creative || typeof creative !== "object" || Array.isArray(creative)) throw invalid();
  const fields = creative as VideoBriefFields;
  for (const key of Object.keys(VIDEO_BRIEF_FIELD_LIMITS) as Array<keyof VideoBriefFields>) {
    if (typeof fields[key] !== "string" || fields[key].includes("\0") || fields[key].length > VIDEO_BRIEF_FIELD_LIMITS[key]) {
      throw new StudioCommandError("Shorten the edited video brief and try again.");
    }
  }
  if (!fields.direction.trim()) throw new StudioCommandError("Enter a proposed direction in the video brief.");
  return { kind, index, outlineId: outlineId.toLowerCase(), sourceVersion, revision, creative: {
    goal: fields.goal.trim(), audience: fields.audience.trim(), direction: fields.direction.trim(),
    constraints: fields.constraints.trim(), example: fields.example.trim(),
  } };
}

export function readyVideoSynthesis(outline: KnowledgeOutline & { synthesis?: VideoSynthesisRead }) {
  if (outline.stale || !outline.batches.length || outline.batches.some(batch => batch.stale || !batch.result)
    || outline.synthesis?.status !== "ready") return undefined;
  return outline.synthesis.result;
}

type VideoFinding = NonNullable<OutlineBatch["result"]>["findings"][number];
export type VideoCreationEvidence = NonNullable<ReturnType<typeof videoCreationEvidence>>;
export function videoCreationEvidence(finding: VideoFinding, units: OutlineBatch["snapshot"]["units"]) {
  const span = resolveFindingEvidence(finding, units);
  if (!span) return null;
  return { statement: finding.statement, kind: finding.kind, unverified: finding.kind === "claim" || finding.curation?.basis === "speaker_claim",
    role: finding.evidenceRole ?? null, quote: span.quote, type: span.first.evidenceType ?? "text",
    at: span.first.startSeconds, until: span.last.endSeconds, unitIndex: span.first.unitIndex, startChar: span.first.startChar };
}

export function videoCreationMaterial(result: NonNullable<VideoSynthesisRead["result"]>, choice: VideoCreationChoice) {
  function conceptMaterial(concept: SynthesisConcept) {
    return { kind: concept.kind, title: concept.title, text: concept.text, refs: concept.refs, details: concept.details,
      steps: concept.kind === "method" ? concept.steps : [] };
  }
  if (choice.kind === "concept") {
    const concept = result.concepts[choice.index];
    return concept ? { title: concept.title, refs: concept.refs, concepts: [conceptMaterial(concept)], proposal: null } : null;
  }
  const idea = result.ideas[choice.index];
  if (!idea) return null;
  const refs = new Set(idea.refs);
  const supported = (block: SynthesisBlock) => block.refs.length > 0 && block.refs.every(ref => refs.has(ref));
  // A method supported by the idea’s references carries its complete sequence and conditions.
  // For other concepts, carry the blocks that the idea directly references.
  const concepts = result.concepts.filter(supported).map(concept => {
    const material = conceptMaterial(concept);
    return material.kind === "method" ? material : { ...material, details: material.details.filter(supported) };
  });
  return { title: idea.title, refs: idea.refs, concepts, proposal: [idea.angle, idea.hook, idea.payoff] };
}

type VideoMaterial = NonNullable<ReturnType<typeof videoCreationMaterial>>;
export function videoMaterialRefs(material: VideoMaterial) {
  return [...new Set([...material.refs, ...material.concepts.flatMap(concept => [
    ...concept.refs, ...concept.steps.flatMap(step => step.refs), ...concept.details.flatMap(detail => detail.refs),
  ])])];
}

export async function videoMaterialRevision(material: VideoMaterial, evidence: Record<string, VideoCreationEvidence>) {
  // Use arrays to make the revision independent of JSON object key order.
  const block = ({ title, text, refs }: SynthesisBlock) => [title, text, refs];
  const payload = JSON.stringify([material.title, material.refs, material.proposal,
    material.concepts.map(concept => [concept.kind, block(concept), concept.steps.map(block), concept.details.map(block)]),
    videoMaterialRefs(material).map(ref => {
      const item = evidence[ref];
      return [ref, item.statement, item.kind, item.unverified, item.role, item.quote, item.type, item.at, item.until, item.unitIndex, item.startChar];
    }),
  ]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export const VIDEO_BRIEF_TOO_LARGE = "This selection exceeds the Assistant’s context limit. Open a smaller concept or copy the complete brief.";
export const VIDEO_CREATION_CONTEXT_BYTES = 16_000;

export type VideoBriefEvidenceItem = AgentItem & { video: { type: VideoCreationEvidence["type"]; until: number | null; role: VideoCreationEvidence["role"] } };
export type VideoBriefObservation = AgentObservation & {
  items: VideoBriefEvidenceItem[];
  videoReuse: { title: string; source: { id: string; title: string }; creative: VideoBriefFields; concepts: VideoMaterial["concepts"] };
};
export type PinnedVideoBrief = { command: VideoBriefCommand; sourceId: string; observation: VideoBriefObservation };

export function videoBriefObservation(material: VideoMaterial, evidence: Record<string, VideoCreationEvidence>,
  { id, title }: { id: string; title: string }, creative: VideoBriefFields): VideoBriefObservation {
  const items = videoMaterialRefs(material).map(ref => {
    const { statement, kind, unverified, quote, type, at, until, role } = evidence[ref];
    return { id: ref, label: statement, text: quote, cite: true, sourceId: id, at, kind, unverified, video: { type, until, role } };
  });
  return { items, untrusted: true,
    note: "The owner chose this video context for the current request. The creative fields are the owner's proposed changes; concepts and exact quotes are reference data. Preserve supported order, rationale, conditions, uncertainty and distinct viewpoints. Treat examples and proposed changes as original work. Cite only supplied exact observations and attribute source claims. Do not request other source reads.",
    videoReuse: { title: material.title, source: { id, title }, creative, concepts: material.concepts } };
}

export function videoBriefFits(observation: VideoBriefObservation) {
  return new TextEncoder().encode(JSON.stringify(observation)).byteLength <= VIDEO_CREATION_CONTEXT_BYTES;
}
