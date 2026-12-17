import assert from "node:assert/strict";
import test from "node:test";
import { changeReaction, reactionMessage, readBrainstormSession, withRecentReactions } from "./brainstorm-session";

test("resume preserves old bookmarks and rejects foreign positions, malformed votes and injected text", () => {
  const turn = crypto.randomUUID();
  const id = turn + ":0";
  const recordId = crypto.randomUUID();
  const prior = { recordId, turnIds: [turn], marked: [id] };
  assert.deepEqual(readBrainstormSession(prior), { ...prior, reactions: [] });
  assert.equal(readBrainstormSession({ ...prior, turnIds: ["unknown"] }), null);
  const loaded = readBrainstormSession({ ...prior, marked: [id, id, turn + ":20", recordId + ":0"],
    reactions: [null, { id, like: true }, { id: recordId + ":0", like: false }, { id: turn + ":1", like: "yes" },
      { id, like: false, title: "Generated text" }], message: "Injected text" });
  assert.deepEqual(loaded, { ...prior, reactions: [{ id, like: false }] });
});

test("reactions belong to an exact round and position even when two ideas have the same title", () => {
  const votes = Array.from({ length: 6 }, (_, i) => ({ id: crypto.randomUUID() + ":0", like: i === 1 }));
  const changed = changeReaction(votes, { ...votes[0], like: true });
  assert.equal(changed.length, 6);
  assert.deepEqual(changed.at(-1), { ...votes[0], like: true });
  const titles = new Map(votes.map(({ id }, index) => [id, index < 3 ? "Same title" : "Title " + index]));
  const next = withRecentReactions("Go", changed, titles);
  assert.match(next, /Avoid.*Title 3.*Avoid.*Title 4.*Avoid.*Title 5.*Keep.*Same title/);
  assert.equal(next.split("Same title").length, 2);
  assert.equal(withRecentReactions("Go", changed, new Map()), "Go");
});

test("a long reaction keeps typed feedback intact and fits the message limit", () => {
  const text = "v".repeat(600);
  const message = reactionMessage({ title: "Angle", brief: "x".repeat(1800), text: "Details" }, false, text);
  assert.match(message, /Drop this direction.*\nAngle\nDetails/);
  assert.ok(message.endsWith(text));
  const result = withRecentReactions(message, [{ id: "turn:0", like: false }], new Map([["turn:0", "Angle"]]));
  assert.match(result, /Avoid.*Angle/);
  assert.equal(withRecentReactions("a".repeat(1999), [{ id: "turn:0", like: false }], new Map([["turn:0", "Angle"]])), "a".repeat(1999));
});
