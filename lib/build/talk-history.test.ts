import assert from "node:assert/strict";
import test from "node:test";
import { ownerDelimiter } from "./playbook";
import { boundedHistory, historyBytes, maxMessages, promptDigest, reconcileHistory, type TalkMessage } from "./talk-history";

const submission = (id: string, text = "Same question"): TalkMessage => ({
  id, role: "owner", sent: true, text, dispatch: { runId: id, batch: id, digest: promptDigest(text) },
});
const first = submission("a"), next = submission("b");
const echo = (m: TalkMessage) => ({ role: "user", runId: m.id, text: m.text });
const reply = { role: "assistant", runId: "b", text: "Reply" };

test("a limited window keeps earlier submissions, and expansion restores their order without duplicating them", () => {
  const current = [first, next];
  const limited = reconcileHistory(current, [{ ...reply, runId: "a" }, echo(next), reply], true);
  assert.equal(limited.more, true);
  assert.deepEqual(limited.messages.map(m => m.id), ["a", "t-0-a", "b", "t-2-b"]);
  const expanded = reconcileHistory(limited.messages, [echo(first), { ...reply, runId: "a" }, echo(next), reply]);
  assert.equal(expanded.incomplete, false);
  assert.deepEqual(expanded.messages.map(m => m.id), ["a", "t-1-a", "b", "t-3-b"]);
  for (const source of [[echo(next)], [echo(first), echo(first), echo(next)], [echo(next), echo(first)]]) {
    const held = reconcileHistory(expanded.messages, source);
    assert.equal(held.incomplete, true);
    assert.equal(held.controls, false);
    assert.deepEqual(held.messages, expanded.messages);
  }
});

test("old generated prompts stay hidden and do not replace a later bound submission", () => {
  const prefix = reconcileHistory([], [{ role: "user", runId: "old", text: "Private prefix" }, reply]);
  assert.ok(prefix.incomplete);
  assert.deepEqual(prefix.messages.map(m => m.text), ["Reply"]);
  const legacy: TalkMessage = { id: "original", text: "Original", role: "owner", sent: true };
  for (const old of [{ role: "user", runId: "old", text: "Private" + ownerDelimiter + "Start" },
    { role: "user", runId: "old", text: "", echo: promptDigest("Private") }]) {
    const result = reconcileHistory([legacy, next], [old, echo(next), reply]);
    assert.ok(result.incomplete);
    assert.deepEqual(result.messages.slice(0, 2), [legacy, next]);
    assert.equal(result.messages.at(-1)?.text, "Reply");
    assert.doesNotMatch(JSON.stringify(result), /Private|Start/);
  }
});

test("projected history evicts remote rows first and reports when originals alone exhaust the budget", () => {
  const pending: TalkMessage = { id: "pending", text: "Pending", role: "owner", sent: false };
  const remote: TalkMessage = { id: "remote", text: "Reply", role: "agent" };
  const byCount = boundedHistory([first, ...Array(maxMessages).fill(remote), pending]);
  assert.equal(byCount.messages.length, maxMessages);
  assert.equal(byCount.messages[0], first);
  assert.equal(byCount.messages.at(-1), pending);
  assert.ok(byCount.more && byCount.fits);
  const byBytes = boundedHistory([first, ...Array(200).fill({ ...remote, text: "界".repeat(20000) }), pending]);
  assert.ok(byBytes.more && byBytes.fits);
  assert.ok(Buffer.byteLength(JSON.stringify(byBytes.messages)) <= historyBytes);
  assert.equal(byBytes.messages[0], first);
  assert.equal(byBytes.messages.at(-1), pending);
  assert.equal(boundedHistory([...Array(maxMessages).fill(first), pending]).fits, false);
  assert.equal(boundedHistory(Array(160).fill(submission("long", "界".repeat(8000)))).fits, false);
});
