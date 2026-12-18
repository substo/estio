import assert from "node:assert/strict";
import test from "node:test";
import { parseClaudeAllowance } from "../studio/companion/claude-allowance";
import { parseCodexAllowance } from "../studio/companion/native-usage";
import { safeDeviceCapabilities } from "../studio/devices-policy";
import { reportedSubscriptionLimit } from "../studio/subscription-readiness";
import { locationChatGptUsage, pairedSubscriptionUsage, subscriptionHeadlines } from "./subscription-usage";

const now = Date.parse("2026-12-18T10:00:00Z");
const at = new Date(now).toISOString();
const reset = "2026-12-18T12:00:00.000Z";
const login = {
  codex: { ready: true, authenticated: true, loginMethod: "chatgpt" },
  claude: { ready: true, authenticated: true, loginMethod: "claudeai" },
};
const codex = parseCodexAllowance(JSON.stringify({
  id: 2, result: { rateLimits: { primary: { windowDurationMins: 300, usedPercent: 100, resetsAt: Date.parse(reset) / 1000 },
    secondary: { windowDurationMins: 10080, usedPercent: 0 } } },
}), now);

test("Codex preserves zero, real window durations, missing reset times and independent expiration", () => {
  const usage = pairedSubscriptionUsage("Own Mac", { codex: login.codex, usage: codex }, true, now);
  assert.deepEqual(usage, [{ provider: "codex", deviceName: "Own Mac", state: "current", windows: [
    { label: "5-hour window", remaining: 0, resetsAt: reset }, { label: "7-day window", remaining: 100, resetsAt: undefined },
  ] }]);
  assert.deepEqual(subscriptionHeadlines(usage), [{ name: "Codex", remaining: 0 }]);
  const shortly = now + 60_000;
  const earlyReset = { codex: { ...codex.codex, windows: [{ ...codex.codex.windows[0], resetsAt: new Date(shortly).toISOString() }, codex.codex.windows[1]] } };
  const partial = pairedSubscriptionUsage("Own Mac", { codex: login.codex, usage: earlyReset }, true, shortly);
  assert.equal(partial[0].windows.length, 1);
  assert.deepEqual(subscriptionHeadlines(partial), [{ name: "Codex", remaining: 100 }]);
});

test("Claude projects the restricted reply through the heartbeat without changing routing", () => {
  const claudeUsage = parseClaudeAllowance(JSON.stringify({
    type: "control_response", response: { subtype: "success", request_id: "estio-plan-limits", response: {
      subscription_type: "private plan name", email: "private email", rate_limits_available: true, rate_limits: {
        five_hour: { utilization: 0, resets_at: reset },
        seven_day: { utilization: 27 },
        seven_day_sonnet: { utilization: 100 },
        model_scoped: [{ display_name: "Unrecognized private label", utilization: 100 }],
      },
    } },
  }), now);
  const capabilities = safeDeviceCapabilities({ ...login, nativeSubscriptionVersion: 1, claudeUsage });
  const result = pairedSubscriptionUsage("Own Mac", capabilities, true, now);
  assert.equal(reportedSubscriptionLimit(capabilities, "claude", now), false);
  assert.equal(result[1].state, "current");
  assert.deepEqual(subscriptionHeadlines([result[1]]), [{ name: "Claude", remaining: 73 }]);
  assert.equal(subscriptionHeadlines([{ ...result[1], windows: result[1].windows.slice(2) }])[0].remaining, undefined);
  assert.deepEqual(result[1].windows.map(window => [window.label, window.remaining]), [
    ["5-hour window", 100], ["7-day window", 73], ["Sonnet limit", 0],
  ]);
  assert.doesNotMatch(JSON.stringify(capabilities), /private|daily|one_day/);
  assert.deepEqual(safeDeviceCapabilities({ claudeUsage: { ...claudeUsage, owner: "private" } }), {});
});

test("offline, disconnected, future, stale and invalid snapshots never expose a percentage", () => {
  const report = { ...login, usage: codex, claudeUsage: { at, windows: [{ kind: "weekly", remaining: 88 }] } };
  assert.deepEqual(pairedSubscriptionUsage("Own Mac", report, false, now).map(({ state }) => state), ["offline", "offline"]);
  assert.deepEqual(pairedSubscriptionUsage("Own Mac", report, true, now - 1).map(({ state }) => state), ["stale", "stale"]);
  assert.deepEqual(pairedSubscriptionUsage("Own Mac", report, true, now + 30 * 60_000).map(({ state }) => state), ["stale", "stale"]);
  assert.deepEqual(pairedSubscriptionUsage("Own Mac", { ...report, codex: { authenticated: true, loginMethod: "api_key" }, claude: { authenticated: false } }, true, now), []);
  const malformed = { claude: login.claude, claudeUsage: { at, windows: [{ kind: "weekly", remaining: 101 }] } };
  assert.deepEqual(pairedSubscriptionUsage("Own Mac", malformed, true, now), [{ provider: "claude", deviceName: "Own Mac", state: "missing", windows: [] }]);
});

test("Location ChatGPT uses its bounded verification snapshot and keeps reported windows only", () => {
  const limits = { primary: null, secondary: { usedPercent: 80, windowDurationMins: 10_080, resetsAt: Date.parse(reset) / 1000 } };
  assert.deepEqual(locationChatGptUsage(limits, at, now), { provider: "chatgpt", state: "current", windows: [
    { label: "7-day window", remaining: 20, resetsAt: reset },
  ] });
  assert.deepEqual(locationChatGptUsage(limits, at, now + 30 * 60_000), { provider: "chatgpt", state: "stale", windows: [] });
  assert.equal(locationChatGptUsage(null, at, now).state, "missing");
  assert.deepEqual(locationChatGptUsage({ ...limits, secondary: { ...limits.secondary, resetsAt: 0 } }, at, now).windows, [
    { label: "7-day window", remaining: 20 },
  ]);
});
