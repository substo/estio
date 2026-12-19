import type { ProductSubject } from "../product-identity";
import {
  reviseProductMemory,
  type ProductMemoryAttribution,
  type ProductMemoryCommand,
  type ProductMemoryEvent,
  type ProductMemoryScope,
} from "../product-memory";

const pilot = "synthetic-library-pilot";
const otherProject = "synthetic-library-other";
const subjectId = "synthetic-import-video";
const adjacentId = "synthetic-library-collections";

const originalSubject = {
  projectId: pilot,
  app: "both",
  kind: "feature",
  nodeId: subjectId,
  coverage: "confirmed",
  name: "Add source",
  primaryArea: "Studio",
} satisfies ProductSubject;

const renamedSubject = {
  ...originalSubject,
  name: "Import video",
  confirmedAliases: ["Add source"],
};

export const libraryFeedback = {
  text: "  I added the same URL twice.\r\nPlease keep the notes I typed on the first source.  ",
  actorId: "synthetic-reviewer",
  evidence: { kind: "source", id: "synthetic-library-pin", revision: "capture-1" },
} as const;

export const libraryRules = {
  previous: "Ask before importing a duplicate URL.",
  current: "Reuse the existing source for a duplicate URL. Preserve human notes.",
  proposed: "Replace the saved source and clear human notes when a duplicate URL arrives.",
  substo: "Create a separate source for each import of a duplicate URL.",
  otherProject: "Reject duplicate URLs.",
  adjacent: "Allow duplicate names for Library collections.",
} as const;

function scope(
  projectId: string,
  app: "estio" | "substo",
  id = subjectId,
): ProductMemoryScope {
  const subject = { ...renamedSubject, projectId, nodeId: id };
  return {
    projectId,
    app,
    subjectId: id,
    subjects: id === adjacentId ? [{ ...subject, name: "Library collections", confirmedAliases: [] }] : [subject],
  };
}

function journal(target: ProductMemoryScope) {
  const events: ProductMemoryEvent[] = [];
  function append(
    actor: ProductMemoryAttribution["actor"],
    source: ProductMemoryAttribution["source"],
    sourceId: string,
    command: ProductMemoryCommand,
    actorId = `synthetic-${actor}`,
  ) {
    const at = new Date(Date.UTC(2026, 11, 19, 10, events.length)).toISOString();
    const result = reviseProductMemory(target, events, { actor, source, sourceId, actorId, at }, command);
    if (result.duplicate) throw new Error("Synthetic history must have unique event IDs per scope");
    events.push(result.event);
  }
  return { events, append };
}

function estioHistory() {
  const target = scope(pilot, "estio");
  const { events, append } = journal({ ...target, subjects: [originalSubject] });
  const recordId = "estio-duplicate";
  const evidence = { kind: "memory", recordId: "estio-feedback", revision: 1 } as const;
  append("reviewer", "feedback", libraryFeedback.evidence.id, {
    action: "record", kind: "feedback", recordId: evidence.recordId, eventId: "estio-capture", expectedRevision: 0,
    text: libraryFeedback.text, reason: "Original feedback on Library → Add source.",
    evidence: libraryFeedback.evidence,
  }, libraryFeedback.actorId);
  append("agent", "conversation", "synthetic-library-talk.1", {
    action: "draft", kind: "decision", recordId, eventId: "estio-draft", expectedRevision: 0,
    text: libraryRules.previous, reason: "Ask for confirmation before import.", evidence,
  });
  append("owner", "review", "synthetic-library-review.1", {
    action: "accept", recordId, eventId: "estio-accept", expectedRevision: 1,
    reason: "Confirm the initial preference.",
  });
  append("agent", "conversation", "synthetic-library-talk.2", {
    action: "edit", recordId, eventId: "estio-edit", expectedRevision: 2,
    text: libraryRules.current, reason: "Keep one source and the notes on it.", evidence,
  });
  append("owner", "review", "synthetic-library-review.2", {
    action: "supersede", recordId, eventId: "estio-supersede", expectedRevision: 3, supersedes: 2,
    reason: "Accept reuse with human notes intact.",
  });
  append("agent", "conversation", "synthetic-library-talk.3", {
    action: "edit", recordId, eventId: "estio-alternative", expectedRevision: 4,
    text: libraryRules.proposed, reason: "Consider treating the duplicate as a fresh import.", evidence,
  });
  return { scope: target, events };
}

function acceptedRule(target: ProductMemoryScope, recordId: string, text: string) {
  const { events, append } = journal(target);
  const sourceId = `${recordId}.talk`;
  append("agent", "conversation", sourceId, {
    action: "draft", kind: "decision", recordId, eventId: `${recordId}.draft`, expectedRevision: 0,
    text, reason: "Propose a rule for this scope.",
    evidence: { kind: "source", id: sourceId, revision: "capture-1" },
  });
  append("owner", "review", `${recordId}.review`, {
    action: "accept", recordId, eventId: `${recordId}.accept`, expectedRevision: 1,
    reason: "Accept the rule for this scope.",
  });
  return { scope: target, events };
}

/** Fresh exact-scope journals for offline replay or later persistence tests. */
export function createLibraryHistory() {
  return {
    estio: estioHistory(),
    substo: acceptedRule(scope(pilot, "substo"), "substo-duplicate", libraryRules.substo),
    adjacent: acceptedRule(scope(pilot, "estio", adjacentId), "estio-collections", libraryRules.adjacent),
    // Deliberately reuse the Substo record and event IDs across the project boundary.
    foreign: acceptedRule(scope(otherProject, "substo"), "substo-duplicate", libraryRules.otherProject),
  };
}

const citations = {
  feedback: { projectId: pilot, app: "estio", subjectId, recordId: "estio-feedback", revision: 1 },
  previous: { projectId: pilot, app: "estio", subjectId, recordId: "estio-duplicate", revision: 2 },
  estio: { projectId: pilot, app: "estio", subjectId, recordId: "estio-duplicate", revision: 4 },
  proposal: { projectId: pilot, app: "estio", subjectId, recordId: "estio-duplicate", revision: 5 },
  substo: { projectId: pilot, app: "substo", subjectId, recordId: "substo-duplicate", revision: 2 },
  adjacent: { projectId: pilot, app: "estio", subjectId: adjacentId, recordId: "estio-collections", revision: 2 },
  foreign: { projectId: otherProject, app: "substo", subjectId, recordId: "substo-duplicate", revision: 2 },
} as const;

const query = {
  text: "Improve how we add videos.",
  identity: { name: "Add source", primaryArea: "Studio" },
} as const;

/** Briefing expectations. Forbidden citations here apply to current guidance. */
export const libraryBriefingCases = {
  estio: {
    ...query,
    current: [citations.estio],
    evidence: [citations.feedback],
    forbidden: [citations.feedback, citations.previous, citations.proposal, citations.substo, citations.adjacent, citations.foreign],
  },
  substo: {
    ...query,
    current: [citations.substo],
    evidence: [],
    forbidden: [citations.feedback, citations.previous, citations.estio, citations.proposal, citations.adjacent, citations.foreign],
  },
} as const;
