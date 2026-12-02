import assert from "node:assert/strict";
import { test } from "node:test";
import { ExchangeBuilder, type Exchange } from "./knowledge-conversation-exchanges";
import { lowValueReason, ToolRollup } from "./knowledge-conversation-shaping";

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

test("drops only whole messages that carry nothing", () => {
  for (const text of ["ok", "Continue.", "yes!", "go", "Deploy", "thanks", "👍", "Please continue"]) assert.equal(lowValueReason("user", text), "acknowledgement", text);
  for (const text of ["Deploy it to production after the migration check", "no, use the second option", "continue with the Location rename"]) assert.equal(lowValueReason("user", text), null, text);
  assert.equal(lowValueReason("user", "<task-notification>done</task-notification>"), "wrapper");
  assert.equal(lowValueReason("user", "Same ask", "same ask"), "repeated");
  assert.equal(lowValueReason("assistant", "Done."), "status_ping");
  assert.equal(lowValueReason("assistant", "Working on it, running tests"), "status_ping");
  assert.equal(lowValueReason("assistant", "Started the migration and verified every route afterwards."), null);
  assert.equal(lowValueReason("assistant", "Deployed revision abc1234 and verified the route."), null);
});

test("an exchange is the owner message and the final answers, kept whole and never cut", () => {
  const long = "A long final answer with a decision. ".repeat(500);
  const builder = new ExchangeBuilder<number>("claude_code", "c".repeat(32), "1970-01-01T00:00:00.000Z");
  const closed: Exchange<number>[] = [];
  const feed = (role: "user" | "assistant" | "tool", text: string, n: number) => {
    const exchange = builder.push({ timestamp: at(n), role, text }, n, n + 1);
    if (exchange) closed.push(exchange);
  };
  feed("user", "Make the picker one entry", 0);
  feed("tool", "Requested file edit: lib/studio/a.ts\nRequested file edit: lib/studio/b.ts", 1);
  feed("tool", "Requested file edit: lib/studio/c.ts\nRequested commit: Merge the sources", 2);
  feed("assistant", long, 3);
  feed("user", "ok", 4);
  feed("user", "Now the second part", 5);
  feed("user", "now the second part", 6);
  feed("user", "And the third part", 7);
  assert.equal(closed.length, 1, "one exchange closes when the next owner message follows an answer");
  const [first] = closed;
  assert.deepEqual(first.turns.map(turn => turn.role), ["user", "tool", "assistant"]);
  assert.equal(first.turns[1].text, "Edited 3 files under lib/studio/; commit: Merge the sources");
  assert.equal(first.turns[2].text, long.trim(), "no character cut");
  assert.equal(first.position, 5, "the cursor sits just before the next owner message");
  assert.equal(first.dropped, 1, "the bare acknowledgement");
  assert.equal(builder.flush(), null, "an unanswered owner message is held");
  const forced = builder.flush(true)!;
  assert.deepEqual(forced.turns.map(turn => turn.text), ["Now the second part", "And the third part"], "a repeated identical owner message is dropped; consecutive owner messages stay together");
});

test("collapses edit lines to one line per exchange", () => {
  assert.equal(new ToolRollup().add("Requested file edit: lib/x.ts").text(), "Edited lib/x.ts");
  assert.equal(new ToolRollup().add("Requested commit: One").add("Requested commit: Two").text(), "commit: One | Two");
});
