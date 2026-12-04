import assert from "node:assert/strict";
import test from "node:test";
import { readingLevelFidelityIssues, readingLevels, stripCitationTokens, validateReadingLevelResult } from "./knowledge-reading-levels-policy";

const brief = `Principles: serve the primary task in the first viewport. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]
The Knowledge palette, type scale and focus tokens are adopted and live on Knowledge. Planned: extend them to other app surfaces. [t:9a31a6db-d688-4aaf-8ca6-b2f54064ff40]
Naming: each concept has one name.`;

test("citation markers are removed from text and refused in levels", () => {
  assert.equal(stripCitationTokens("Serve the task. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]"), "Serve the task.");
  assert.equal(readingLevels.safeParse({ headline: "Design rules", bullets: ["One [t:0a081964-4d60-47c9-81a4-df18e0a2a005]", "Two", "Three"] }).success, false);
});

test("a clause-level Planned is not promoted to the whole topic or to adopted material", () => {
  const wrong = { headline: "Planned design, naming and voice rules for Substo's Knowledge-led app surfaces",
    bullets: ["Visual reference is planned: the Knowledge palette is to be extended.", "Naming is settled.", "Voice is clear."] };
  assert.equal(readingLevelFidelityIssues(wrong, brief).length, 2);
  const faithful = { headline: "Substo's design principles, visual language, naming rules and brand voice",
    bullets: ["The Knowledge palette, type scale and focus tokens are adopted.", "Planned: extend them to other app surfaces.", "Each concept has one name."] };
  assert.deepEqual(readingLevelFidelityIssues(faithful, brief), []);
  const snapshot = { direction: "derive", targetKind: "topic", text: brief, parentId: null };
  assert.throws(() => validateReadingLevelResult({ levels: wrong, parent: null, fullText: null }, snapshot), /result_validation_failed/);
  assert.ok(validateReadingLevelResult({ levels: faithful, parent: null, fullText: null }, snapshot));
});

test("an uncertainty the source states keeps its wording", () => {
  const source = "The offer is proposed and unconfirmed. The price is proposed.";
  const levels = { headline: "A proposed offer", bullets: ["The offer is proposed.", "The price is proposed.", "Nothing is confirmed."] };
  assert.deepEqual(readingLevelFidelityIssues(levels, source), []);
});
