import test from "node:test";
import assert from "node:assert/strict";
import { reviseBrief, savedBrief } from "./script-brief-edit-policy";
import type { CreationState } from "./creation-policy";
import { readContentDraft } from "./content-policy";

test("brief revisions preserve source identity, accepted stages, history and independent directions", () => {
  const state: CreationState = { schema: 1, source: { id: "r", version: 3, title: "Test", basis: "Notes", concept: "Why" },
    direction: { publisher: "Museum", viewer: "Students", angle: "Art", goal: "Teach", choice: "custom", rationale: "" },
    stages: { Script: { approved: true, text: "Keep me", shortlist: [] } }, history: [{ note: "Edit", at: "today" }], brief: "One" };
  const edited = reviseBrief(state, "Two");
  assert.deepEqual(edited, { ...state, brief: "Two" });
  assert.equal(savedBrief({ creation: edited }), "Two");
  assert.equal(state.brief, "One");
  assert.equal(reviseBrief({ ...state, direction: { ...state.direction, choice: "brief" } }, "Other").direction.goal, "Other");
  assert.equal(savedBrief({}), "");
  const pinned = reviseBrief(state, "One", "saved");
  assert.equal(reviseBrief(pinned, "New title").briefTurnId, "saved");
  assert.equal(reviseBrief(pinned, "  ").briefTurnId, undefined);
  assert.equal(pinned.briefTurnId, "saved");
});

test("review state is independent of pipeline stage and archive", () => {
  const form = new FormData();
  form.set("title", "A test"); form.set("stage", "edit"); form.set("archivedPresent", "1"); form.set("archived", "on");
  for (const name of ["draft", "review", "approved"]) {
    form.set("reviewStatus", name);
    assert.deepEqual(readContentDraft(form).payload, { title: "A test", stage: "edit", archived: true, approved: name === "approved", scriptInReview: name === "review" });
  }
  form.set("reviewStatus", "typo");
  assert.throws(() => readContentDraft(form), /review status/);
});
