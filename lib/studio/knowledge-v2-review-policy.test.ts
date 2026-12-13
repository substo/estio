import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationTarget } from "../notifications/targets";
import { parseSubjectUpdates, subjectUpdateNavigation } from "./knowledge-update-review-policy";
import {
  describeV2Outcome, parseV2Outcome, subjectChangeHref, subjectRecentChangesHref, v2KeepDisabledReason, v2ReviewAction,
  relativeTime, v2ContextLine, v2Headline, v2ListHeadline, v2StatusLine, v2Title, v2UndoDisabledReason, type V2Change,
} from "./knowledge-v2-review-policy";

const subject = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const change = "72627b67-3bb2-4298-ba88-4ef41ca25c41";

const sample: V2Change = {
  id: change, kind: "revise", state: "applied", reason: null, automatic: true, undone: false, stale: false,
  topicId: subject, headline: "The monthly price is $55.", topicName: "Pricing", before: "$50 per month", after: "$55 per month", linked: null, retiring: [], why: "The price changed.",
  quotes: [], restored: null, authority: "official", createdAt: "2026-12-12T10:00:00.000Z", decidedAt: "2026-12-12T10:00:01.000Z",
};

test("every outcome of Keep, Skip and Undo has its own plain answer, and stale explains and refreshes", () => {
  const answer = (action: "keep" | "skip" | "undo", outcome: string, extra: object = {}) =>
    describeV2Outcome(action, parseV2Outcome({ outcome, ...extra }));
  assert.deepEqual(answer("keep", "applied"), { tone: "done", message: "Saved.", refresh: true });
  assert.equal(answer("keep", "applied", { replayed: true }).message, "Already saved.");
  assert.equal(answer("skip", "dismissed").message, "Skipped.");
  assert.match(answer("undo", "undone").message, /earlier text and quotes are back/);
  assert.equal(answer("undo", "already_undone").tone, "info");
  const staleKeep = answer("keep", "stale");
  assert.equal(staleKeep.tone, "refresh");
  assert.equal(staleKeep.refresh, true);
  assert.match(staleKeep.message, /changed after the proposal[^]*Nothing was saved/);
  assert.match(answer("undo", "stale").message, /later change[^]*cannot be undone/);
  assert.match(answer("keep", "pending", { reason: "conflict" }).message, /Two sources disagree/);
  assert.match(answer("keep", "pending").message, /still waits/);
  assert.match(describeV2Outcome("keep", null).message, /could not be confirmed/);
  assert.equal(parseV2Outcome({ outcome: "exploded" }), null);
  assert.equal(parseV2Outcome(null), null);
});

test("Undo is allowed only for an automatic, current change; Keep only for a current proposal", () => {
  assert.equal(v2UndoDisabledReason(sample, true), null);
  assert.equal(v2UndoDisabledReason(sample, false), "Requires owner or admin access");
  assert.equal(v2UndoDisabledReason({ ...sample, stale: true }, true), "A takeaway has changed since this change");
  assert.equal(v2UndoDisabledReason({ ...sample, undone: true }, true), "Already undone");
  assert.equal(v2UndoDisabledReason({ ...sample, automatic: false }, true), "Only automatic changes can be undone");
  const waiting: V2Change = { ...sample, state: "pending", reason: "ask_first", automatic: false, decidedAt: null };
  assert.equal(v2KeepDisabledReason(waiting, true), null);
  assert.match(v2KeepDisabledReason({ ...waiting, stale: true }, true) ?? "", /changed after this proposal/);
  assert.equal(v2KeepDisabledReason(waiting, false), "Requires owner or admin access");
});

test("titles and status lines name what happened without telemetry", () => {
  assert.equal(v2Title(sample, "Platform"), "Revision in Platform");
  assert.equal(v2Title({ ...sample, kind: "add", reason: "conflict", state: "pending" }, "Platform"), "Conflict in Platform");
  assert.equal(v2StatusLine(sample), "Applied automatically");
  assert.equal(v2StatusLine({ ...sample, undone: true }), "Undone");
  assert.equal(v2StatusLine({ ...sample, state: "pending", reason: "ask_first", automatic: false }), "Waiting for you");
  assert.equal(v2StatusLine({ ...sample, state: "pending", reason: "conflict", automatic: false }), "Two sources disagree");
  assert.equal(v2StatusLine({ ...sample, state: "pending", reason: "ask_first", automatic: false, stale: true }), "Out of date");
  assert.equal(v2ReviewAction("revise", "conflict"), "contradict");
  assert.equal(v2ReviewAction("confirm", null), "corroborate");
  assert.equal(v2ReviewAction("add", null), "add");
});

test("a change link opens the subject page at that change, and Previous/Next walk the waiting changes", () => {
  const href = subjectChangeHref(subject, change);
  assert.equal(href, `/studio/knowledge/subjects/${subject}?updates=1&update=${change}`);
  const url = new URL(href, "https://studio.example");
  assert.deepEqual(parseSubjectUpdates(url.searchParams.get("updates"), url.searchParams.get("update")),
    { open: true, sourceId: undefined, updateId: change, applied: false, recent: false });
  assert.equal(subjectRecentChangesHref(subject), `/studio/knowledge/subjects/${subject}?updates=recent`);
  assert.equal(parseSubjectUpdates("recent", undefined).recent, true);
  assert.equal(parseSubjectUpdates("recent", undefined).open, true);
  const second = "72627b67-3bb2-4298-ba88-4ef41ca25c42", third = "72627b67-3bb2-4298-ba88-4ef41ca25c43";
  const entries = [change, second, third].map(id => ({ id, subjectId: subject, targetInsightId: null, action: "revise" }));
  const navigation = subjectUpdateNavigation(entries, subject, second);
  assert.equal(navigation.position, 2);
  assert.equal(navigation.previous?.id, change);
  assert.equal(navigation.next?.id, third);
  // A notification for a change keeps the same address.
  assert.equal(notificationTarget({ type: "studio_knowledge_change", payload: { subjectId: subject, changeId: change } }), href);
  assert.equal(notificationTarget({ type: "studio_knowledge_change", payload: { subjectId: "../x", changeId: change } }), "/settings/notifications");
});

test("the Form context line names where a change sits and what it is", () => {
  const base = { kind: "revise", reason: null, state: "pending", undone: false } as const;
  assert.equal(v2ContextLine(base, "Estio", ["Knowledge"]), "Estio / Knowledge · Proposed revision");
  assert.equal(v2ContextLine({ ...base, kind: "add" }, "Estio"), "Estio · Proposed new takeaway");
  assert.equal(v2ContextLine({ ...base, state: "applied" }, "Estio"), "Estio · Revision applied");
  assert.equal(v2ContextLine({ ...base, state: "applied", undone: true }, "Estio"), "Estio · Revision undone");
  assert.equal(v2ContextLine({ ...base, reason: "conflict" }, "Estio"), "Estio · Two sources disagree");
  assert.equal(v2Headline({ kind: "merge", reason: null }), "Takeaways merge into one");
  assert.equal(v2Headline({ kind: "revise", reason: "conflict" }), "Two sources disagree");
});

test("the review headline is the statement's own saved headline; without one the change names what happens", () => {
  assert.equal(v2Headline(sample), "The monthly price is $55.");
  assert.equal(v2Headline({ kind: "revise", reason: "conflict", headline: "Pricing is $55 or $50." }), "Pricing is $55 or $50.");
  assert.equal(v2Headline({ kind: "add", reason: null, headline: null }), "A new takeaway");
  assert.equal(v2Headline({ kind: "revise", reason: "conflict", headline: "  " }), "Two sources disagree");
  // The topic name fills the context line when no topic path is known.
  assert.equal(v2ContextLine({ ...sample, state: "pending" }, "Estio"), "Estio / Pricing · Proposed revision");
  assert.equal(v2ContextLine({ ...sample, state: "pending" }, "Estio", ["Knowledge", "Pricing"]), "Estio / Knowledge / Pricing · Proposed revision");
});

test("a list line uses the headline, then the first sentence of the text, then the plain name of the change", () => {
  assert.equal(v2ListHeadline({ kind: "revise", reason: null, headline: "One account can access several Locations." }), "One account can access several Locations.");
  assert.equal(v2ListHeadline({ kind: "add", reason: null, headline: null, text: "Pilots need approval. Each change waits. [t:0a081964-4d60-47c9-81a4-df18e0a2a005]" }), "Pilots need approval.");
  assert.equal(v2ListHeadline({ kind: "add", reason: null, text: `${"word ".repeat(40)}end` }).length, 108);
  assert.equal(v2ListHeadline({ kind: "link", reason: null, headline: null, text: "" }), "Two takeaways link");
});

test("relative times read as Form shows them", () => {
  const now = new Date("2026-12-13T12:00:00.000Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  assert.equal(relativeTime(ago(0), now), "Just now");
  assert.equal(relativeTime(ago(8), now), "8 min ago");
  assert.equal(relativeTime(ago(60), now), "1 hr ago");
  assert.equal(relativeTime(ago(26 * 60), now), "Yesterday");
  assert.equal(relativeTime(ago(3 * 24 * 60), now), "3 days ago");
  assert.equal(relativeTime("2026-11-02T09:00:00.000Z", now), "2 Nov");
});
