import assert from "node:assert/strict";
import test from "node:test";
import { parseSubjectUpdates, subjectUpdateNavigation, subjectUpdatesHref } from "./knowledge-update-review-policy";

const subjectId = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const nextSubjectId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const sourceId = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
const entries = [
  { id: "first", subjectId, targetInsightId: null, action: "add" },
  { id: "second", subjectId, targetInsightId: "takeaway", action: "revise" },
  { id: "third", subjectId: nextSubjectId, targetInsightId: null, action: "add" },
];

test("Next continues to the first update in the next subject and Previous returns to the preceding subject", () => {
  const first = subjectUpdateNavigation(entries, subjectId);
  assert.equal(first.position, 1);
  assert.equal(first.local.length, 2);
  assert.equal(first.next?.id, "second");
  assert.equal(first.previous?.id, "third");
  const end = subjectUpdateNavigation(entries, subjectId, "second");
  assert.equal(end.position, 2);
  assert.equal(end.next?.subjectId, nextSubjectId);
  const following = subjectUpdateNavigation(entries, nextSubjectId, end.next?.id);
  assert.equal(following.position, 1);
  assert.equal(following.previous?.id, "second");
  assert.equal(following.next?.id, "first");
  assert.equal(subjectUpdateNavigation(entries.slice(2), nextSubjectId).next, undefined);
});

test("source review URL round-trips the filter and an exact update", () => {
  const url = new URL(subjectUpdatesHref(subjectId, { sourceId, updateId: nextSubjectId }), "https://example.test");
  assert.equal(url.pathname, `/studio/knowledge/subjects/${subjectId}`);
  assert.deepEqual(parseSubjectUpdates(url.searchParams.get("updates"), url.searchParams.get("update")), {
    open: true, sourceId, updateId: nextSubjectId, applied: false, recent: false,
  });
  assert.equal(parseSubjectUpdates(`applied:${sourceId}`, null).applied, true);
  assert.equal(parseSubjectUpdates(`source:${sourceId}:other`, ["next"]).open, false);
  assert.equal(parseSubjectUpdates(null, "next").open, true);
});

test("subjects without matching updates render an empty review", () => {
  const missing = subjectUpdateNavigation(entries.slice(2), subjectId);
  assert.equal(missing.current, undefined);
  assert.equal(missing.position, 0);
  assert.deepEqual(missing.local, []);
});

test("an explicit missing or foreign review ID never selects the first local update", () => {
  for (const id of ["missing", "third"]) {
    const selection = subjectUpdateNavigation(entries, subjectId, id);
    assert.equal(selection.local.length, 2);
    assert.equal(selection.position, 0);
    assert.equal(selection.current, undefined);
    assert.equal(selection.previous, undefined);
    assert.equal(selection.next, undefined);
  }
});
