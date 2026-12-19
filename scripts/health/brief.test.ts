import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, minute, type Report } from "../../lib/platform-health/report";
import { heartbeat } from "../../lib/platform-backups/policy";
import { describe, summarize, withBrief } from "./brief";
import { forward, ready, binding } from "./t3";
import { sendGmail } from "./gmail";
import { sample, now } from "./fixture";

const config = binding.parse({ threadId: "mcp:launch:example", model: "model", since: now - 60000 });
const start = advance(null, { ...sample(), substo: false }, ["substo"]);
const end = advance(start, sample(now + 10 * minute), []);
function harness() {
  const messages: string[] = [];
  let saved: Parameters<typeof forward>[2] = null;
  const run = (r: Report, t = r.latest.at, available = true, fail = false) =>
    forward(
      config,
      summarize(r),
      saved,
      t,
      async (s) => {
        saved = s;
      },
      () => available,
      (p) => {
        messages.push(p);
        if (fail) throw Error();
      },
      async () => ({codex:{weekly:90}}),
    );
  return { run, messages, uncertain: () => saved?.uncertain };
}

test("owner email contains timing, impact, readings and a first check without log or query data", async () => {
  const raw: string[] = [];
  const mock: typeof fetch = async (url, options) => {
    if (String(url).endsWith("token")) return Response.json({ access_token: "private" });
    if (String(url).endsWith("profile")) return Response.json({ emailAddress: "owner@example.test" });
    raw.push(Buffer.from(JSON.parse(String(options?.body)).raw, "base64url").toString());
    return Response.json({ id: "sent" });
  };
  const grant = {
    owner: "owner@example.test",
    clientId: "private",
    clientSecret: "private",
    refreshToken: "private",
  };
  await sendGmail(grant, "incident", "substo", "1", mock, { current: summarize(start), prior: "" });
  await sendGmail(grant, "recovery", "", "2", mock, { current: summarize(end), prior: "substo" });
  await sendGmail(grant, "test", "", "3", mock, { current: summarize(end), prior: "" });
  assert.match(raw[0], /Subject: .*Alert - Substo check failed/);
  assert.match(raw[0], /Estio responding .* Substo check failed/);
  assert.match(raw[0], /First seen 2026-12-18 12:00 UTC/);
  assert.match(raw[0], /Caddy route/);
  assert.match(raw[0], /Free disk 9.00 GiB/);
  assert.match(raw[1], /observed for 10 min/);
  assert.doesNotMatch(raw[1], /Caddy route/);
  assert.match(raw[2], /delivery test/);
  assert.doesNotMatch(raw.join(""), /private|abc12345abcd|statements|refresh_token/);
});
test("backup and service summaries give specific evidence even if the database reading is unavailable", () => {
  const s = sample();
  s.db = null;
  s.services![1].crashes = 3;
  s.services![1].peak = 1811;
  s.truncated = true;
  const lines = describe(
    summarize(advance(null, s, ["backups", "loop", "postgres"]), ["late"]),
    "incident",
    "",
  ).lines.join(" ");
  assert.match(lines, /No verified backup in the last 14 hours/);
  assert.match(lines, /green had 3 unexpected restarts/);
  assert.match(lines, /1811 MiB/);
  assert.match(lines, /Log coverage is incomplete/);
  assert.match(lines, /Database reading unavailable/);
});
test("private heartbeat is backward compatible, bounded and excludes unrelated fields", () => {
  const receipt = { at: new Date(now).toISOString(), latest: null, problems: [] };
  const packet = withBrief(receipt, start, now, []);
  assert.deepEqual(heartbeat.parse(packet), receipt);
  assert.ok("health" in packet);
  assert.doesNotMatch(JSON.stringify(packet), /abc12345abcd|statements|logs/);
  assert.deepEqual(withBrief(receipt, start, now + 11 * minute, []), receipt);
  const large = { ...receipt, padding: "x".repeat(4000) };
  assert.equal(withBrief(large, start, now, []), large);
  assert.equal(withBrief(receipt, null, now, []), receipt);
});
test("T3 receives one incident and one recovery. Normal checks, tests, duplicates and replay stay quiet", async () => {
  const h = harness();
  await h.run(advance(null, sample(), []));
  await h.run(start);
  await h.run(start);
  await h.run(advance(start, { ...sample(now + 5 * minute), substo: false }, ["substo"]));
  await h.run(end);
  await h.run(start);
  await h.run(advance(end, sample(now + 20 * minute), []));
  assert.equal(h.messages.length, 2);
  assert.match(h.messages[0], /Substo check failed/);
  assert.match(h.messages[1], /observed for 10 min/);
  assert.equal(h.uncertain(), false);
});
test("a brief incident between Mac checks is summarized once, and old or future samples are ignored", async () => {
  const h = harness();
  await h.run(start, now + 21 * minute);
  await h.run(start, now - minute);
  await h.run(end, end.latest.at, false);
  assert.equal(h.messages.length, 0);
  await h.run(end);
  await h.run(end);
  assert.equal(h.messages.length, 1);
  assert.match(h.messages[0], /Recovered/);
});
test("T3 rejects untrusted input and strips all unapproved text", async () => {
  const b = summarize(start);
  const send = (raw: unknown) =>
    forward(
      config,
      raw,
      null,
      now,
      async () => {},
      () => true,
      (p) => assert.doesNotMatch(p, /external|abc12345abcd/),
      async () => ({codex:{weekly:90}}),
    );
  await send({ ...b, logs: "external", db: { ...b.db, sql: "external" } });
  await assert.rejects(send({ ...b, events: [{ key: "external", start: now, end: null }] }));
  await assert.rejects(send({ ...b, release: { ...b.release, revision: "external" } }));
  await assert.rejects(send({ ...b, events: [{ key: "disk", start: now + 1, end: null }] }));
  assert.equal(binding.safeParse({ ...config, threadId: "--help" }).success, false);
});
test("T3 targets only the approved idle thread and never answers a pending question", () => {
  const thread = {
    ...config,
    runtimeMode: "approval-required",
    providerInstanceId: "codex",
    status: "completed",
    activeRunId: null,
    pendingRequestCount: 0,
    archived: false,
    settled: false,
    snoozed: false,
  };
  assert.ok(ready({ thread }, config));
  for (const change of [
    { status: "running" },
    { pendingRequestCount: 1 },
    { runtimeMode: "full-access" },
    { archived: true },
    { settled: true },
    { snoozed: true },
    { threadId: "different" },
    { model: "other" },
    { providerInstanceId: "other" },
  ])
    assert.equal(ready({ thread: { ...thread, ...change } }, config), false);
});
test("a lost CLI response leaves a reservation, and at most four turns run per rolling hour", async () => {
  const h = harness();
  await assert.rejects(h.run(start, now, true, true));
  assert.equal(h.uncertain(), true);
  await h.run(start);
  assert.equal(h.messages.length, 1);
  let r = start;
  for (let i = 1; i <= 5; i++) {
    r = advance(r, sample(now + i * 10 * minute), i % 2 ? [] : ["disk"]);
    await h.run(r);
  }
  assert.equal(h.messages.length, 4);
  await h.run(advance(r, sample(now + 60 * minute), ["disk"]));
  assert.equal(h.messages.length, 5);
});
test("comparisons follow continuous readings and stop at gaps", () => {
  const before = advance(null, sample(now - 5 * minute), []);
  const s = sample();
  s.host!.free -= 45 * 2 ** 20;
  s.host!.available += 90 * 2 ** 20;
  const during = advance(before, s, ["memory"]);
  const lines = describe(summarize(during), "incident", "").lines.join(" ");
  assert.match(lines, /Over 5 min, disk use rose by 45 MiB and memory use fell by 90 MiB/);
  const gap = advance(during, sample(now + 20 * minute), ["gap"]);
  assert.equal(summarize(gap).baseline, null);
});
