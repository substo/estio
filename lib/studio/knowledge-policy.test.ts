import assert from "node:assert/strict";
import test from "node:test";
import { availableKnowledgeReviewActions, knowledgeSearchQuery, knowledgePage, knowledgeStatus, knowledgeTopic, maySubmitKnowledgeReview, readKnowledgeReviewDraft } from "./knowledge-policy";

const topic = "20000000-0000-4000-8000-000000000002";

test("knowledge filters reject repeated and malformed query values", () => {
  assert.equal(knowledgeStatus(["pending", "all"]), "all");
  assert.equal(knowledgeStatus("approved"), "approved");
  assert.equal(knowledgeTopic([topic, topic]), null);
  assert.equal(knowledgeTopic(topic.toUpperCase()), topic);
  assert.equal(knowledgePage(["2", "3"]), 0);
  assert.equal(knowledgePage("-1"), 0);
  assert.equal(knowledgePage("2"), 2);
});

test("the default list shows all findings and search normalizes bounded query text", () => {
  assert.equal(knowledgeStatus(undefined), "all");
  assert.equal(knowledgeStatus("pending"), "pending");
  assert.equal(knowledgeStatus("rejected"), "rejected");
  assert.equal(knowledgeSearchQuery(["leaf", "branches"]), "");
  assert.equal(knowledgeSearchQuery("  quoted name  "), "quoted name");
  assert.equal(knowledgeSearchQuery("x".repeat(200)).length, 160);
});

test("review policy blocks missing Location access and impersonation", () => {
  assert.equal(maySubmitKnowledgeReview({ hasLocationAccess: false, isImpersonating: false }), false);
  assert.equal(maySubmitKnowledgeReview({ hasLocationAccess: true, isImpersonating: true }), false);
  assert.equal(maySubmitKnowledgeReview({ hasLocationAccess: true, isImpersonating: false }), true);
  assert.deepEqual(availableKnowledgeReviewActions("pending"), ["approve", "reject"]);
  assert.deepEqual(availableKnowledgeReviewActions("approved"), ["reopen"]);
  assert.deepEqual(availableKnowledgeReviewActions("rejected"), ["reopen"]);
});

test("review draft validates the action and keeps the exact optional note", () => {
  const form = new FormData();
  form.set("action", "approve");
  form.set("reason", "  Keep this wording.  \n");
  assert.deepEqual(readKnowledgeReviewDraft(form), { action: "approve", reason: "  Keep this wording.  \n" });
  form.set("reason", "x".repeat(2001));
  assert.throws(() => readKnowledgeReviewDraft(form), /2,000/);
  form.set("reason", "");
  form.set("action", "delete");
  assert.throws(() => readKnowledgeReviewDraft(form), /Choose/);
});
