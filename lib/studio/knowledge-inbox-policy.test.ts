import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INBOX_CHUNK, ageLabel, bulkKeepable, bulkLabel, chunkIds, inboxHref, inboxKey, inboxSummary, nextActive, parseInboxQuery, selectRange, updateKind, UPDATE_KIND_SQL,
} from "./knowledge-inbox-policy";

const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const other = "72627b67-3bb2-4298-ba88-4ef41ca25c41";

test("the inbox address is the contract other screens link through", () => {
  assert.equal(inboxHref(), "/studio/knowledge/inbox");
  assert.equal(inboxHref({ view: "review" }), "/studio/knowledge/inbox");
  assert.equal(inboxHref({ subject: id }), `/studio/knowledge/inbox?subject=${id}`);
  assert.equal(inboxHref({ source: other, subject: id, kind: "added" }), `/studio/knowledge/inbox?subject=${id}&source=${other}&kind=added`);
  assert.equal(inboxHref({ view: "auto", open: id }), `/studio/knowledge/inbox?view=auto&open=${id}`);
});

test("the address is parsed defensively and round-trips", () => {
  const link = inboxHref({ view: "auto", subject: id, source: other, kind: "merged", open: other });
  const params = Object.fromEntries(new URL(link, "https://example.test").searchParams);
  assert.deepEqual(parseInboxQuery(params), { filters: { view: "auto", subject: id, source: other, kind: "merged" }, open: other });
  assert.deepEqual(parseInboxQuery({ view: "nope", subject: "not-an-id", source: ["x"], kind: "weird", open: "1" }), { filters: { view: "review" }, open: undefined });
  assert.deepEqual(parseInboxQuery({ subject: id.toUpperCase() }).filters, { view: "review", subject: id });
  assert.deepEqual(parseInboxQuery({ kind: ["revised", "added"] }).filters, { view: "review", kind: "revised" });
});

test("a change is added, revised, merged, moved, retired, supporting or a conflict", () => {
  assert.equal(updateKind("add", "insert"), "added");
  assert.equal(updateKind("add", "create_topic"), "added");
  assert.equal(updateKind("add"), "added");
  assert.equal(updateKind("add", "merge"), "merged");
  assert.equal(updateKind("add", "move"), "moved");
  assert.equal(updateKind("revise", "revise"), "revised");
  assert.equal(updateKind("retire"), "retired");
  assert.equal(updateKind("corroborate"), "supports");
  assert.equal(updateKind("contradict", "flag_conflict"), "conflict");
  // The SQL twin must name every kind the function can return, in the same order of precedence.
  for (const kind of ["conflict", "supports", "retired", "merged", "moved", "added", "revised"]) assert.ok(UPDATE_KIND_SQL.includes(`'${kind}'`), kind);
  assert.ok(UPDATE_KIND_SQL.indexOf("'merged'") < UPDATE_KIND_SQL.indexOf("'added'"));
});

test("a row summary says what changed in one line, led by its kind", () => {
  assert.equal(inboxSummary({ kind: "added", summary: "Memberships cost $97." }), "Adds: Memberships cost $97.");
  assert.equal(inboxSummary({ kind: "revised", summary: "  ", statement: "The price is now $55 per month. Billing is monthly." }), "Revises: The price is now $55 per month.");
  assert.equal(inboxSummary({ kind: "merged", summary: "One takeaway about pricing.", retiring: 3 }), "Merges 3 takeaways: One takeaway about pricing.");
  assert.equal(inboxSummary({ kind: "merged", retiring: 1 }), "Merges takeaways");
  assert.equal(inboxSummary({ kind: "retired" }), "Retires a takeaway");
  assert.equal(inboxSummary({ kind: "supports", summary: "A second source agrees." }), "Supports: A second source agrees.");
});

test("age reads as minutes, hours, days and weeks", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(ageLabel("2026-12-11T11:59:40Z", now), "just now");
  assert.equal(ageLabel("2026-12-11T11:15:00Z", now), "45 min ago");
  assert.equal(ageLabel("2026-12-11T09:00:00Z", now), "3 h ago");
  assert.equal(ageLabel("2026-12-08T12:00:00Z", now), "3 d ago");
  assert.equal(ageLabel("2026-11-20T12:00:00Z", now), "3 w ago");
  assert.equal(ageLabel("garbage", now), "");
});

test("shift-click selects the rows between the anchor and the target in list order", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual(selectRange(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(selectRange(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(selectRange(order, null, "c"), ["c"]);
  assert.deepEqual(selectRange(order, "gone", "c"), ["c"]);
  assert.deepEqual(selectRange(order, "a", "missing"), []);
});

test("bulk runs go in chunks of the server limit, in order, and a conflict is never kept in bulk", () => {
  const all = Array.from({ length: 60 }, (_, index) => `id${index}`);
  const chunks = chunkIds(all);
  assert.deepEqual(chunks.map(chunk => chunk.length), [INBOX_CHUNK, INBOX_CHUNK, 10]);
  assert.deepEqual(chunks.flat(), all);
  assert.deepEqual(chunkIds([]), []);
  assert.equal(bulkKeepable({ kind: "conflict" }), false);
  assert.equal(bulkKeepable({ kind: "revised" }), true);
});

test("after a decision the position is kept: the row that slides into the gap becomes active", () => {
  const order = ["a", "b", "c", "d"];
  assert.equal(nextActive(order, "b", new Set(["b"])), "c");
  assert.equal(nextActive(order, "d", new Set(["d"])), "c");
  assert.equal(nextActive(order, "a", new Set(["a", "b"])), "c");
  assert.equal(nextActive(order, "a", new Set(["b"])), "a");
  assert.equal(nextActive(order, "a", new Set(order)), null);
  assert.equal(nextActive(order, null, new Set(["a"])), "b");
});

test("keyboard: j and k move, x selects, a keeps, s skips, and typing or dialogs are left alone", () => {
  assert.equal(inboxKey({ key: "j" }), "next");
  assert.equal(inboxKey({ key: "ArrowDown" }), "next");
  assert.equal(inboxKey({ key: "k" }), "previous");
  assert.equal(inboxKey({ key: "x" }), "select");
  assert.equal(inboxKey({ key: "Enter" }), "open");
  assert.equal(inboxKey({ key: "Escape" }), "close");
  assert.equal(inboxKey({ key: "a" }), "keep");
  assert.equal(inboxKey({ key: "s" }), "skip");
  assert.equal(inboxKey({ key: "a", metaKey: true }), "all");
  assert.equal(inboxKey({ key: "A", ctrlKey: true }), "all");
  assert.equal(inboxKey({ key: "s", ctrlKey: true }), null);
  assert.equal(inboxKey({ key: "a", typing: true }), null);
  assert.equal(inboxKey({ key: "j", dialog: true }), null);
  assert.equal(inboxKey({ key: "z" }), null);
  // k moves, so Keep does not share it.
  assert.notEqual(inboxKey({ key: "k" }), "keep");
});

test("progress reads as the step being done", () => {
  assert.equal(bulkLabel("keep", 12), "Keep 12 updates");
  assert.equal(bulkLabel("skip", 1), "Skip 1 update");
  assert.equal(bulkLabel("keep", 40, 12), "Keeping 13 of 40…");
  assert.equal(bulkLabel("undo", 3, 3), "Undoing 3 of 3…");
});
