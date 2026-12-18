import test from "node:test";
import assert from "node:assert/strict";
import type { ProcessRequest } from "../../lib/studio/companion/process";
import { macReport } from "../../lib/platform-backups/policy";
import { minute } from "../../lib/platform-health/report";
import { reportedAllowance, routes, routingCapacity } from "../../lib/platform-health/subscriptions";
import { parseClaudeCapacity, readCapacity, sampleAllowance } from "./allowance";

function claude(limits: unknown, fields: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: "estio-plan-limits",
      response: {
        subscription_type: "pro",
        accountEmail: "private@example.test",
        rate_limits_available: true,
        rate_limits: limits,
        ...fields,
      },
    },
  });
}
function codex(minutes: number) {
  return JSON.stringify({
    id: 2,
    result: { rateLimitsByLimitId: { codex: { primary: { usedPercent: 36, windowDurationMins: minutes } } } },
  });
}
const auth = { loggedIn: true, authMethod: "claude.ai" };
const fixture = (s: ProcessRequest) => ({
  stdout:
    s.command === "codex"
      ? s.args[0] === "login"
        ? "Logged in using ChatGPT"
        : codex(10080)
      : s.args[0] === "auth"
        ? JSON.stringify(auth)
        : claude({ five_hour: { utilization: 59 }, seven_day: { utilization: 92 } }),
  stderr: "",
});

test("only native subscription status calls run, without model prompts, account data or inherited storage credentials", async () => {
  const calls: ProcessRequest[] = [];
  const result = await readCapacity(async (s) => {
    calls.push(s);
    return fixture(s);
  });
  assert.deepEqual(result, { codex: { weekly: 64 }, claude: { session: 41, weekly: 8 } });
  assert.equal(calls.length, 4);
  for (const s of calls) {
    assert.ok(["claude", "codex"].includes(s.command));
    assert.ok(s.timeoutMs! <= 20000 && s.maxOutputBytes! <= 256 * 1024);
    assert.deepEqual(Object.keys(s.env!).sort(), ["HOME", "LANG", "LOGNAME", "PATH", "TMPDIR", "USER"]);
  }
  const c = calls.find((s) => s.command === "claude" && s.input)!;
  assert.equal(c.args[c.args.indexOf("--tools") + 1], "");
  for (const arg of ["--restricted", "--strict-mcp-config", "--no-session-persistence"])
    assert.ok(c.args.includes(arg));
  assert.equal(JSON.parse(c.args[c.args.indexOf("--settings") + 1]).disableAllHooks, true);
  assert.deepEqual(JSON.parse(c.input!), {
    type: "control_request",
    request_id: "estio-plan-limits",
    request: { subtype: "get_usage", skip_behaviors: true },
  });
  assert.equal(c.until!(claude({}).slice(0, -1)), false);
  assert.equal(c.until!(claude({})), true);
  const rpc = calls.find((s) => s.command === "codex" && s.input)!;
  assert.deepEqual(
    rpc
      .input!.trim()
      .split("\n")
      .map((line) => JSON.parse(line).method),
    ["initialize", "initialized", "account/rateLimits/read"],
  );
});
test("CLI percentages, zero availability and the tightest applicable model caps survive projection", () => {
  const now = Date.now();
  const data = claude({
    five_hour: { utilization: 0.5 },
    seven_day: { utilization: 0 },
    one_day: { utilization: 22 },
    seven_day_sonnet: { utilization: 77 },
    seven_day_opus: { utilization: 99, resets_at: new Date(now).toISOString() },
    model_scoped: [
      { display_name: "Sonnet", utilization: 90 },
      { display_name: "Claude Opus 5.5", utilization: 100 },
      { display_name: "Other", utilization: 100 },
    ],
  });
  assert.deepEqual(parseClaudeCapacity("unrelated\n" + data, now), {
    session: 99.5,
    daily: 78,
    weekly: 100,
    sonnet: 10,
    opus: 0,
  });
});
test("stale, unavailable, malformed and unrelated responses give no usable estimate", () => {
  const sample = { seven_day: { utilization: 33 } };
  for (const line of [
    "",
    "not-json",
    claude(sample).replace("estio-plan-limits", "different"),
    claude(sample, { rate_limits_available: false }),
    claude(sample, { subscription_type: null }),
    claude({ five_hour: { utilization: -1 } }),
    claude({ seven_day: { utilization: 101 } }),
    claude({ seven_day: { utilization: 85, resets_at: "unknown" } }),
    claude({ five_hour: { utilization: null } }),
  ])
    assert.deepEqual(parseClaudeCapacity(line), {});
});
test("non-subscription logins suppress the usage requests", async () => {
  const calls: ProcessRequest[] = [];
  assert.deepEqual(
    await readCapacity(async (s) => {
      calls.push(s);
      return {
        stdout:
          s.command === "codex"
            ? "Logged in using an API key"
            : JSON.stringify({ ...auth, authMethod: "console" }),
        stderr: "",
      };
    }),
    { codex: {}, claude: {} },
  );
  assert.deepEqual(calls.map((s) => s.args[0]).sort(), ["auth", "login"]);
});
test("a failed provider is isolated and unknown durations never become daily or weekly limits", async () => {
  assert.deepEqual(
    await readCapacity(async (s) => {
      if (s.command === "codex") throw Error("private diagnostic");
      return fixture(s);
    }),
    { codex: {}, claude: { session: 41, weekly: 8 } },
  );
  for (const [minutes, expected] of [
    [1440, { daily: 64 }],
    [300, { session: 64 }],
    [0, {}],
    [3600, {}],
  ] as const) {
    assert.deepEqual(
      await readCapacity(async (s) => {
        if (s.command === "claude") throw Error("timeout");
        return s.input ? { stdout: codex(minutes), stderr: "" } : fixture(s);
      }),
      { codex: expected, claude: {} },
    );
  }
});

test("one numeric snapshot fits the existing Mac heartbeat and feeds both model tiers", async () => {
  const sample = await sampleAllowance(async () => ({
    codex: { weekly: 42 },
    claude: { weekly: 56, session: 60, opus: 0 },
  }));
  assert.ok(sample);
  const now = sample.at + minute;
  const packet = { at: new Date(now).toISOString(), digest: "a".repeat(64), briefs: true, allowance: sample };
  assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 1024);
  const mac = macReport.parse(packet);
  const displayed = reportedAllowance(mac.allowance, Date.parse(mac.at), now + 10 * minute);
  assert.deepEqual(displayed, sample);
  const usage = routingCapacity(sample, now);
  assert.equal(routes(usage, "hard")[0].model, "gpt-6.3-astra");
  assert.equal(routes(usage, "medium")[0].model, "claude-sonnet-5-5");
  assert.deepEqual(routingCapacity(sample, now + 3 * minute), {});
  assert.deepEqual(routingCapacity(sample, sample.at - 1), {});
  assert.equal(reportedAllowance(mac.allowance, now, now + 31 * minute), null);
  assert.equal(reportedAllowance(mac.allowance, now + 3 * minute, now + 3 * minute), null);
});
test("unexpected fields, invalid counters and provider failures cannot change the backup receipt", async () => {
  const at = Date.now();
  const normal = { at: new Date(at).toISOString(), digest: null, briefs: true };
  for (const value of [
    undefined,
    null,
    {},
    { at, codex: {}, claude: {}, email: "private@example.test" },
    { at, claude: {}, codex: { email: "private@example.test" } },
    { at, codex: {}, claude: { weekly: -1 } },
  ]) {
    const mac = macReport.parse({ ...normal, allowance: value });
    assert.equal(mac.at, normal.at);
    assert.equal(mac.briefs, true);
    assert.equal(mac.digest, null);
    assert.equal(reportedAllowance(mac.allowance, at, at), null);
  }
  assert.equal(
    await sampleAllowance(async () => {
      throw Error("unavailable");
    }),
    null,
  );
  assert.equal(await sampleAllowance(async () => ({ codex: { weekly: 24, private: "diagnostic" } })), null);
});
