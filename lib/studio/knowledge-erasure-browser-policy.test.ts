import assert from "node:assert/strict";
import { test } from "node:test";
import { clearKnowledgeDrafts } from "./knowledge-erasure-browser-policy";

test("draft invalidation clears every subject in one account and Location", () => {
  const marker = "synthetic-draft-erasure-marker-445";
  const values = new Map([
    ["studio:ask-draft:v1:current:location:a:subject", marker],
    ["studio:knowledge-edit:v1:current:location:b:change", marker],
    ["studio:ask-draft:v1:current:location-other:a:subject", "Other Location"],
    ["studio:ask-draft:v1:other:location:a:subject", "Other account"],
    ["studio:knowledge-chat:v1:current:location", "Layout preference"],
  ]);
  clearKnowledgeDrafts({
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key); },
  }, "current", "location");
  assert.deepEqual([...values.values()], ["Other Location", "Other account", "Layout preference"]);
});
