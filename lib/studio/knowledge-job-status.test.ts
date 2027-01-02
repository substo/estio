import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationTarget } from "../notifications/targets";
import { canAuthorizeKnowledgePaste, canResumeKnowledgePaste, knowledgeJobState, knowledgeStopNotice, studioJobHref } from "./knowledge-job-status";

test("Knowledge Jobs distinguish recovery, Mac, provider, authority and budget", () => {
  const job = { kind: "studio.knowledge_agent", status: "queued", last_error_code: null };
  assert.equal(knowledgeJobState({ ...job, pasteWait: "mac" })?.href, "/settings/devices/computer");
  assert.equal(knowledgeJobState({ ...job, pasteWait: "provider" })?.href, "/settings/ai");
  assert.equal(knowledgeJobState({ ...job, pasteWait: "authority" })?.label, "Needs attention");
  assert.equal(knowledgeJobState({ ...job, status: "running", leaseExpired: true })?.label, "Waiting to resume");
  assert.equal(knowledgeJobState({ ...job, status: "failed", last_error_code: "knowledge_time_limit" })?.label, "Waiting for budget recovery");
  assert.equal(knowledgeJobState({ ...job, status: "failed", budgetExhausted: true })?.label, "Run allowance exhausted");
  assert.equal(knowledgeJobState({ ...job, videoComparison: true, budgetExhausted: true })?.label, "Run allowance exhausted");
  assert.equal(knowledgeJobState({ ...job, videoComparison: true, status: "failed", last_error_code: "knowledge_token_limit" })?.detail,
    "A video section exceeded its lease token limit.");
});

test("a budget-stop notification opens the exact job", () => {
  const jobId = "cbd94698-de00-4aae-ac6a-a34b399dfdf2";
  assert.match(knowledgeStopNotice("knowledge_budget_exhausted"), /Knowledge limit/);
  assert.equal(notificationTarget({ type: "studio_knowledge_stopped", deepLinkUrl: studioJobHref(jobId) }),
    `/studio/jobs?job=${jobId}#job-${jobId}`);
});


test("only the requester gets a recovery action and exhaustion needs a new grant", () => {
  const failed = { status: "failed", pasteRequester: true, budgetExhausted: false, pasteProgress: { done: 2, total: 14 } };
  assert.equal(canResumeKnowledgePaste(failed), true);
  assert.equal(canResumeKnowledgePaste({ ...failed, pasteRequester: false }), false);
  assert.equal(canAuthorizeKnowledgePaste(failed), false);
  const exhausted = { ...failed, budgetExhausted: true };
  assert.equal(canResumeKnowledgePaste(exhausted), false);
  assert.equal(canAuthorizeKnowledgePaste(exhausted), true);
  assert.equal(canAuthorizeKnowledgePaste({ ...exhausted, pasteRequester: false }), false);
  assert.equal(canAuthorizeKnowledgePaste({ ...exhausted, pasteProgress: { done: 14, total: 14 } }), false);
});
