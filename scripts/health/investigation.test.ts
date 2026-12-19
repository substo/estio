import test from "node:test";
import assert from "node:assert/strict";
import { advance, issues, minute } from "../../lib/platform-health/report";
import { brief, describe, summarize, withBrief } from "./brief";
import { routes } from "../../lib/platform-health/subscriptions";
import { investigation } from "./investigation";
import { forward, ready } from "./t3";
import { releaseObservation } from "./services";
import { sample, now } from "./fixture";

const config = { threadId: "thread", model: "gpt-6.3-astra", projectId: "estio", since: now - 1 };
const time = new Date(now).toISOString();
const manifest = { slot: "green" as const, revision: "a".repeat(40), at: time };
const link = "/home/martin/estio-app-blue";
const hint = { expectedRevision: manifest.revision, heartbeatAt: (now - 3000) / 1000 };
const usage = { claude: { weekly: 38, session: 11 }, codex: { weekly: 22 } };
const incident = advance(null, { ...sample(), substo: false }, ["substo"]);
const recovery = advance(incident, sample(now + 10 * minute), []);

test("the tightest reported window ranks only eligible high-effort models by difficulty", () => {
  const medium = routes(usage, "medium");
  assert.deepEqual(
    medium.map((t) => t.model),
    ["gpt-6.2-sol", "claude-sonnet-5-5"],
  );
  assert.deepEqual(medium[0].options, { reasoningEffort: "high" });
  assert.deepEqual(medium[1].options, { effort: "high" });
  const hard = routes({ codex: { weekly: 80, daily: 11 }, claude: { session: 60, weekly: 50 } }, "hard");
  assert.deepEqual(
    hard.map((t) => t.model),
    ["claude-opus-5-5", "gpt-6.3-astra"],
  );
  assert.deepEqual(routes({ claude: { weekly: 60, opus: 0 }, codex: { session: 3 } }, "hard"), []);
  assert.deepEqual(routes({ claude: {}, codex: { astra: 55 } }, "hard"), []);
});
test("a live slot switch survives recovery as evidence without hiding a concurrent fault", () => {
  const observation = releaseObservation(manifest, link, hint, now)!;
  assert.equal(observation.release, null);
  assert.deepEqual(observation.switching, {
    published: "green",
    linked: "blue",
    revision: "aaaaaaaa",
    leaseFresh: true,
  });
  assert.equal(releaseObservation(manifest, link, { ...hint, heartbeatAt: 0 }, now)?.switching?.leaseFresh, false);
  assert.equal(
    releaseObservation(manifest, link, { ...hint, expectedRevision: "b".repeat(40) }, now)?.switching?.leaseFresh,
    false,
  );
  assert.equal(releaseObservation(manifest, "/untrusted", hint, now), null);
  assert.equal(
    releaseObservation(manifest, "/home/martin/estio-app-green", null, now)?.release?.revision,
    "aaaaaaaa",
  );
  const s = { ...sample(), ...observation };
  s.services![0].crashes = 1;
  s.services![2].crashes = 1;
  s.services![0].exhausted = 1;
  const keys = issues(s, null, false, false);
  assert.ok(keys.includes("services") && keys.includes("heap") && keys.includes("crash"));
  const r = advance(advance(null, s, keys), sample(now + 5 * minute), []);
  const b = summarize(r);
  const text = investigation(b, now - 1, usage, false);
  assert.match(text, /gpt-6.3-astra/);
  assert.match(text, /blue .*heap failures 1/);
  assert.match(text, /studio .*restart signals 1/);
  const notes = describe(b, "recovery", keys.join(",")).lines.join(" ");
  assert.match(notes, /deployment heartbeat matched/);
  assert.doesNotMatch(notes, /token|expectedRevision|heartbeatAt/);
  const receipt = { at: time, latest: null, problems: [] };
  const packet = withBrief(receipt, r, r.latest.at, []);
  assert.ok("health" in packet);
  assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 4096);
});
test("a short completed incident gets one read-only diagnostic assignment even if the opening sample was missed", async () => {
  const prompts: string[] = [];
  await forward(
    config,
    summarize(recovery),
    null,
    recovery.latest.at,
    async () => {},
    () => true,
    (p) => prompts.push(p),
    async () => usage,
  );
  assert.equal(prompts.length, 1);
  for (const word of [
    "orchestrator_capabilities",
    "delegate_task",
    "approval-required",
    "gpt-6.2-sol",
    "claude-sonnet-5-5",
    "mitigation",
    "rollback",
    "No repair",
    "git show",
    "substo began",
  ])
    assert.ok(prompts[0].includes(word), word);
  assert.doesNotMatch(prompts[0], /110 words|abc12345abcd|gpt-6\.3-astra/);
});
test("recovery, quiet checks, pre-activation and pending prompts cannot spend a second child turn", async () => {
  let prior: Parameters<typeof forward>[2] = null;
  const sent: string[] = [];
  let calls = 0;
  const run = (r: typeof incident, available = () => true) =>
    forward(
      config,
      summarize(r),
      prior,
      r.latest.at,
      async (s) => {
        prior = s;
      },
      available,
      (p) => sent.push(p),
      async () => {
        calls++;
        return usage;
      },
    );
  await run(advance(null, sample(now - 2), ["disk"]));
  await run(advance(null, sample(), []));
  assert.equal(calls, 0);
  let idle = true;
  await run(incident, () => {
    const v = idle;
    idle = false;
    return v;
  });
  assert.equal(sent.length, 0);
  await run(incident);
  await run(recovery);
  assert.equal(calls, 2);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Do not launch another child/);
  assert.doesNotMatch(sent[1], /delegate_task/);
});
test("provider probe failure defers diagnosis without parent research or raw errors", async () => {
  let text = "";
  const result = await forward(
    config,
    summarize(incident),
    null,
    now,
    async () => {},
    () => true,
    (p) => {
      text = p;
    },
    async () => {
      throw Error("private diagnostic");
    },
  );
  assert.equal(result,"capacity");
  assert.equal(text,"");
  assert.doesNotMatch(text, /private diagnostic/);
  assert.equal(brief.safeParse({ ...summarize(incident), activity: [{ role: "unknown" }] }).success, false);
});
const enrolled = {
  ...config,
  runtimeMode: "approval-required",
  providerInstanceId: "codex",
  activeRunId: null,
  pendingRequestCount: 0,
  status: "completed",
  archived: false,
  settled: true,
  snoozed: false,
  worktreePath: null,
};
test("settling the enrolled root thread preserves every other delivery guard", () => {
  for (const settled of [false, true]) {
    const thread = { ...enrolled, settled };
    assert.ok(ready({ thread }, config));
    for (const change of [
      { projectId: "scratch" },
      { worktreePath: "other" },
      { threadId: "other" },
      { model: "other" },
      { providerInstanceId: "other" },
      { runtimeMode: "full-access" },
      { status: "running" },
      { activeRunId: "busy" },
      { pendingRequestCount: 1 },
      { archived: true },
      { snoozed: true },
      { settled: undefined },
      { settled: "false" },
    ])
      assert.equal(ready({ thread: { ...thread, ...change } }, config), false);
  }
});
test("a settled thread receives a missed short incident once and stays quiet until another incident", async () => {
  let prior: Parameters<typeof forward>[2] = null;
  const prompts: string[] = [];
  let checks = 0;
  const run = (r: typeof incident) =>
    forward(
      config,
      summarize(r),
      prior,
      r.latest.at,
      async (s) => {
        prior = s;
      },
      () => {
        checks++;
        return ready({ thread: enrolled }, config);
      },
      (p) => prompts.push(p),
      async () => usage,
    );
  await run(advance(null, sample(), []));
  assert.equal(checks, 0);
  await run(recovery);
  await run(recovery);
  await run(advance(recovery, sample(now + 20 * minute), []));
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /delegate_task/);
  assert.equal(checks, 2);
  const repeat = advance(recovery, { ...sample(now + 30 * minute), substo: false }, ["substo"]);
  await run(repeat);
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[1], /delegate_task/);
  assert.match(prompts[1], /prior submission without a confirmed report/);
  await run(advance(repeat, sample(now + 40 * minute), []));
  assert.equal(prompts.length, 3);
  assert.match(prompts[2], /Do not launch another child/);
});
test("a recovered pressure incident retains the original CPU sample, separate from current readings", () => {
  const hot = sample();
  hot.host!.cpu = 98;
  const r = advance(advance(null, hot, ["pressure"]), sample(now + 10 * minute), []);
  const packet = withBrief({ at: time }, r, r.latest.at, []);
  if (!("health" in packet)) assert.fail();
  const b = brief.parse(packet.health);
  assert.equal(b.host?.cpu, 25);
  assert.equal(b.events[0].onset?.cpu, 98);
  assert.match(investigation(b, now - 1, usage, false), /"cpu":98/);
});
test("new project enrollment never replays an older incident or recovery from the same thread", async () => {
  const since = now + minute;
  const prior = {
    threadId: config.threadId,
    through: now,
    open: ["substo" as const],
    attempts: [],
    uncertain: false,
  };
  await forward(
    { ...config, since },
    summarize(recovery),
    prior,
    recovery.latest.at,
    async () => assert.fail(),
    () => true,
    () => assert.fail(),
    async () => assert.fail(),
  );
});
