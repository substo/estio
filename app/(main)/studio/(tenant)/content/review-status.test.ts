import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewIsWorking, reviewStatusLabel } from "./review-status";

test("status words are plain and never raw codes", () => {
  assert.equal(reviewStatusLabel(true, "queued", "Result saved"), "Result saved");
  assert.equal(reviewStatusLabel(false, "queued", "x"), "Waiting to start");
  assert.equal(reviewStatusLabel(false, "running", "x"), "Working on it");
  assert.equal(reviewStatusLabel(false, "dead", "x"), "Failed");
  assert.equal(reviewStatusLabel(false, "failed", "x"), "Failed");
  assert.equal(reviewStatusLabel(false, "cancelled", "x"), "Cancelled");
  assert.equal(reviewStatusLabel(false, "odd_code", "x"), "Processing");
  assert.equal(reviewStatusLabel(false, null, "x"), "Status unavailable");
});

test("pages refresh only while a run can still finish", () => {
  assert.equal(reviewIsWorking(false, "queued"), true);
  assert.equal(reviewIsWorking(false, "running"), true);
  assert.equal(reviewIsWorking(false, "failed"), false);
  assert.equal(reviewIsWorking(false, undefined), false);
  assert.equal(reviewIsWorking(true, "running"), false);
});
