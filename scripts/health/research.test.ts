import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, day, minute, type Issue, type Report } from "../../lib/platform-health/report";
import { agentReceipt } from "../../lib/platform-health/agent";
import { now, sample } from "./fixture";
import { summarize, type Brief } from "./brief";
import { deliveryState, forward, observeRun } from "./t3";
import { childLinks, fingerprint, planResearch, research } from "./research";

const config = { threadId: "parent", projectId: "estio", since: now - 1, model: "gpt-6.3-astra" };
const first = "t3-thread://v2/environment/thread:delegated-task:command%3Amcp%3Afixture%3Adelegate-task%3Aone";
const second = first.replace("one", "two");
const at = (n: number) => now + n * minute;
function fixture() {
  let state: Parameters<typeof forward>[2] = null;
  const prompts: string[] = [];
  let probes = 0;
  let report: Report | null = null;
  function observe(n: number, keys: Issue[]) {
    const s = sample(at(n));
    report = advance(report, s, keys);
    return summarize(report);
  }
  async function send(b: Brief, fail = false) {
    return forward(
      config,
      b,
      state,
      b.at,
      async (value) => {
        state = deliveryState.parse(JSON.parse(JSON.stringify(value)));
      },
      () => true,
      (text) => {
        prompts.push(text);
        if (fail) throw Error("ambiguous response");
        return "run:" + prompts.length;
      },
      async () => {
        probes++;
        return { codex: { weekly: 90 } };
      },
    );
  }
  function finish(type: string, text = "", runId = state?.run?.id) {
    if (!state?.run) assert.fail("no submitted run");
    const id = state.run.id;
    const message = { role: "assistant", runId, text: text + "\nHEALTH-" + type + "-" + state.through };
    state = deliveryState.parse(
      observeRun(state, config, state.through + 1000, (n) => ({
        thread: {
          ...config,
          worktreePath: null,
          providerInstanceId: "codex",
          runtimeMode: "approval-required",
          status: "completed",
          latestRunId: id,
          activeRunId: null,
        },
        messages: n ? [message] : [],
      })),
    );
  }
  return { observe, send, finish, prompts, state: () => state, probes: () => probes };
}
const link = (uri = first) => "[child](" + uri + ")";

test("confirmed research survives recovery, process restart, release change and repeat reminders", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["disk"]));
  assert.match(h.prompts[0], /delegate_task/);
  h.finish("REPORT", "private diagnosis\n" + link() + "\nHEALTH-PENDING disk");
  assert.equal(h.state()?.receipt?.stage, "reported");
  assert.doesNotMatch(JSON.stringify(h.state()), /private diagnosis/);
  const completed = h.state()?.receipt?.lastReport;
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  const repeat = h.observe(20, ["disk"]);
  repeat.events[0].revision = "12345678";
  await h.send(repeat);
  const notice = h.prompts[2];
  assert.match(notice, /Do not launch another child/);
  assert.match(notice, /recommendation pending at last report/);
  assert.match(notice, /abc12345 → 12345678/);
  assert(notice.includes(first));
  assert.doesNotMatch(notice, /delegate_task|orchestrator_capabilities|private diagnosis/);
  h.finish("UPDATE", link());
  assert.equal(h.state()?.receipt?.stage, "reused");
  assert.equal(h.state()?.receipt?.lastReport, completed);
  assert.doesNotMatch(JSON.stringify(agentReceipt.parse(h.state()?.receipt)), /thread|link|private|history/);
  await h.send(h.observe(50, ["disk"]));
  assert(h.prompts[3].includes(first));
  assert.equal(h.probes(), 1);
  assert.equal(h.prompts.filter((p) => p.includes("delegate_task")).length, 1);
});

test("in-flight work preserves its run until completion, including an unseen recurrence", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["substo"]));
  const pending = h.state();
  await h.send(h.observe(10, []));
  const again = h.observe(20, ["substo"]);
  await h.send(again);
  assert.deepEqual(h.state(), pending);
  assert.equal(h.prompts.length, 1);
  h.finish("REPORT", link());
  await h.send(again);
  assert.equal(h.prompts.length, 2);
  assert(h.prompts[1].includes(first));
  assert.doesNotMatch(h.prompts[1], /delegate_task/);
});

test("a mixed alert assigns only new checks and links each report to the correct check", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["disk"]));
  h.finish("REPORT", link());
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  await h.send(h.observe(20, ["disk", "redis"]));
  const scope = h.prompts[2].split("\n").find((s) => s.includes("Research scope"))!;
  assert.match(scope, /redis/);
  assert.doesNotMatch(scope, /disk/);
  assert(h.prompts[2].includes(first));
  h.finish("REPORT", link() + "\n" + link(second));
  const index = h.state()?.history;
  assert.equal(index?.find((row) => row.key === "disk")?.link, first);
  assert.equal(index?.find((row) => row.key === "redis")?.link, second);
});

test("a confirmed fix invalidates earlier research and triggers one regression investigation", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["web"]));
  h.finish("REPORT", link() + "\nHEALTH-PENDING web");
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  const again = h.observe(20, ["web"]);
  again.events[0].prior!.verified = "12345678";
  await h.send(again);
  assert.match(h.prompts[2], /regression after verified fix 12345678/);
  assert.match(h.prompts[2], /delegate_task/);
  assert.doesNotMatch(h.prompts[2], /recommendation pending/);
  h.finish("REPORT", link() + "\n" + link(second));
  assert.equal(h.state()?.history?.[0].link, second);
  assert.equal(h.state()?.history?.[1].verified, "12345678");
});

test("only material process changes warrant another child for an open heap incident", async () => {
  const h = fixture();
  const heap = (n: number, role: "green" | "blue" | "studio") => {
    const b = h.observe(n, ["heap"]);
    b.events[0].memory = { role, peak: 1550 + n, phase: "serving", workload: "forward", fatal: false, gcMs: n };
    return b;
  };
  await h.send(heap(0, "green"));
  h.finish("REPORT", link());
  await h.send(heap(10, "blue"));
  assert.equal(h.prompts.length, 1);
  await h.send(heap(20, "studio"));
  assert.equal(h.prompts.length, 2);
  assert.match(h.prompts[1], /investigate only the changed evidence/);
  assert.match(h.prompts[1], /delegate_task/);
});

test("an uncertain dispatch stays reserved across a clear and recurrence", async () => {
  const h = fixture();
  await assert.rejects(h.send(h.observe(0, ["backups"]), true));
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  await h.send(h.observe(20, ["backups"]));
  assert.match(h.prompts[2], /without a confirmed report/);
  assert.equal(h.probes(), 1);
});

test("only an explicit pre-dispatch deferral releases the original reservation", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["redis"]));
  h.finish("DEFERRED");
  assert.equal(h.state()?.history?.length, 0);
  await h.send(h.observe(10, ["redis"]));
  assert.match(h.prompts[1], /delegate_task/);
  h.finish("DEFERRED", link());
  assert.equal(h.state()?.receipt?.stage, "unconfirmed");
  assert.equal(h.state()?.history?.length, 1);
});

test("URLs, reply bodies, mismatched runs and ambiguous links cannot become report references", async () => {
  for (const [text, run] of [
    [link("https://example.test"), undefined],
    [link(first + "?private=1"), undefined],
    [link("t3-thread://v2/env/parent"), undefined],
    [link() + link(second), undefined],
    [link(), "wrong-run"],
  ] as const) {
    const h = fixture();
    await h.send(h.observe(0, ["crm"]));
    h.finish("REPORT", text, run);
    assert.equal(h.state()?.receipt?.stage, "unconfirmed");
    assert.equal(h.state()?.history?.[0].link, undefined);
    assert.doesNotMatch(JSON.stringify(h.state()), /private|t3-thread|example.test/);
  }
  assert.deepEqual(childLinks(link() + link()), [first]);
});

test("history is scoped, bounded and expires without changing activation or sending old events", () => {
  const b = summarize(advance(null, sample(), ["disk"]));
  const event = b.events[0];
  const row = {
    key: event.key,
    signature: fingerprint(b, event),
    start: now,
    sample: now,
    reported: now,
    link: first,
  };
  const records = Array.from({ length: 48 }, (_, i) => ({
    ...row,
    sample: now - i,
    link: first + "x".repeat(400),
  }));
  assert(Buffer.byteLength(JSON.stringify(research.parse(records))) < 50000);
  assert.equal(research.safeParse([...records, row]).success, false);
  const later = now + 31 * day;
  const current = { ...b, at: later, events: [{ ...event, start: later }] };
  const plan = planResearch(current, current.events, records, now, false);
  assert.deepEqual(plan.keys, ["disk"]);
  assert.equal(plan.history.length, 1);
  assert.equal(plan.links.length, 0);
});

test("quiet verification invalidates stale advice beyond the seven-day server history", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["web"]));
  h.finish("REPORT", link() + "\nHEALTH-PENDING web");
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  const quiet = h.observe(20, []);
  quiet.events[0].verified = { at: at(20), revision: "11111111" };
  await h.send(quiet);
  assert.equal(h.prompts.length, 2);
  assert.equal(h.state()?.history?.[0].verified, "11111111");
  await h.send(h.observe(8 * 24 * 60, ["web"]));
  assert.match(h.prompts[2], /regression after verified fix 11111111/);
  assert.match(h.prompts[2], /delegate_task/);
  assert.doesNotMatch(h.prompts[2], /recommendation pending/);
});

test("a reuse acknowledgment must contain the specific previous child link", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["substo"]));
  h.finish("REPORT", link());
  await h.send(h.observe(10, []));
  h.finish("UPDATE");
  await h.send(h.observe(20, ["substo"]));
  h.finish("UPDATE", link(second));
  assert.equal(h.state()?.receipt?.stage, "unconfirmed");
  assert.equal(h.state()?.history?.[0].link, first);
});

test("provider and failure evidence separate distinct cases without comparing volatile readings", () => {
  const b = summarize(advance(null, sample(), ["estio"]));
  const e = b.events[0];
  const timeout = fingerprint(b, { ...e, probes: ["timeout", "timeout"] });
  assert.notEqual(timeout, fingerprint(b, { ...e, probes: [502, 502] }));
  assert.notEqual(timeout, fingerprint(b, { ...e, key: "substo", probes: ["timeout", "timeout"] }));
  assert.notEqual(
    fingerprint({ ...b, backups: ["late"] }, { ...e, key: "backups" }),
    fingerprint({ ...b, backups: ["storage"] }, { ...e, key: "backups" }),
  );
  assert.notEqual(
    fingerprint(b, { ...e, key: "crm", owners: { blue: "paused", green: "offline" } }),
    fingerprint(b, { ...e, key: "crm", owners: { blue: "active", green: "active" }, dualAt: now }),
  );
});

test("enrollment changes cannot import another project's local results", async () => {
  const h = fixture();
  await h.send(h.observe(0, ["disk"]));
  h.finish("REPORT", link());
  const b = h.observe(20, ["disk"]);
  let prompt = "";
  await forward(
    { ...config, projectId: "separate" },
    b,
    h.state(),
    b.at,
    async () => {},
    () => true,
    (p) => {
      prompt = p;
    },
    async () => ({ codex: { weekly: 90 } }),
  );
  assert.match(prompt, /delegate_task/);
  assert(!prompt.includes(first));
});
