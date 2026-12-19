import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createForwardingGuard, forwardingRejection, maxForwardedActions } from "../../lib/ops/action-forwarding";
import { classify } from "./services";
import { sample } from "./fixture";
import { advance, issues } from "../../lib/platform-health/report";
import { brief, describe, withBrief } from "./brief";
import { investigation } from "./investigation";

function attempt(guard: ReturnType<typeof createForwardingGuard>, headers: Record<string, string>, method = "POST") {
  const request = { method, headers: { ...headers } } as IncomingMessage;
  const response = new EventEmitter() as ServerResponse;
  const forwarded = guard.observe(request, response);
  const sent = request.headers as Record<string, string>;
  return { headers: sent, forwarded, status: forwardingRejection(method, new Headers(sent)), close: () => response.emit("close") };
}

const forwarded = { "next-action": "synthetic", "x-action-forwarded": "1" };

test("a routed action gets one forward and repeated hops stop before another handler", () => {
  const guard = createForwardingGuard();
  for (const ordinary of [attempt(guard, {}), attempt(guard, { "next-action": "fixture" }), attempt(guard, forwarded, "GET")]) {
    assert.equal(ordinary.forwarded, false);
    assert.equal(ordinary.status, null);
  }
  const first = attempt(guard, forwarded);
  assert.equal(first.status, null);
  const repeated = attempt(guard, first.headers);
  assert.equal(repeated.status, 508);
  assert.equal(attempt(guard, repeated.headers).status, 508);
  assert.deepEqual(guard.sample(), { active: 1, loops: 2, busy: 0 });
  first.close();
  assert.deepEqual(guard.sample(), { active: 0, loops: 0, busy: 0 });
});

test("in-flight forwards are bounded per process and release capacity on disconnect", () => {
  const guard = createForwardingGuard();
  const running = Array.from({ length: maxForwardedActions }, () => attempt(guard, forwarded));
  assert.ok(running.every(r => r.status === null));
  for (let i = 0; i < 2000; i++) assert.equal(attempt(guard, forwarded).status, 503);
  assert.deepEqual(guard.sample(), { active: maxForwardedActions, loops: 0, busy: 2000 });
  running[0].close();
  running[0].close();
  const next = attempt(guard, forwarded);
  assert.equal(next.status, null);
  next.close();
  for (const request of running) request.close();
  assert.equal(guard.sample().active, 0);
});

test("forwarding incidents survive the health projection without request or error text", () => {
  const s = sample();
  const counts = classify([
    "[action-guard] loops=12 busy=1", "[action-guard] loops=2 busy=0",
    "failed to forward action response TypeError: fetch failed",
    "  at async private", "  at async private", "  at async private",
    "  [cause]: HeadersTimeoutError", "    code: 'UND_ERR_HEADERS_TIMEOUT'",
  ].join("\n"));
  Object.assign(s.services![1], counts);
  const keys = issues(s, null, false, false);
  assert.deepEqual(keys, ["errors"]);
  const receipt = withBrief({}, advance(null, s, keys), s.at, []);
  if (!("health" in receipt)) assert.fail();
  const health = brief.parse(receipt.health);
  assert.match(describe(health, "incident", "").lines.join(" "), /14 blocked repeat forwards/);
  const note = investigation(health, s.at - 1, {}, false);
  assert.match(note, /forwards blocked 14/);
  assert.match(note, /at capacity 1/);
  assert.match(note, /header timeouts 1/);
  assert.doesNotMatch(JSON.stringify(receipt), /private|UND_ERR/);
});
