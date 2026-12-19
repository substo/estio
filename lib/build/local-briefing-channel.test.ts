import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import test from "node:test";
import { checkBlock, localBriefingHook, readWindowMs, receipt, type BriefingRun } from "./local-briefing-channel";

const scope = { subjectId: "library", app: "estio", projectId: "estio-pilot" };
const decision = {
  kind: "decision", text: "Reuse a URL.", reason: "Keep notes.",
  citation: { ...scope, recordId: "duplicate", revision: 2 },
  feedbackCitation: { ...scope, recordId: "feedback", revision: 1 },
};
const evidence = {
  status: "found", reason: null, match: "explicit", incomplete: true,
  subject: { id: scope.subjectId, revision: 2, app: scope.app, name: "Library", scope: scope.app, kind: "feature" },
  scopes: [{ app: "estio", accepted: [decision], omitted: 0 }],
  openWork: { status: "unknown", reason: null, items: [] }, release: { status: "unknown" },
};
const block = (data: object) => "Synthetic instructions\n<dearbuild-evidence>\n" + JSON.stringify(data) + "\n</dearbuild-evidence>";
const encoded = Buffer.from(block(evidence)).toString("base64");

test("strict projection keeps both scoped citations and the complete UTF-8 limit", () => {
  checkBlock(block(evidence));
  for (const patch of [
    { feedbackCitation: undefined }, { citation: { ...decision.citation, projectId: "foreign" } },
    { feedbackCitation: { ...decision.feedbackCitation, subjectId: "foreign" } },
    { citation: { ...decision.citation, app: "substo" } }, { reason: "" }, { token: "private" },
    { text: "🎥".repeat(1950) },
  ]) assert.throws(() => checkBlock(block({ ...evidence, scopes: [
    { app: "estio", accepted: [{ ...decision, ...patch }], omitted: 0 },
  ] })));
});

function simulate() {
  const sent: string[] = [];
  const pipe = new Duplex({
    read() {},
    write(chunk, _, done) { sent.push(chunk.toString().trimEnd()); done(); },
  });
  let paused = 0, delivered = 0;
  const run: BriefingRun = {
    acceptIfCurrent() { delivered++; return true; },
    pause() { paused++; },
  };
  let active = run;
  const hook = localBriefingHook(pipe, () => active);
  const respond = (line: string) => pipe.push(Buffer.from(line + "\n"));
  function closed() {
    assert.equal(delivered, 0);
    assert.equal(paused, 1);
    assert.ok(pipe.destroyed);
    assert.equal(pipe.listenerCount("data"), 0);
  }
  return { hook, sent, pipe, respond, closed, replace: () => { active = { ...run }; } };
}

test("reject stale, malformed, oversized, partial and pipelined replies with no fallback", async () => {
  for (const bad of ["stale", "partial", "pipeline", "overflow", "invalid utf8", "extra", "malformed"]) {
    const h = simulate();
    const result = h.hook.readContext("startup");
    const request = h.sent[0];
    assert.match(request, /^read-context startup 1 [a-f0-9]{32}$/);
    if (bad === "stale") h.respond(request.replace(/ [a-f0-9]{32}$/, " stale") + " " + encoded);
    if (bad === "partial") { h.pipe.push(request); h.pipe.push(null); }
    if (bad === "pipeline") h.respond(request + " " + encoded + "\napply bad");
    if (bad === "overflow") h.pipe.push("x".repeat(11_101));
    if (bad === "invalid utf8") h.respond(request + " /w==");
    if (bad === "extra") h.respond(request + " " + encoded + " ");
    if (bad === "malformed") h.respond(request + " e30=");
    assert.equal(await result, "paused");
    assert.equal(await h.hook.readContext("before-edit"), "paused");
    assert.equal(h.sent.length, 1);
    h.closed();
  }
});

test("wrong receipt, expired read, disconnect or a swapped run at apply cannot install staged bytes", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const cause of ["receipt", "expiry", "disconnect", "run"]) {
    const h = simulate();
    const result = h.hook.readContext("startup");
    const frame = h.sent[0] + " " + encoded;
    h.pipe.push(frame.slice(0, 7));
    h.respond(frame.slice(7));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.sent[1], "ready " + receipt(frame));
    if (cause === "run") h.replace();
    if (cause === "expiry") now += readWindowMs;
    h.respond("apply " + receipt(cause === "receipt" ? frame + "x" : frame));
    if (cause === "disconnect") h.hook.close();
    assert.equal(await result, "paused");
    h.closed();
  }
});

test("before-edit cannot start a session and concurrent calls close it", async () => {
  const first = simulate();
  assert.equal(await first.hook.readContext("before-edit"), "paused");
  assert.deepEqual(first.sent, []);
  first.closed();
  const second = simulate();
  const pending = second.hook.readContext("startup");
  assert.equal(await second.hook.readContext("before-edit"), "paused");
  assert.equal(await pending, "paused");
  second.closed();
});
