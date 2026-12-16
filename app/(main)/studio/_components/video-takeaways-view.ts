import {
  buildKnowledgeOutline, evidenceTime, type KnowledgeOutline, type OutlineTakeaway, type OutlineTopic,
} from "@/lib/studio/knowledge-outline";
import { resolveFindingEvidence } from "@/lib/studio/knowledge-extraction-policy";
import type { VideoSynthesisState } from "./video-reuse";
import { youtubeCitationHref } from "@/lib/studio/citation-navigation";

export type VideoCitation = OutlineTakeaway["citations"][number] & { number: number };
export type VideoEvidence = Record<string, VideoCitation & { selection: OutlineTakeaway["selection"] }>;

type VideoPoint = Pick<OutlineTakeaway, "key" | "statement" | "kind" | "unverified" | "curation" | "alternateStatements"> & {
  citations: VideoCitation[];
  path: string[];
};

function isExample(point: VideoPoint) {
  return point.kind === "example" || point.curation?.basis === "example";
}

function isStep(point: VideoPoint) {
  return point.kind === "method" && !point.unverified && !isExample(point);
}

function sourcePosition(point: VideoPoint) {
  return point.citations.reduce((first, citation) => citation.index < first.index ? citation : first);
}

const sameLabel = (label: string) => label.trim().replace(/\s+/gu, " ").toLowerCase();

function sharedDepth(a: string[], b: string[]) {
  const firstDifference = a.findIndex((part, index) => sameLabel(part) !== sameLabel(b[index] ?? ""));
  return firstDifference < 0 ? a.length : firstDifference;
}

// A method tag or a timestamp alone cannot establish a procedure. Require an explicit sequence in the
// saved evidence and a shared task from the outline. Keep the rest in source order for reading.
function hasOrderedWorkflow(points: VideoPoint[]) {
  const methods = points.filter(isStep);
  if (methods.length < 2) return false;
  const first = methods[0];
  const sameLeaf = first.path.length > 1 && methods.every(point =>
    first.path.length === point.path.length && sharedDepth(first.path, point.path) === first.path.length);
  const savedUses = new Set(methods.flatMap(point => point.curation ? [sameLabel(point.curation.use)] : []));
  const sameTask = savedUses.size <= 1 && (sameLeaf || (savedUses.size === 1 && methods.every(point => point.curation)));
  return sameTask && methods.every((point, index) => point.citations.some(citation => {
    const marker = /^\s*(\d{1,2})(?:[.)](?=\s)|、)/u.exec(citation.quote.normalize("NFKC"));
    return marker !== null && Number(marker[1]) === index + 1;
  }));
}

function topicPoints(topic: OutlineTopic, points: Map<string, VideoPoint>, parent: string[] = []): VideoPoint[] {
  const path = [...parent, topic.title];
  return [
    ...topic.takeaways.map(point => ({ ...points.get(point.key)!, path })),
    ...topic.branches.flatMap(branch => topicPoints(branch, points, path)),
  ];
}

// Keep source order across batches. Prefer a topic boundary near the size limit, without promoting singleton leaves.
function stageRanges(points: VideoPoint[]) {
  const ranges = [];
  for (let start = 0; start < points.length;) {
    let end = points.length;
    if (end - start > 10) {
      end = start + 7;
      const depthAt = (i: number) => sharedDepth(points[i - 1].path, points[i].path);
      for (let i = start + 5; i <= Math.min(start + 9, points.length - 4); i++) {
        if (depthAt(i) < depthAt(end)) end = i;
      }
    }
    ranges.push(points.slice(start, end));
    start = end;
  }
  return ranges;
}

function readingStage(points: VideoPoint[], topicTitle: string) {
  const steps = points.filter(isStep);
  const examplesByStep = new Map<string, VideoPoint[]>();
  const details = [];
  for (const [index, point] of points.entries()) {
    if (isStep(point)) continue;
    // Link examples only where saved usage or a more specific topic matches. Other examples stay in the same section.
    const match = isExample(point) ? steps.map(step => ({
      step,
      sameUse: Boolean(point.curation?.use && sameLabel(point.curation.use) === sameLabel(step.curation?.use ?? "")),
      depth: sharedDepth(point.path, step.path),
      distance: Math.abs(index - points.indexOf(step)),
    })).filter(candidate => candidate.sameUse || candidate.depth > 1)
      .sort((a, b) => Number(b.sameUse) - Number(a.sameUse) || b.depth - a.depth || a.distance - b.distance)[0] : undefined;
    if (match) examplesByStep.set(match.step.key, [...examplesByStep.get(match.step.key) ?? [], point]);
    else details.push(point);
  }
  const lead = steps.find(point => point.curation?.featured) ?? steps[0]
    ?? points.find(point => point.curation?.featured) ?? points[0];
  const shared = points.reduce((path, point) => path.slice(0, sharedDepth(path, point.path)), lead.path);
  const title = shared.length > 1 ? shared[shared.length - 1]
    : lead.curation?.use || lead.path[lead.path.length - 1] || topicTitle;
  const citations = points.flatMap(point => point.citations);
  const starts = citations.flatMap(citation => citation.start === null ? [] : [citation.start]);
  const ends = citations.flatMap(citation => citation.start === null ? [] : [citation.end ?? citation.start]);
  return {
    title,
    lead,
    points,
    steps: steps.map(point => ({ point, examples: examplesByStep.get(point.key) ?? [] })),
    details,
    time: starts.length ? evidenceTime(Math.min(...starts), Math.max(...ends)) : null,
  };
}

function readingMap(batches: KnowledgeOutline["batches"], synthesis: VideoSynthesisState["result"]) {
  const { topics, allTakeaways } = buildKnowledgeOutline(batches);
  let number = 0;
  const points = allTakeaways.map<VideoPoint>(({ key, statement, kind, unverified, curation, citations, alternateStatements }) => ({
    key, statement, kind, unverified, curation, alternateStatements, path: [],
    citations: citations.map(citation => ({ ...citation, number: ++number })),
  }));
  const byKey = new Map(points.map(point => [point.key, point]));
  const chapters = topics.map(topic => {
    const ordered = topicPoints(topic, byKey);
    const allTimed = ordered.every(point => sourcePosition(point).start !== null);
    ordered.sort((a, b) => {
      const first = sourcePosition(a);
      const second = sourcePosition(b);
      return (allTimed ? first.start! - second.start! : 0) || first.index - second.index || first.number - second.number;
    });
    const stages = stageRanges(ordered).map(range => readingStage(range, topic.title));
    const repeated = new Set(stages.filter((stage, index) => stages.findIndex(other => sameLabel(other.title) === sameLabel(stage.title)) !== index)
      .map(stage => sameLabel(stage.title)));
    return {
      key: topic.key,
      title: topic.title,
      workflow: hasOrderedWorkflow(ordered),
      count: ordered.length,
      stages: stages.map(stage => {
        const use = stage.lead.curation?.use;
        return repeated.has(sameLabel(stage.title)) && use && sameLabel(use) !== sameLabel(stage.title)
          ? { ...stage, title: `${stage.title} · ${use}` } : stage;
      }),
    };
  });
  const citations: VideoEvidence = {};
  if (!synthesis) return { pointCount: points.length, chapters, citations };
  const wanted = new Set([
    ...synthesis.overview.refs,
    ...synthesis.concepts.flatMap(concept => [concept, ...concept.details, ...concept.steps].flatMap(block => block.refs)),
    ...synthesis.ideas.flatMap(idea => idea.refs),
  ]);
  // A merged point can contain several immutable findings. Resolve each ref to its own quote.
  const numbers = new Map<string, number>();
  const citationKey = (citation: OutlineTakeaway["citations"][number]) =>
    JSON.stringify([citation.index, citation.quote, citation.type, citation.role, citation.start, citation.end, citation.startChar]);
  for (const point of points) {
    for (const citation of point.citations) {
      const key = citationKey(citation);
      if (!numbers.has(key)) numbers.set(key, citation.number);
    }
  }
  for (const batch of batches) {
    batch.result?.findings.forEach((finding, index) => {
      const ref = `finding:${batch.reviewId}:${index}`;
      if (!wanted.has(ref)) return;
      const span = resolveFindingEvidence(finding, batch.snapshot.units);
      if (!span || !finding.topicPath?.length) return;
      const citation = { quote: span.quote, role: finding.evidenceRole, index: span.first.unitIndex,
        type: span.first.evidenceType, start: span.first.startSeconds, end: span.last.endSeconds, startChar: span.first.startChar };
      const key = citationKey(citation);
      const citationNumber = numbers.get(key) ?? ++number;
      numbers.set(key, citationNumber);
      citations[ref] = { ...citation, number: citationNumber, selection: { reviewId: batch.reviewId, index } };
    });
  }
  return { pointCount: points.length, chapters, citations };
}

export type VideoChapter = ReturnType<typeof readingMap>["chapters"][number];
export type VideoStage = VideoChapter["stages"][number];
export type VideoTakeaway = VideoStage["points"][number];

export type VideoDraftScope = "all" | "outline" | number;

export const videoAdaptationGoal = [
  "My goal: [Describe what you want to make or learn.]",
  "My tool and constraints: [Enter your app, inputs and limits.]",
].join("\n");

export function videoAdaptationDraft(chapter: VideoChapter, { scope = "all", note, videoId }: {
  scope?: VideoDraftScope; note?: string; videoId?: string;
} = {}) {
  const reference = (point: VideoPoint) => {
    const times = [...new Set(point.citations.flatMap(citation => evidenceTime(citation.start, citation.end) ?? []))];
    const label = point.unverified ? "Source claim to verify: " : isExample(point) ? "Source example: " : "";
    return `${label}${point.statement}${times.length ? ` (${times.join(", ")})` : ""}`;
  };
  const detail = (point: VideoPoint) => [reference(point),
    ...(point.alternateStatements ?? []).map(text => `Other saved wording: ${text}`)].join("\n    ");
  const sectionIndex = typeof scope === "number" ? scope : 0;
  const section = typeof scope === "number" ? chapter.stages[sectionIndex] : undefined;
  let step = chapter.workflow ? chapter.stages.slice(0, sectionIndex).reduce((count, stage) => count + stage.steps.length, 0) : 0;
  const material = (section ? [section] : chapter.stages).map(stage => {
    if (scope === "outline") {
      const citation = sourcePosition(stage.lead);
      const href = videoId && citation.start !== null
        ? youtubeCitationHref(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, citation.start)
        : null;
      const heading = `- ${stage.title}${stage.time ? ` (${stage.time})` : ""}`;
      // Omit an overlong lead rather than cutting a claim before its qualification.
      const lead = stage.lead.statement.length <= 200 ? ` — ${reference(stage.lead)}` : "";
      return heading + lead + (href ? ` ${href}` : "");
    }
    if (!chapter.workflow) return [stage.title, ...stage.points.map(point => `- ${detail(point)}`)].join("\n");
    const steps = stage.steps.flatMap(({ point, examples }) => [
      `${++step}. ${detail(point)}`,
      ...examples.map(example => `   - ${detail(example)}`),
    ]);
    return [stage.title, ...steps, ...stage.details.map(point => `- ${detail(point)}`)].join("\n");
  }).join("\n\n");

  return [
    chapter.workflow
      ? "Adapt the source method to my goal and tool. Keep the order where it matters. Identify equivalent capabilities and flag gaps."
      : "Use the source points to draft a brief for my goal. Adapt relevant methods to my tool, explain what I can reuse, and keep independent suggestions separate.",
    "Use saved source material as reference. Label proposed changes and assumptions. Keep claims and examples attributed, and preserve disagreements and caveats.",
    ...(scope === "outline" ? [
      "This partial outline gives selected leads. Check the full source for caveats and any required order.",
    ] : chapter.workflow ? [] : ["Check the source before treating recording order as required."]),
    "",
    `Saved source material — ${chapter.title}`,
    ...(scope === "outline" ? ["Partial topic outline"] : section ? ["Selected section. Other sections are omitted."] : []),
    ...(note ? [note] : []),
    "",
    material,
  ].join("\n");
}

export function videoTakeawaysView(outline: KnowledgeOutline & { synthesis?: VideoSynthesisState }) {
  const { batches } = outline;
  const saved = batches.filter(batch => batch.result !== null);
  const reading = batches.filter(batch => !batch.result && batch.status === "running").length;
  const queued = batches.filter(batch => !batch.result && batch.status === "queued").length;
  const stopped = batches.length - saved.length - reading - queued;
  const snapshot = batches[0]?.snapshot;
  const stale = outline.stale || saved.some(batch => batch.stale);
  const complete = !stale && batches.length > 0 && saved.length === batches.length;
  const synthesis = outline.synthesis && (complete && outline.synthesis.status === "ready"
    ? outline.synthesis : { ...outline.synthesis, result: undefined });
  const failed = batches.findIndex(batch => batch.status === "failed" && !batch.result);
  const usesMac = outline.provider === "subscription" ||
    (outline.provider === "location_order" && outline.usesMac === true);
  const active = reading === 1 ? batches.find(batch => !batch.result && batch.status === "running") : undefined;
  const times = active?.snapshot.units.flatMap(unit => unit.startSeconds == null ? [] : [unit.startSeconds, unit.endSeconds ?? unit.startSeconds]) ?? [];

  return {
    id: outline.id,
    inputId: snapshot?.evidenceInputId,
    mode: snapshot?.evidenceMode,
    hasSlideText: batches.some(batch => batch.snapshot.units.some(unit => unit.evidenceType === "ocr")),
    usesMac,
    readingTime: times.length ? evidenceTime(Math.min(...times), Math.max(...times)) : null,
    total: batches.length,
    saved: saved.length,
    reading,
    queued,
    stopped,
    stale,
    waitReason: outline.waitReason,
    synthesis,
    ...readingMap(saved, synthesis?.result),
    retry: !stale && usesMac && failed >= 0
      ? { reviewId: batches[failed].reviewId, part: failed + 1 }
      : null,
    reviewIds: batches.map(batch => batch.reviewId),
  };
}

export type VideoTakeawaysView = ReturnType<typeof videoTakeawaysView>;

export function videoReadComplete(view: VideoTakeawaysView | null) {
  return Boolean(view && !view.stale && view.total > 0 && view.saved === view.total && view.pointCount > 0);
}

export function videoSynthesisReady(view: VideoTakeawaysView | null) {
  return videoReadComplete(view) && view?.synthesis?.status === "ready" ? view.synthesis.result : undefined;
}

export function videoReuseScope(view: VideoTakeawaysView | null) {
  return view && videoSynthesisReady(view) ? [view.id, ...view.reviewIds].join(":") : null;
}
