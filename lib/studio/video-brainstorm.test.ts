import assert from "node:assert/strict";
import test from "node:test";
import { brainstormFields, brainstormMessage } from "./video-brainstorm";
import { automaticVideoChoice, readVideoBriefCommand, videoCreationMaterial, videoMaterialRevision, VIDEO_BRIEF_FIELD_LIMITS } from "./video-creation-context";

const overview = { title: "Two approaches", text: "The speakers disagree on timing.", refs: ["a", "b"] };
const synthesis = { overview, concepts: [], ideas: [] };
const evidence = Object.fromEntries(overview.refs.map(ref => [ref, {
  statement: "Position " + ref, kind: "claim" as const, type: "speech" as const, unverified: true, quote: "Quote " + ref,
  at: 1, until: 2, role: null, unitIndex: 0, startChar: null,
}]));

test("a brand brainstorm gives the product context, negative and positive signals separate roles", () => {
  const fields = brainstormFields("  Exhibit kit ", "No evening scenes", ["A visit at night"], ["Bring your family"], "Gallery");
  assert.match(fields.goal, /publisher.*Gallery/);
  assert.match(fields.direction, /Avoid these angles.*A visit at night/);
  assert.match(fields.direction, /What I liked.*Bring your family/);
  assert.match(fields.direction, /My feedback: No evening scenes/);
  assert.equal(fields.example, "Exhibit kit");
  assert.match(brainstormMessage, /missing product details/);
  const empty = brainstormFields("", "", [], []);
  assert.doesNotMatch(empty.direction, /What I liked|Avoid these angles|My feedback/);
  assert.match(empty.constraints, /unconfirmed profile details as questions/);
  const full = brainstormFields("a".repeat(250), "b".repeat(600), Array(5).fill('"'.repeat(100)), [], "c".repeat(120));
  for (const [field, limit] of Object.entries(VIDEO_BRIEF_FIELD_LIMITS)) {
    assert.ok(full[field as keyof typeof full].length <= limit);
  }
});

test("overview handoff pins the displayed wording and each quote, with no invented method", async () => {
  const choice = { kind: "overview" as const, index: 0 };
  const selected = videoCreationMaterial(synthesis, choice)!;
  assert.deepEqual(selected.refs, ["a", "b"]);
  assert.deepEqual(selected.concepts[0].steps, []);
  const revision = await videoMaterialRevision(selected, evidence);
  const edited = videoCreationMaterial({ ...synthesis, overview: { ...overview, text: "New interpretation" } }, choice)!;
  assert.notEqual(await videoMaterialRevision(edited, evidence), revision);
  assert.notEqual(await videoMaterialRevision(selected, { ...evidence, b: { ...evidence.b, quote: "Updated" } }), revision);
  const command = { ...choice, outlineId: crypto.randomUUID(), revision, sourceVersion: 3, creative: brainstormFields("", "", [], []) };
  assert.deepEqual(readVideoBriefCommand(command), command);
  assert.throws(() => readVideoBriefCommand({ ...command, index: 1 }));
  assert.equal(videoCreationMaterial(synthesis, { ...choice, index: 1 }), null);
});

test("automatic context includes complete supported concepts and retains the original overview hash for old selections", async () => {
  const source = { id: crypto.randomUUID(), title: "Garden decisions" };
  const method = { ...overview, kind: "method" as const, steps: [overview, overview], details: [overview] };
  const result = { ...synthesis, concepts: [
    { ...method, steps: [overview, { ...overview, refs: ["missing"] }] },
    { ...method, details: [{ ...overview, text: "果".repeat(3000) }] },
    method,
    { ...method, kind: "viewpoint" as const, steps: [] },
  ] };
  const choice = automaticVideoChoice(result, evidence, source);
  assert.deepEqual(choice.conceptIndexes, [2, 3]);
  const material = videoCreationMaterial(result, choice)!;
  assert.deepEqual(material.concepts.slice(1), result.concepts.slice(2));
  const original = { kind: "overview" as const, index: 0 };
  assert.deepEqual(videoCreationMaterial(result, original), videoCreationMaterial(synthesis, original));
  const revision = await videoMaterialRevision(material, evidence);
  assert.notEqual(revision, await videoMaterialRevision(videoCreationMaterial(synthesis, original)!, evidence));
  const cmd = { ...choice, outlineId: crypto.randomUUID(), revision, sourceVersion: 1, creative: brainstormFields("", "", [], []), brainstormRound: true };
  assert.deepEqual(readVideoBriefCommand(cmd), cmd);
  for (const conceptIndexes of [[], [3, 3], [3, 2], [-1], [1.5], [8], ["2"]]) {
    assert.throws(() => readVideoBriefCommand({ ...cmd, conceptIndexes }));
  }
  assert.throws(() => readVideoBriefCommand({ ...cmd, kind: "idea" }));
  assert.equal(videoCreationMaterial(result, { ...choice, conceptIndexes: [6] }), null);
});
