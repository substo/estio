import test from "node:test";
import assert from "node:assert/strict";
import { isSlashShortcut, nextSegmentIndex, reviewKeyAction } from "./keyboard";

const key = (k: string, target: unknown = { tagName: "BODY", closest: () => null }, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, target, ...extra });

test("/ focuses search only when the user is not typing", () => {
  assert.equal(isSlashShortcut(key("/")), true);
  assert.equal(isSlashShortcut(key("/", { tagName: "INPUT" })), false);
  assert.equal(isSlashShortcut(key("/", { tagName: "DIV", isContentEditable: true })), false);
  assert.equal(isSlashShortcut(key("/", { tagName: "BUTTON", closest: (s: string) => s.includes("dialog") ? {} : null })), false);
  assert.equal(isSlashShortcut(key("/", null, { metaKey: true })), false);
});

test("segmented control arrows wrap, skip disabled options and jump with Home and End", () => {
  const none = [false, false, false];
  assert.equal(nextSegmentIndex(0, "ArrowRight", none), 1);
  assert.equal(nextSegmentIndex(2, "ArrowRight", none), 0);
  assert.equal(nextSegmentIndex(0, "ArrowLeft", none), 2);
  assert.equal(nextSegmentIndex(0, "ArrowRight", [false, true, false]), 2);
  assert.equal(nextSegmentIndex(1, "Home", [true, false, false]), 1);
  assert.equal(nextSegmentIndex(0, "End", none), 2);
  assert.equal(nextSegmentIndex(1, "a", none), 1);
  assert.equal(nextSegmentIndex(0, "ArrowRight", [true, true, true]), 0);
});

test("review keys move, decide and close, but never while typing", () => {
  assert.equal(reviewKeyAction(key("ArrowLeft")), "prev");
  assert.equal(reviewKeyAction(key("]")), "next");
  assert.equal(reviewKeyAction(key("K")), "keep");
  assert.equal(reviewKeyAction(key("e")), "edit");
  assert.equal(reviewKeyAction(key("s")), "skip");
  assert.equal(reviewKeyAction(key("Escape", { tagName: "TEXTAREA" })), "close");
  assert.equal(reviewKeyAction(key("k", { tagName: "TEXTAREA" })), null);
  assert.equal(reviewKeyAction(key("k", undefined, { metaKey: true })), null);
});
