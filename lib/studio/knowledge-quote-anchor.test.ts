import assert from "node:assert/strict";
import test from "node:test";
import { quoteMatchesRange, quoteOccurrences, quoteRange } from "./knowledge-quote-anchor";

const unit = "Prix: café ☕ chaud.\r\nLe café ☕ froid.";
const quote = "café ☕";

test("a multibyte quote resolves to its second occurrence in bytes", () => {
  assert.deepEqual(quoteRange(unit, quote, 1), { occurrence: 1, startByte: 6, endByte: 15 });
  assert.deepEqual(quoteRange(unit, quote, 2), { occurrence: 2, startByte: 27, endByte: 36 });
  assert.equal(quoteRange(unit, quote, 3), null);
  assert.ok(quoteMatchesRange(unit, quote, 27, 36));
});

test("a shifted range, an invented quote and a short range are rejected", () => {
  assert.equal(quoteMatchesRange(unit, quote, 28, 37), false);
  assert.equal(quoteMatchesRange(unit, quote, 27, 35), false);
  assert.equal(quoteMatchesRange(unit, "café ☕ invented", 27, 36), false);
  assert.equal(quoteMatchesRange(unit, quote, 27, 500), false);
  assert.equal(quoteMatchesRange(unit, "", 0, 0), false);
});

test("matching is exact and overlapping matches count", () => {
  assert.equal(quoteOccurrences("aaa", "aa").length, 2);
  assert.equal(quoteOccurrences("Café", "café").length, 0);
  assert.equal(quoteOccurrences("line one\r\nline two", "one\nline").length, 0);
});

test("a saved range still matches its saved unit after the live source changes", () => {
  const saved = unit;
  const upstream = unit.replace("froid", "tiède");
  assert.ok(quoteMatchesRange(saved, quote, 27, 36));
  assert.ok(quoteMatchesRange(upstream, quote, 27, 36), "the changed edition is a new unit; this only shows the range is edition-specific");
  assert.equal(quoteMatchesRange(`Intro. ${upstream}`, quote, 27, 36), false);
});

test("text at a range is the exact bytes and rejects a split character", async () => {
  const { textAtRange } = await import("./knowledge-quote-anchor");
  const unit = "Prix: café ☕ chaud.";
  const range = quoteRange(unit, "café ☕");
  assert.ok(range);
  assert.equal(textAtRange(unit, range.startByte, range.endByte), "café ☕");
  assert.equal(textAtRange(unit, range.startByte, range.endByte - 1), null);
  assert.equal(textAtRange(unit, 0, 999), null);
  assert.equal(textAtRange(unit, 3, 3), null);
});
