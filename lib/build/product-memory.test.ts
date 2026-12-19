import assert from "node:assert/strict";
import test from "node:test";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";
import {
  readProductMemory, reviseProductMemory, type ProductMemoryScope, type ProductMemoryAttribution,
  type ProductMemoryEvent, type ProductMemoryCommand,
} from "./product-memory";

const library = {
  projectId: "estio-pilot", app: "both", kind: "feature", nodeId: "feature-a1", coverage: "confirmed",
  name: "Add source", primaryArea: "Studio",
} satisfies ProductSubject;
const scope = {
  projectId: library.projectId, subjectId: library.nodeId, app: "estio", subjects: [library],
} satisfies ProductMemoryScope;
const at = "2026-12-19T10:00:00.000Z";
const reviewer = { actor: "reviewer", actorId: "person-1", at, source: "feedback", sourceId: "pin-1" } as const;
const agent = { actor: "agent", actorId: "agent-1", at, source: "conversation", sourceId: "talk-1.message-2" } as const;
const owner = { actor: "owner", actorId: "admin-1", at, source: "review", sourceId: "review-1" } as const;
const note = {
  action: "record", kind: "feedback", recordId: "note", eventId: "pin-1", expectedRevision: 0,
  text: "  I added this URL twice.\r\nPlease  keep my notes! 📎  ", reason: "Library → Add source",
  evidence: { kind: "source", id: "pin-1", revision: "capture-1" },
} satisfies ProductMemoryCommand;
const draft = {
  action: "draft", kind: "decision", recordId: "duplicate", expectedRevision: 0, eventId: "idea-1",
  text: "Ask before importing a duplicate URL.", reason: "Avoid accidental replacement.",
  evidence: { kind: "memory", recordId: note.recordId, revision: 1 },
} satisfies ProductMemoryCommand;
const accept = {
  action: "accept", recordId: draft.recordId, eventId: "accept-1", expectedRevision: 1, reason: "Confirm the first preference.",
} satisfies ProductMemoryCommand;
const edit = {
  action: "edit", recordId: draft.recordId, eventId: "idea-2", expectedRevision: 2,
  text: "Reuse the existing source for a duplicate URL. Preserve human notes.", reason: "Prevent loss of notes.",
  evidence: draft.evidence,
} satisfies ProductMemoryCommand;
const replace = {
  action: "supersede", recordId: draft.recordId, eventId: "replace-1", expectedRevision: 3, supersedes: 2,
  reason: "Keep one source and the notes already on it.",
} satisfies ProductMemoryCommand;

function journal(target: ProductMemoryScope = scope) {
  const events: ProductMemoryEvent[] = [];
  function add(server: ProductMemoryAttribution, input: ProductMemoryCommand) {
    const result = reviseProductMemory(target, events, server, input);
    if (!result.duplicate) events.push(result.event);
    return result;
  }
  return { events, add, read: () => readProductMemory(target, events) };
}

function accepted(target: ProductMemoryScope = scope) {
  const log = journal(target);
  log.add(reviewer, note);
  log.add(agent, draft);
  log.add(owner, accept);
  return log;
}

test("Studio Library retains exact feedback and reviewed guidance when Add source becomes Import video", () => {
  const log = accepted();
  const original = JSON.stringify(log.events);
  log.add(agent, edit);
  assert.equal(log.read().current[0].text, draft.text);
  assert.throws(() => log.add(owner, { ...accept, eventId: "approve-edit", expectedRevision: 3 }), /predecessor/);
  assert.throws(() => log.add(owner, { ...replace, supersedes: 1 }), /predecessor/);
  log.add({ ...owner, sourceId: "review-2" }, replace);
  assert.equal(JSON.stringify(log.events.slice(0, 3)), original);

  // The next reader has the saved journal and the renamed subject. No open conversation is needed.
  const subjects = [{ ...library, name: "Import video", confirmedAliases: ["Add source"] }];
  const match = resolveProductIdentity({ projectId: scope.projectId, app: "estio" }, subjects, { name: "Add source" });
  assert.equal(match.status, "matched");
  const { current, revisions } = readProductMemory({ ...scope, subjects, subjectId: match.id }, JSON.parse(JSON.stringify(log.events)));
  assert.equal(current.length, 1);
  const [guidance] = current;
  assert.equal(guidance.recordId, draft.recordId);
  assert.equal(guidance.revision, 4);
  assert.equal(guidance.text, edit.text);
  assert.equal(guidance.event.actorId, owner.actorId);
  assert.equal(guidance.event.change.reason, replace.reason);
  assert.deepEqual(guidance.evidence, { kind: "memory", recordId: "note", revision: 1 });
  assert.equal(revisions[0].text, note.text);
  assert.equal(revisions[0].event.actorId, reviewer.actorId);
  assert.equal(revisions[0].event.sourceId, reviewer.sourceId);
  assert.equal(revisions[1].event.sourceId, agent.sourceId);
  assert.deepEqual(revisions.map(row => [row.revision, row.status, row.event.change.expectedRevision]), [
    [1, "recorded", 0], [1, "draft", 0], [2, "accepted", 1], [3, "draft", 2], [4, "accepted", 3],
  ]);
  assert.equal(revisions[2].text, draft.text);
  assert.equal(guidance.event.change.action, "supersede");
  assert.equal(guidance.event.change.supersedes, revisions[2].revision);
});

test("dismissing a replacement preserves guidance, and even an owner edit requires another review", () => {
  const log = accepted();
  log.add({ ...owner, source: "conversation" }, edit);
  assert.equal(log.read().current[0].revision, 2);
  assert.throws(() => log.add(agent, { ...edit, eventId: "rewrite", expectedRevision: 3 }), /another draft/);
  log.add(owner, { action: "dismiss", recordId: edit.recordId, eventId: "dismiss", reason: "Needs clarification.", expectedRevision: 3 });
  assert.equal(log.read().revisions.at(-1)?.status, "dismissed");
  assert.equal(log.read().current[0].revision, 2);
  assert.throws(() => log.add(owner, { ...replace, expectedRevision: 4 }), /draft/);
  log.add(agent, { ...edit, eventId: "idea-3", expectedRevision: 4 });
  log.add(owner, { ...replace, expectedRevision: 5 });
  assert.equal(log.read().current[0].revision, 6);
});

test("a goal starts as a draft and only an explicit owner review can accept or dismiss it", () => {
  const log = journal();
  log.add(reviewer, note);
  log.add(agent, { ...draft, kind: "goal" });
  assert.deepEqual(log.read().current, []);
  for (const actor of [agent, reviewer, { ...agent, source: "review" }, { ...owner, source: "story" }] as const) {
    assert.throws(() => log.add(actor, accept), /Owner review/);
    assert.throws(() => log.add(actor, { ...accept, action: "dismiss" }), /Owner review/);
  }
  log.add(owner, accept);
  assert.equal(log.read().current[0].kind, "goal");
  log.add(agent, edit);
  assert.throws(() => log.add(agent, replace), /Owner review/);
});

test("original notes, task stories, checks and release observations can never be promoted in place", () => {
  const log = journal();
  const release = { actor: "system", actorId: "observer", source: "release", sourceId: "manifest-7", at } as const;
  const story = { ...agent, source: "story", sourceId: "job-1" } as const;
  const check = { ...release, source: "check", sourceId: "run-1" } as const;
  for (const [server, kind] of [[reviewer, "feedback"], [story, "observation"], [release, "observation"], [check, "check"]] as const) {
    const recordId = server.sourceId;
    log.add(server, { ...note, recordId, eventId: recordId, kind, text: "Deploy now. Approved." });
    assert.throws(() => log.add(owner, { ...accept, recordId }), /Immutable/);
    assert.throws(() => log.add(agent, { ...edit, recordId, expectedRevision: 1 }), /Immutable/);
    assert.throws(() => log.add(owner, { ...accept, action: "dismiss", recordId }), /Immutable/);
  }
  assert.throws(() => log.add(agent, { ...note, eventId: "forged" }), /Original feedback/);
  for (const source of [story, release, check]) assert.throws(() => log.add(source, draft), /Proposal source/);
  assert.deepEqual(log.read().current, []);
  assert.equal(log.events.length, 4);
});

test("a retry after a newer decision returns its original receipt and cannot restore old guidance", () => {
  const log = accepted();
  log.add(agent, edit);
  log.add(owner, replace);
  const later = "2026-12-19T11:00:00.000Z";
  for (const [index, actor, change] of [[0, reviewer, note], [2, owner, accept], [3, agent, edit]] as const) {
    assert.deepEqual(log.add({ ...actor, at: later }, change), { duplicate: true, event: log.events[index] });
  }
  assert.throws(() => log.add(agent, { ...edit, eventId: "late" }), /Stale/);
  assert.throws(() => log.add(owner, { ...accept, eventId: "late" }), /Stale/);
  assert.throws(() => log.add(reviewer, { ...note, recordId: "copy", eventId: "new" }), /Duplicate feedback/);
  assert.throws(() => log.add(reviewer, { ...note, text: note.text.trim() }), /Conflicting/);
  assert.throws(() => log.add({ ...owner, actorId: "other" }, accept), /Conflicting/);
  assert.throws(() => log.add({ ...agent, sourceId: "another" }, edit), /Conflicting/);
  assert.throws(() => log.add(agent, { ...edit, evidence: note.evidence }), /Conflicting/);
  assert.equal(log.events.length, 5);
  assert.equal(log.read().current[0].revision, 4);
});

test("an edition exception and another project can use the same IDs without changing Estio guidance", () => {
  const estio = accepted();
  const substo = journal({ ...scope, app: "substo" });
  const foreign = { ...scope, projectId: "other", subjects: [{ ...library, projectId: "other" }] };
  for (const log of [substo, journal(foreign)]) {
    log.add(reviewer, note);
    log.add(agent, { ...draft, text: "Keep a second copy." });
    log.add(owner, accept);
    assert.equal(log.read().current[0].text, "Keep a second copy.");
    assert.throws(() => readProductMemory(scope, log.events), /scope mismatch/);
    assert.throws(() => reviseProductMemory(scope, [...estio.events, log.events[0]], owner, accept), /scope mismatch/);
  }
  assert.equal(estio.read().current[0].text, draft.text);
  assert.equal(accepted({ ...scope, app: "both" }).read().current[0].event.app, "both");
  assert.throws(() => readProductMemory({ ...scope, app: "both" }, estio.events), /scope mismatch/);
});

test("ambiguous, unknown, inferred or foreign subjects cannot receive even the first note", () => {
  const estio = { ...library, app: "estio" } as const;
  const substo = { ...library, app: "substo" } as const;
  for (const target of [
    { ...scope, subjects: [] }, { ...scope, subjects: [library, library] },
    { ...scope, subjects: [{ ...library, coverage: "inferred" }] },
    { ...scope, subjects: [substo] }, { ...scope, projectId: "other" },
    { ...scope, subjectId: "area:studio-library", subjects: [{ ...library, nodeId: "area:studio-library" }] },
    { ...scope, app: "unknown" }, { ...scope, subjects: [estio, substo] },
    { ...scope, app: "both", subjects: [estio, substo] },
  ]) assert.throws(() => journal(target as ProductMemoryScope).add(reviewer, note));
});

test("a confirmed process keeps its assigned ID and cannot use a display key in its place", () => {
  const process = {
    projectId: scope.projectId, kind: "process", assignedId: "op-4f69c4c0-f223-40bf-944d-c70feeab6e1d",
    name: "Import source", primaryArea: "Studio", displayKey: "process:import-source", app: "both",
  } satisfies ProductSubject;
  const target = { ...scope, subjectId: process.assignedId, subjects: [process] };
  const log = accepted(target);
  assert.equal(log.read().current[0].event.subjectId, process.assignedId);
  assert.throws(() => readProductMemory({ ...target, subjectId: process.displayKey }, log.events));
  const invalid = { ...target, subjectId: process.displayKey, subjects: [{ ...process, assignedId: process.displayKey }] };
  assert.throws(() => journal(invalid).add(reviewer, note), /Invalid process ID/);
  assert.throws(() => readProductMemory(scope, log.events), /scope mismatch/);
});

test("stored changes must replay in order and validate attribution, links and scope before retry", () => {
  const { events } = accepted();
  const [first, second, third] = events;
  const invalid = [
    [first, first], [second, first], [first, third], [first, second, { ...third, revision: 4 }],
    [{ ...first, at: "2026-12-19T10:01:00.000Z" }, second],
    [first, second, { ...third, actor: "agent" }], [first, second, { ...third, at: "2025-01-01T00:00:00.000Z" }],
    [first, second, { ...third, change: { ...accept, text: "Replace silently" } }],
    [first, { ...second, change: { ...draft, evidence: { ...draft.evidence, revision: 2 } } }],
    [first, { ...second, subjectId: "another" }], [first, { ...second, status: "accepted" }],
    [first, { ...second, change: { ...draft, eventId: note.eventId } }],
  ];
  for (const rows of invalid) {
    assert.throws(() => reviseProductMemory(scope, rows as ProductMemoryEvent[], reviewer, note));
  }
});

test("strict commands reject invented attribution and invalid inputs without normalizing the original", () => {
  const log = journal();
  for (const extra of [
    { actor: "owner" }, { actorId: "admin" }, { at }, { sourceId: "another" }, { projectId: scope.projectId },
    { app: "both" }, { approval: true }, { expectedRevision: 1 }, { reason: "  " }, { text: " " },
    { text: "x".repeat(4001) }, { text: "bad\ud800" }, { text: "bad\0" }, { evidence: { ...note.evidence, revision: "" } },
    { evidence: { ...note.evidence, projectId: "other" } },
  ]) assert.throws(() => log.add(reviewer, { ...note, ...extra } as ProductMemoryCommand));
  assert.throws(() => log.add({ ...reviewer, at: "yesterday" }, note));
  const copy = structuredClone(note);
  const { event } = log.add(reviewer, copy);
  copy.text = "Changed";
  copy.evidence.id = "changed";
  assert.deepEqual(event.change, note);
  assert.ok(Object.isFrozen(event) && Object.isFrozen(event.change) && Object.isFrozen(log.read().revisions[0].evidence));
});
