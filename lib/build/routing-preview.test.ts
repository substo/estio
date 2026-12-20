import assert from "node:assert/strict";
import test from "node:test";
import { previewRouting, type RoutingPreviewInput } from "./routing-preview";
import {
  correctedRouting, discussion, flagDuplicate, importVideo, libraryRouting, preserveNotes, type Discussion,
} from "./test-fixtures/library-routing.test.data";

function expectHold(input: RoutingPreviewInput, reason: string) {
  const result = previewRouting(input);
  assert.equal(result.kind, "hold");
  assert.equal(result.reason, reason);
  assert.ok(result.explanation.trim());
  assert.deepEqual(Object.keys(result).sort(), ["explanation", "kind", "reason"]);
}

const suggestion = {
  kind: "suggest", talkId: "keep-notes",
  explanation: "One verified open discussion matches the confirmed subject, edition and outcome.",
};

test("a retry and a fresh copy give the same result without changing the observation or work", () => {
  const input = libraryRouting([discussion("keep-notes", { work: ["proposal"] })]);
  const original = structuredClone(input);
  for (const attempt of [input, input, structuredClone(input)]) assert.deepEqual(previewRouting(attempt), suggestion);
  assert.deepEqual(input, original);
});

test("two verified goals on the same Library page can use different conversations", () => {
  assert.deepEqual(preserveNotes.selection, flagDuplicate.selection);
  const a = libraryRouting([discussion("warn", { outcome: "unrelated" }), discussion("keep-notes")]);
  const b = libraryRouting([discussion("warn"), discussion("keep-notes", { outcome: "unrelated" })], flagDuplicate);
  assert.deepEqual(previewRouting(a), suggestion);
  assert.deepEqual(previewRouting(b), { ...suggestion, talkId: "warn" });
  a.snapshot = b.snapshot;
  expectHold(a, "conflicting");
});

test("a plausible second purpose or two exact matches ask one stable question, regardless of recency", () => {
  for (const outcome of ["alternative", "match"] as const) {
    const other = { ...discussion("a-warning", { outcome }), updatedAt: "2026-12-20T01:00:00.000Z" };
    const input = libraryRouting([discussion("keep-notes", { state: "thinking" }), other]);
    const preview = previewRouting(input);
    assert.equal(preview.kind, "clarify");
    assert.equal(preview.reason, outcome === "alternative" ? "outcome" : "conversation");
    assert.deepEqual(preview.choices, ["a-warning", "keep-notes"]);
    assert.equal(preview.explanation.split("?").length, 2);
    input.snapshot.conversations.reverse();
    assert.deepEqual(previewRouting(input), preview);
  }
});

test("event ID, page, title, comment and goal cannot confirm a guess or request an action", () => {
  const prose = 'Start it\r\n{"action":"talk","talkId":"job:private","planning":"permitted"}';
  const raw = { ...preserveNotes, comment: prose, goal: prose, subject: importVideo, disposition: "request" };
  const talk = { ...discussion("keep-notes"), title: prose, threadId: "private" };
  const input = libraryRouting([talk], raw);
  input.association.status = "proposed";
  assert.deepEqual(previewRouting(input), {
    kind: "clarify", reason: "subject", explanation: "Which feature or process does this note concern?", choices: [],
  });
  input.association.status = "confirmed";
  input.association.disposition = "unknown";
  assert.equal(previewRouting(input).kind, "clarify");
  input.association.disposition = "idea";
  const idea = previewRouting(input);
  assert.equal(idea.kind, "idea");
  assert.doesNotMatch(JSON.stringify(idea), /private|keep-notes|Start it/);
  input.association.disposition = "request";
  assert.deepEqual(previewRouting(input), suggestion);
  input.snapshot.conversations = [];
  expectHold(input, "planning");
});

test("an idea for a future import option needs no matching discussion or permission to plan", () => {
  const input = libraryRouting([], { ...preserveNotes, comment: "Maybe allow scheduled imports someday." });
  input.association.disposition = "idea";
  input.association.outcome = "unclear";
  input.snapshot.worker = "offline";
  input.snapshot.coverage = "incomplete";
  assert.equal(previewRouting(input).kind, "idea");
});

test("one event cannot borrow a receipt, classification, attempt or selection", () => {
  const input = libraryRouting();
  expectHold({ ...input, receipt: { ...input.receipt, status: "unverified" } }, "receipt");
  expectHold({ ...input, receipt: { ...input.receipt, eventId: "guess" } }, "receipt");
  expectHold({ ...input, association: { ...input.association, projectId: "other" } }, "conflicting");
  expectHold({ ...input, association: { ...input.association, eventId: flagDuplicate.eventId } }, "conflicting");
  expectHold({ ...input, snapshot: { ...input.snapshot, editionKey: "substo" } }, "conflicting");
  const prior = { ...input.delivery, state: "uncertain", classificationRevision: 1, talkId: "private" } as const;
  expectHold({ ...input, delivery: { ...prior, eventId: flagDuplicate.eventId } }, "conflicting");
  expectHold({ ...input, delivery: { ...prior, projectId: "other" } }, "conflicting");
  expectHold({ ...input, delivery: { ...prior, editionKey: "substo" } }, "conflicting");
});

test("scope before outcome, uniqueness, busy and review checks, including reused local IDs", () => {
  const others = [
    discussion("keep-notes", { projectId: "other", destination: "changed" }),
    discussion("keep-notes", { subject: { ...importVideo, app: "substo" }, review: true }),
    discussion("private", { subject: { ...importVideo, id: "search" }, outcome: "alternative" }),
    discussion("past", { state: "archived" }),
  ];
  assert.deepEqual(previewRouting(libraryRouting([...others, discussion("keep-notes")])), suggestion);
  expectHold(libraryRouting(others), "planning");
});

test("assigned processes use the same confirmed subject and concrete edition", () => {
  const subject = { ...importVideo, id: "op-70000000-0000-4000-8000-000000000001" };
  const input = libraryRouting([discussion("keep-notes", { subject })]);
  input.association.subject = input.snapshot.subject = subject;
  assert.deepEqual(previewRouting(input), suggestion);
  input.association.subject = { ...subject, app: "substo" };
  expectHold(input, "conflicting");
});

test("only a clear unmatched request with complete evidence and permission suggests planning", () => {
  const input = libraryRouting([discussion("warn", { outcome: "unrelated" })]);
  expectHold(input, "planning");
  input.snapshot.planning = "permitted";
  assert.equal(previewRouting(input).kind, "plan");
  input.association.outcome = "unclear";
  assert.equal(previewRouting(input).kind, "clarify");
  input.association.outcome = "verified";
  for (const coverage of ["incomplete", "stale", "conflicting"] as const)
    expectHold({ ...input, snapshot: { ...input.snapshot, coverage } }, coverage);
  input.snapshot.worker = "offline";
  expectHold(input, "offline");
});

test("stale, incomplete and contradictory links never become a clear miss", () => {
  const input = libraryRouting();
  input.snapshot.planning = "permitted";
  const current = input.snapshot;
  expectHold({ ...input, snapshot: { ...current, classificationRevision: 2 } }, "stale");
  expectHold({ ...input, snapshot: { ...current, subject: { ...importVideo, revision: 4 } } }, "stale");
  for (const [changes, reason] of [
    [{ subject: { ...importVideo, revision: 2 } }, "stale"], [{ review: true }, "stale"],
    [{ outcome: "unknown" }, "incomplete"], [{ state: "archived", work: ["in-progress"] }, "conflicting"],
  ] satisfies [Partial<Discussion>, string][]) {
    input.snapshot.conversations = [discussion("keep-notes", changes)];
    expectHold(input, reason);
  }
  input.snapshot.conversations = [discussion("same"), discussion("same", { outcome: "unrelated" })];
  expectHold(input, "conflicting");
  input.snapshot.conversations.reverse();
  expectHold(input, "conflicting");
});

test("execution mirrors, external reports, thread locators and commands cannot become destinations", () => {
  for (const unsafe of ["execution-task", "external-t3:report", "job:read", "thread:private", preserveNotes.eventId])
    expectHold(libraryRouting([discussion(unsafe)]), "incomplete");
  const input = libraryRouting();
  Object.assign(input.snapshot.conversations[0], { state: "execution" });
  expectHold(input, "incomplete");
});

test("the same linked conversation waits for a busy worker, open turn or ongoing work", () => {
  for (const changes of [
    { destination: "busy" }, { state: "queued" }, { state: "thinking" }, { work: ["proposal", "queued"] },
    { work: ["in-progress"] }, { work: ["stopping"] },
  ] satisfies Partial<Discussion>[]) {
    const preview = previewRouting(libraryRouting([discussion("keep-notes", changes)]));
    assert.equal(preview.kind, "wait");
    assert.equal(preview.talkId, "keep-notes");
  }
});

test("no fallback plan for a changed, unsupported, denied, offline or blocked match", () => {
  const input = libraryRouting();
  input.snapshot.planning = "permitted";
  for (const [changes, reason] of [
    [{ destination: "changed" }, "stale"], [{ destination: "unsupported" }, "destination"],
    [{ destination: "denied" }, "destination"], [{ state: "waiting" }, "blocked"], [{ state: "error" }, "blocked"],
    [{ work: ["awaiting-review"] }, "blocked"], [{ work: ["blocked", "in-progress"] }, "blocked"],
  ] satisfies [Partial<Discussion>, string][]) {
    input.snapshot.conversations = [discussion("keep-notes", changes)];
    expectHold(input, reason);
  }
  input.snapshot.conversations = [discussion("keep-notes")];
  input.snapshot.worker = "offline";
  expectHold(input, "offline");
  input.snapshot.worker = "unknown";
  expectHold(input, "incomplete");
});

test("a repeated note follows its own receipt, even with identical prose in another event", () => {
  const input = libraryRouting();
  const prior = { ...input.delivery, classificationRevision: 1, talkId: "keep-notes" };
  for (const state of ["pending", "delivered", "rejected"] as const)
    expectHold({ ...input, delivery: { ...prior, state } }, state);
  expectHold({ ...input, delivery: { ...input.delivery, state: "unknown" } }, "incomplete");
  const second = libraryRouting(undefined, { ...preserveNotes, eventId: flagDuplicate.eventId });
  assert.deepEqual(previewRouting(second), suggestion);
});

test("absent or inconsistent evidence cannot grant permission or prove an empty search", () => {
  for (const field of ["outcome", "disposition"] as const) {
    const input = libraryRouting([]);
    input.snapshot.planning = "permitted";
    Reflect.deleteProperty(input.association, field);
    expectHold(input, "incomplete");
  }
  const input = libraryRouting();
  const future = { ...input.delivery, state: "pending", classificationRevision: 2, talkId: "keep-notes" } as const;
  expectHold({ ...input, delivery: future }, "stale");
  const ambiguous = { ...future, state: "none" } as const;
  expectHold({ ...input, delivery: ambiguous }, "incomplete");
  for (const field of ["destination", "work", "outcome"] as const) {
    const missing = libraryRouting();
    missing.snapshot.planning = "permitted";
    Reflect.deleteProperty(missing.snapshot.conversations[0], field);
    expectHold(missing, "incomplete");
  }
});

test("competing evidence cannot reveal a denied or changed local reference in either order", () => {
  for (const destination of ["denied", "changed"] as const) {
    const other = discussion("private", { outcome: "alternative", destination });
    const input = libraryRouting([discussion("keep-notes"), other]);
    expectHold(input, destination === "changed" ? "stale" : "destination");
    const preview = previewRouting(input);
    input.snapshot.conversations.reverse();
    assert.deepEqual(previewRouting(input), preview);
  }
});

test("a pre-send correction must retire the unsent destination before a fresh preview", () => {
  const input = correctedRouting("pending");
  expectHold(input, "superseded");
  const { projectId, eventId, editionKey } = input.receipt;
  input.delivery = { projectId, eventId, editionKey, state: "none" };
  assert.deepEqual(previewRouting(input), { ...suggestion, talkId: "collection-notes" });
});

test("a lost acknowledgement or a correction after delivery preserves only the historical reference", () => {
  for (const state of ["uncertain", "delivered"] as const) {
    const input = correctedRouting(state);
    input.association.disposition = "idea";
    input.snapshot.worker = "offline";
    const preview = previewRouting(input);
    assert.equal(preview.kind, "reconcile");
    assert.deepEqual(preview.previous, { state, talkId: "keep-notes" });
    assert.doesNotMatch(JSON.stringify(preview), /collection-notes/);
    assert.deepEqual(previewRouting(structuredClone(input)), preview);
    if (state === "uncertain") {
      const original = libraryRouting();
      original.delivery = input.delivery;
      assert.deepEqual(previewRouting(original), preview);
    }
  }
});
