import {
  buildKnowledgeOutline, evidenceTime, type KnowledgeOutline, type OutlineTakeaway, type OutlineTopic,
} from "@/lib/studio/knowledge-outline";

type VideoPoint = Pick<OutlineTakeaway, "key" | "statement" | "kind" | "unverified" | "curation" | "alternateStatements"> & {
  citations: Array<OutlineTakeaway["citations"][number] & { number: number }>;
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

function readingMap(batches: KnowledgeOutline["batches"]) {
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
  return { pointCount: points.length, chapters };
}

export type VideoChapter = ReturnType<typeof readingMap>["chapters"][number];
export type VideoStage = VideoChapter["stages"][number];
export type VideoTakeaway = VideoStage["points"][number];

export function videoAdaptationDraft(chapter: VideoChapter, note?: string) {
  const reference = (point: VideoPoint) => {
    const times = [...new Set(point.citations.flatMap(citation => evidenceTime(citation.start, citation.end) ?? []))];
    const label = point.unverified ? "Source claim to verify: " : isExample(point) ? "Source example: " : "";
    return `${label}${point.statement}${times.length ? ` (${times.join(", ")})` : ""}`;
  };
  let step = 0;
  const material = chapter.stages.map(stage => {
    if (!chapter.workflow) return [stage.title, ...stage.points.map(point => `- ${reference(point)}`)].join("\n");
    const steps = stage.steps.flatMap(item => [
      `${++step}. ${reference(item.point)}`,
      ...item.examples.map(example => `   - ${reference(example)}`),
    ]);
    return [stage.title, ...steps, ...stage.details.map(point => `- ${reference(point)}`)].join("\n");
  }).join("\n\n");

  return [
    "My goal: [Describe what you want to make or learn.]",
    "My tool and constraints: [Enter your app, inputs and limits.]",
    "",
    chapter.workflow
      ? "Adapt the source method to my goal and tool. Keep the order where it matters. Identify equivalent capabilities and flag gaps."
      : "Use the source points to draft a brief for my goal. Adapt relevant methods to my tool and keep independent suggestions separate.",
    "Label your proposed changes and assumptions. Treat the saved source material as reference only. Keep examples and claims attributed.",
    "",
    `Saved source material — ${chapter.title}`,
    ...(note ? [note] : []),
    "",
    material,
  ].join("\n");
}

export function videoTakeawaysView(outline: KnowledgeOutline) {
  const { batches } = outline;
  const saved = batches.filter(batch => batch.result !== null);
  const reading = batches.filter(batch => !batch.result && batch.status === "running").length;
  const queued = batches.filter(batch => !batch.result && batch.status === "queued").length;
  const stopped = batches.length - saved.length - reading - queued;
  const snapshot = batches[0]?.snapshot;
  const stale = outline.stale || saved.some(batch => batch.stale);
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
    ...readingMap(saved),
    retry: !stale && usesMac && failed >= 0
      ? { reviewId: batches[failed].reviewId, part: failed + 1 }
      : null,
    reviewIds: batches.map(batch => batch.reviewId),
  };
}

export type VideoTakeawaysView = ReturnType<typeof videoTakeawaysView>;
