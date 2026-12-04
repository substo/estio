import assert from "node:assert/strict";
import test from "node:test";
import { diffWords, hasChanges, originalText, resultText } from "./knowledge-text-diff";

test("identical text has no changes", () => {
  const parts = diffWords("Keep controls compact.", "Keep controls compact.");
  assert.deepEqual(parts, [{ type: "same", text: "Keep controls compact." }]);
  assert.equal(hasChanges(parts), false);
});

test("a changed word shows as removed then added and both texts are recoverable", () => {
  const before = "Use drip irrigation at the roots.";
  const after = "Use sprinkler irrigation at the roots.";
  const parts = diffWords(before, after);
  assert.deepEqual(parts.filter(part => part.type !== "same").map(part => ({ ...part, text: part.text.trim() })), [{ type: "removed", text: "drip" }, { type: "added", text: "sprinkler" }]);
  assert.equal(originalText(parts), before);
  assert.equal(resultText(parts), after);
});

test("insertions and deletions keep the surrounding context unchanged", () => {
  const before = "Water trees. Record rainfall weekly.";
  const after = "Water trees deeply. Record rainfall.";
  const parts = diffWords(before, after);
  assert.equal(originalText(parts), before);
  assert.equal(resultText(parts), after);
  assert.ok(parts.some(part => part.type === "added" && part.text.includes("deeply")));
  assert.ok(parts.some(part => part.type === "removed" && part.text.includes("weekly")));
  assert.ok(parts.some(part => part.type === "same" && part.text.includes("Water")));
  assert.ok(parts.some(part => part.type === "same" && part.text.includes("Record")));
});

test("a new passage is wholly added and a removed passage wholly removed", () => {
  assert.deepEqual(diffWords("", "A new takeaway."), [{ type: "added", text: "A new takeaway." }]);
  assert.deepEqual(diffWords("Retired statement.", ""), [{ type: "removed", text: "Retired statement." }]);
  assert.deepEqual(diffWords("", ""), []);
});

test("very long passages fall back to a whole replacement", () => {
  const before = Array.from({ length: 1300 }, (_, index) => `a${index}`).join(" ");
  const after = before + " tail";
  const parts = diffWords(before, after);
  assert.deepEqual(parts.map(part => part.type), ["removed", "added"]);
  assert.equal(originalText(parts), before);
  assert.equal(resultText(parts), after);
});
