import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import {
  advance,
  issues,
  interval,
  queueOwners,
  incidentState,
  minute,
  report,
  type Report,
  type Rollout,
} from "../../lib/platform-health/report";
import { agentStatus } from "../../lib/platform-health/agent";
import { sample, now } from "./fixture";
import { readRollout, expectedStart } from "./rollout";
import { summarize, withBrief } from "./brief";
import { investigation } from "./investigation";
import { forward, observeRun } from "./t3";
const config = { threadId: "fixture", model: "gpt-6.3-astra", projectId: "estio", since: now - 1 };
const capacity = async () => ({ codex: { weekly: 90 } });
const rollout: Rollout = {
  revision: "abc12345",
  slot: "green",
  passes: 0,
  steps: {
    start: now - 14 * minute,
    web: now - 13 * minute,
    paused: now - 12 * minute,
    studio: now - 11 * minute,
    published: now - 10 * minute,
    active: now - 9 * minute,
    saved: now - 8 * minute,
    drained: now - minute,
  },
};
function observe(r: Report | null, at: number, d: Rollout = rollout, down = false) {
  const s = { ...sample(at), rollout: d, estio: !down };
  return report.parse(advance(r, s, issues(s, r?.latest ?? null, false, false)));
}

test("only a matching private lease identifies staging, and no token leaves the reader", async (t) => {
  const dir = await mkdtemp("/tmp/estio-rollout-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const put = (name: string, value: unknown) => writeFile(dir + "/" + name + ".json", JSON.stringify(value));
  const revision = "b".repeat(40);
  await put("current-release", { slot: "blue", token: "private-old", revision });
  await put("rollout-green", {
    ...rollout,
    steps: { start: now - 5000, web: now - 1000 },
    token: "private-new",
    revision: "a".repeat(40),
  });
  assert.equal(await readRollout(now, dir + "/"), undefined);
  await put("lease", { expectedRevision: revision, token: "private-new", heartbeatAt: now / 1000 });
  const result = await readRollout(now, dir + "/");
  assert.equal(result?.slot, "green");
  assert.doesNotMatch(JSON.stringify(result), /private|token/);
  assert.equal(await readRollout(now + minute, dir + "/"), undefined);
  await put("current-release", { slot: "green", token: "private-new", revision: "a".repeat(40) });
  assert.equal((await readRollout(now + minute, dir + "/"))?.revision, "aaaaaaaa");
});

test("planned startup matches the exact role window before publication, never the active predecessor", () => {
  assert.equal(expectedStart(rollout, "green", now - 13 * minute, now), true);
  assert.equal(expectedStart(rollout, "blue", now - 13 * minute, now), false);
  assert.equal(expectedStart(rollout, "studio", now - 11 * minute, now), true);
  assert.equal(expectedStart(rollout, "crm-green", now - 12 * minute, now), true);
  assert.equal(expectedStart(rollout, "green", now - 10 * minute, now), false);
  assert.equal(expectedStart(rollout, "relay", now, now), false);
});

test("acceptance needs two consecutive post-drain passes for the same deployment", () => {
  const first = observe(null, now);
  assert.equal(first.latest.rollout?.passes, 1);
  assert.equal(observe(first, now + interval).latest.rollout?.passes, 2);
  assert.equal(observe(first, now + interval, rollout, true).latest.rollout?.passes, 0);
  assert.equal(observe(first, now + interval * 2).latest.rollout?.passes, 1);
  assert.equal(
    observe(first, now + interval, { ...rollout, steps: { ...rollout.steps, start: now - 15 * minute } }).latest
      .rollout?.passes,
    1,
  );
  const pending = { ...rollout, steps: { ...rollout.steps, drained: undefined } };
  const r = observe(first, now + 15 * minute, pending);
  assert.equal(r.latest.rollout?.passes, 0);
  assert(r.events.some((e) => e.key === "handoff"));
});

test("a recovered check remains unverified without a targeted regression and two passes", () => {
  const at = now - 20 * minute;
  const r = advance(null, sample(at), ["heap"]);
  assert.equal(incidentState(r.events[0]), "Unresolved");
  const closed = advance(r, sample(now - interval), []);
  const first = observe(closed, now);
  assert.equal(incidentState(observe(first, now + interval).events[0]), "Recovered");
  const fix = { ...rollout, fix: "heap-" + at };
  const verified = observe(observe(closed, now, fix), now + interval, fix);
  assert.equal(incidentState(verified.events[0]), "Verified fix");
  const recurrence = advance(verified, sample(now + 2 * interval), ["heap"]);
  assert.equal(incidentState(recurrence.events[0]), "Recurring");
  const prompt = investigation(summarize(recurrence), now, {}, false);
  assert.match(prompt, /previously verified on abc12345/);
});

test("dual ownership and missing owner survive recovery as different evidence", () => {
  for (const dual of [false, true]) {
    const s = sample();
    if (dual) Object.assign(s.services![5], { online: true, queueState: "active" });
    else s.services![6].queueState = "paused";
    const onset = advance(null, s, issues(s, null, false, false));
    const r = advance(onset, sample(now + interval), []);
    const receipt = withBrief({}, r, r.latest.at, []);
    if (!("health" in receipt)) assert.fail();
    const health = receipt.health as ReturnType<typeof summarize>;
    assert.deepEqual(health.events[0].owners, queueOwners(s));
    assert.equal(!!health.events[0].dualAt, dual);
    assert.deepEqual(health.owners, { blue: "offline", green: "active" });
  }
});

test("orchestrator delegates, escalates confirmed exhaustion once, then only reminds at 30 and 120 minutes", async () => {
  let state: Parameters<typeof forward>[2] = null;
  const prompts: string[] = [];
  let r: Report | null = null;
  for (let minutes = 0; minutes <= 130; minutes += 5) {
    const s = sample(now + minutes * minute);
    Object.assign(s.services![1], { peak: 1600, exhausted: minutes === 5 ? 1 : 0 });
    r = advance(r, s, issues(s, r?.latest ?? null, false, false));
    await forward(
      config,
      summarize(r),
      state,
      s.at,
      async (v) => {
        state = v;
      },
      () => true,
      (p) => prompts.push(p),
      capacity,
    );
  }
  assert.equal(prompts.length, 4);
  assert.match(prompts[1], /Heap exhaustion confirmed/);
  for (const p of prompts.slice(2)) {
    assert.match(p, /Do not launch another child/);
    assert.doesNotMatch(p, /delegate_task/);
  }
  for (const p of prompts.slice(0, 2)) {
    assert.match(p, /Do not investigate/);
    assert.match(p, /MUST use a separate T3 research sub-agent thread/);
    assert.match(p, /delegate_task with role research/);
    assert.match(p, /gpt-6.3-astra/);
    assert.doesNotMatch(p, /investigate directly/i);
  }
});

test("capacity loss does not consume an incident or give the parent a research assignment", async () => {
  const b = summarize(advance(null, sample(), ["heap"]));
  assert.equal(
    await forward(
      config,
      b,
      null,
      now,
      async () => assert.fail(),
      () => true,
      () => assert.fail(),
      async () => ({ codex: { weekly: 0 } }),
    ),
    "capacity",
  );
  let sent = 0;
  await forward(
    config,
    b,
    null,
    now + minute,
    async () => {},
    () => true,
    () => ++sent,
    capacity,
  );
  assert.equal(sent, 1);
});

test("T3 confirms only a matching completed run and report marker without exporting any text", () => {
  const old: NonNullable<Parameters<typeof forward>[2]> = {
    threadId: "fixture",
    through: now,
    open: ["crm"],
    attempts: [now],
    uncertain: false,
    run: { id: "private-run", update: false },
    receipt: { at: now, stage: "queued", accepted: now },
  };
  const thread = {
    ...config,
    model: config.model,
    worktreePath: null,
    providerInstanceId: "codex",
    runtimeMode: "approval-required",
    latestRunId: "private-run",
    activeRunId: null,
    status: "completed",
  };
  const observe = (runId: string, marker: string) =>
    observeRun(old, config, now + minute, (n) => ({
      thread,
      messages: n
        ? [
            {
              role: "assistant",
              runId,
              text:
                (marker === "HEALTH-DEFERRED"
                  ? ""
                  : "private content [child](t3-thread://v2/env/thread:delegated-task:fixture)\n") +
                marker +
                "-" +
                now,
            },
          ]
        : [],
    }));
  const receipt = observe("private-run", "HEALTH-REPORT").receipt!;
  assert.equal(receipt.stage, "reported");
  assert.doesNotMatch(JSON.stringify(receipt), /private|runId|text|threadId/);
  assert.equal(observe("other", "HEALTH-REPORT").receipt?.stage, "unconfirmed");
  assert.equal(observe("private-run", "HEALTH-DEFERRED").receipt?.stage, "deferred");
  assert.equal(observe("private-run", "HEALTH-UPDATE").receipt?.stage, "unconfirmed");
  assert.equal(
    observeRun(old, config, now + minute, () => ({
      thread: { ...thread, status: "running", activeRunId: "private-run" },
    })).receipt?.stage,
    "running",
  );
  assert.equal(
    observeRun(old, config, now + minute, () => ({ thread: { ...thread, status: "failed" } })).receipt?.stage,
    "failed",
  );
  assert.equal(agentStatus({ ...receipt, text: "private" }, now + minute, now + minute), null);
  assert.equal(agentStatus(receipt, now + minute, now + 40 * minute), null);
  assert.deepEqual(agentStatus(receipt, now + minute, now + minute), receipt);
});

test("only a lease-confirmed planned switch with both slots healthy can explain a transient mismatch", () => {
  const s = sample();
  s.release = null;
  s.switching = { linked: "green", published: "blue", leaseFresh: true, revision: "eeaaaaaa" };
  s.rollout = { ...rollout, steps: { start: now - 2 * minute, switch: now - 5000 } };
  s.services![0].online = true;
  Object.assign(s.services![5], { online: true, queueState: "active" });
  s.services![6].queueState = "paused";
  assert.deepEqual(issues(s, null, false, false), []);
  assert.deepEqual(issues({ ...s, at: now + interval }, null, false, false), ["services"]);
  assert.deepEqual(issues({ ...s, substo: false }, null, false, false), ["substo", "services"]);
  s.services![0].exhausted = 1;
  assert.deepEqual(issues(s, null, false, false), ["heap"]);
  s.switching.leaseFresh = false;
  assert.deepEqual(issues(s, null, false, false), ["services", "heap"]);
});

test("the parent can defer before dispatch but cannot retry an ambiguous submission", async () => {
  const incident = advance(null, sample(), ["crm"]);
  const later = advance(incident, sample(now + 10 * minute), ["crm"]);
  const old: NonNullable<Parameters<typeof forward>[2]> = {
    threadId: "fixture",
    through: now,
    open: ["crm"],
    attempts: [now],
    uncertain: false,
    run: { id: "private-run", update: false },
    receipt: { at: now, stage: "deferred", accepted: now },
  };
  const prompts: string[] = [];
  await forward(
    config,
    summarize(later),
    old,
    later.latest.at,
    async () => {},
    () => true,
    (p) => prompts.push(p),
    capacity,
  );
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /delegate_task/);
  const uncertain = { ...old, uncertain: true, receipt: { at: now, stage: "uncertain" as const } };
  const prolonged = advance(later, sample(now + 30 * minute), ["crm"]);
  await forward(
    config,
    summarize(prolonged),
    uncertain,
    prolonged.latest.at,
    async () => assert.fail(),
    () => true,
    () => assert.fail(),
    capacity,
  );
});

test("receipt size stays bounded with all service groups, timeline and incident history", () => {
  const s = sample();
  s.rollout = rollout;
  for (const p of s.services!)
    Object.assign(p, {
      peak: 1700,
      crashes: 1,
      forwardLoops: 100,
      exhausted: 1,
      errors: 3,
      work: [{ name: "page", started: 321, active: 2, peak: 1700 }],
    });
  s.services![6].queueState = "paused";
  const r = advance(null, s, issues(s, null, false, false));
  const result = withBrief({ padding: "x".repeat(900) }, r, now, []);
  assert(Buffer.byteLength(JSON.stringify(result)) <= 4096);
  assert("health" in result);
  const b = result.health as ReturnType<typeof summarize>;
  assert.equal(b.events.find((e) => e.key === "crm")?.owners?.green, "paused");
  assert.equal(b.events.find((e) => e.key === "heap")?.fatalAt, now);
});

test("repeat heap incident carries prior peak and workload even outside the last hour", () => {
  const past = sample(now - 120 * minute);
  Object.assign(past.services![1], {
    peak: 1722,
    gcMs: 480,
    phase: "serving",
    work: [{ name: "forward", peak: 1722, started: 60, active: 32 }],
  });
  const first = advance(null, past, ["heap"]);
  const closed = advance(first, sample(now - 115 * minute), []);
  const current = sample();
  Object.assign(current.services![0], { online: true, exhausted: 1, peak: 1813, phase: "draining" });
  const prompt = investigation(summarize(advance(closed, current, ["heap"])), now - minute, {}, false);
  assert.match(prompt, /earlier process evidence .*1722.*forward/);
  assert.match(prompt, /process evidence .*draining.*1813/);
});
