import { presentKnowledgeStatement } from "./knowledge-screens-presenter";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { KnowledgeEntity, KnowledgeTakeaway, KnowledgeUpdateCard } from "./knowledge-screens-data";
import { groupTakeaways, parseBriefCitations, subjectHref, undoDisabledReason, updateGroup, updatesHref } from "./knowledge-screens-presenter";
import { parseScreenCommand, updateCommand } from "./knowledge-screen-commands";

const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const creator: KnowledgeEntity = { id: "creator", name: "Creator A", kind: "creator", role: "by" };
const product: KnowledgeEntity = { id: "product", name: "Product B", kind: "product", role: "about" };
const first: KnowledgeTakeaway = {
  id, topicId: id, statement: "Membership", kind: "claim", lens: "offer", authority: "expert",
  entities: [product, creator, creator], evidence: [], evidenceCount: 0, independentlySupported: false,
};

test("lens comparison prefers creator attribution, deduplicates links and retains unattributed takeaways", () => {
  const groups = groupTakeaways([
    first,
    { ...first, id: "about", entities: [product] },
    { ...first, id: "none", entities: [] },
    { ...first, id: "excluded", lens: "feature" },
  ], "offer");
  assert.deepEqual(groups.map(group => [group.entity?.id, group.takeaways.map(item => item.id)]),
    [["creator", [id]], ["product", ["about"]], [undefined, ["none"]]]);
});

test("brief citation parsing retains punctuation, invalid tokens, and adjacent citations", () => {
  assert.deepEqual(parseBriefCitations(`Evidence [t:invalid] [t:${id.toUpperCase()}][t:${id}].`), [
    { text: "Evidence [t:invalid] " }, { id }, { id }, { text: "." },
  ]);
  assert.deepEqual(parseBriefCitations(""), []);
});

test("topic and update URLs preserve active filters across pages", () => {
  assert.equal(subjectHref(id, id, "offer", 2), `/studio/knowledge/subjects/${id}?lens=offer&page=2`);
  assert.equal(updatesHref(id, true, 1), `/studio/knowledge/updates?subject=${id}&view=timeline&page=1`);
  assert.deepEqual(["add", "revise", "contradict"].map(action => updateGroup(action as "add" | "revise" | "contradict")), ["New", "Changed", "Conflicts"]);
});

test("undo requires a live automatic update with matching insight versions", () => {
  const card = {
    update: { status: "auto_applied", action: "revise", target_insight_id: id, decision: { targetVersion: 2, newInsightId: id, newVersion: 1 } },
    target: { version: 2 }, added: { status: "approved", version: 1 },
  } as KnowledgeUpdateCard;
  assert.equal(undoDisabledReason(card, true), null);
  assert.equal(undoDisabledReason(card, false), "Requires owner or admin access");
  assert.equal(undoDisabledReason({ ...card, added: null }, true), "A takeaway has changed since this update");
  assert.equal(undoDisabledReason({ ...card, target: { ...card.target!, version: 3 } }, true), "A takeaway has changed since this update");
  assert.equal(undoDisabledReason({ ...card, update: { ...card.update, status: "applied" } }, true), "Only automatic updates can be undone");
  assert.equal(undoDisabledReason({ ...card, update: { ...card.update, undone_at: "2026-12-01" } }, true), "Already undone");
});

test("update command validation preserves conflict preference and the subject-root topic path", () => {
  const command = { action: "apply", requestId: id, updateId: id, edits: { statement: " Revised ", lens: "offer", topicPath: [], winner: "target" } };
  assert.deepEqual(parseScreenCommand(updateCommand, command), { ...command, edits: { ...command.edits, statement: "Revised" } });
  assert.throws(() => parseScreenCommand(updateCommand, { ...command, edits: { winner: "both" } }));
  assert.throws(() => parseScreenCommand(updateCommand, { ...command, edits: { lens: "unknown" } }));
});

test("leading source attribution is removed from display while qualifications stay intact", () => {
  assert.equal(presentKnowledgeStatement("The speaker says that the agency may earn $4,000."), "The agency may earn $4,000.");
  assert.equal(presentKnowledgeStatement("The creator recommends plain language."), "Plain language.");
  assert.equal(presentKnowledgeStatement("The video says: Measure customer outcomes."), "Measure customer outcomes.");
  assert.equal(presentKnowledgeStatement("One creator says the agency may earn $4,000."), "One creator says the agency may earn $4,000.");
});
