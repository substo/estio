import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AiClientConnection } from "@/lib/ai/connections-model";
import type { LocationAiRoutingView } from "@/lib/ai/routing-service";
import { LocationAiSettingsView as LocationAiSettings, type LocationAiSettingsProps } from "./location-ai-settings-view";
import { AiUsageContext, type AiUsageContextValue } from "@/components/ai-usage/context";
import {
  addStep, defaultChain, kindsForFamily, missingKinds, moveStep, removeStep, routingPayload, sameRouting, setTaskModel, summarizeKinds,
} from "./settings-model";

(globalThis as { React?: typeof React }).React = React;

const conn = (c: Partial<AiClientConnection> & Pick<AiClientConnection, "id" | "kind" | "status">): AiClientConnection => ({
  scope: c.kind.startsWith("device_") ? "device" : "location", label: c.id, paid: c.kind === "openai_key" || c.kind === "gemini_key",
  models: [], modelsSource: "catalog", defaultModel: null, ...c,
}) as AiClientConnection;

const populated: AiClientConnection[] = [
  conn({ id: "gemini_key", kind: "gemini_key", status: "not_connected", reason: "Not saved", label: "Google Gemini API key" }),
  conn({ id: "openai_key", kind: "openai_key", status: "ready", label: "OpenAI API key", models: [{ id: "gpt-5.5", label: "GPT-5.5" }] }),
  conn({ id: "chatgpt_subscription", kind: "chatgpt_subscription", status: "ready", label: "ChatGPT subscription", models: [{ id: "gpt-5.5", label: "GPT-5.5" }] }),
  conn({ id: "device_codex:d1", kind: "device_codex", status: "limit_reached", reason: "Codex limit reached", resetsAt: "2026-11-20T18:00:00Z",
    label: "Codex (ChatGPT) on Studio Mac", deviceId: "d1", mine: true, models: [{ id: "gpt-5.5", label: "gpt-5.5" }], modelsSource: "reported" }),
  conn({ id: "device_claude:d2", kind: "device_claude", status: "ready", label: "Claude on Teammate Mac", mine: false, models: [{ id: "opus", label: "Opus" }] }),
];
const view = (over: Partial<LocationAiRoutingView> = {}): LocationAiRoutingView => ({
  connections: populated, chain: defaultChain(), taskDefaults: {}, saved: false, version: 3,
  budget: { capMicros: 25_000_000, spentMicros: 5_000_000, heldMicros: 10_000, month: "2026-11-01" }, canManage: true, ...over,
});
const usageContext: AiUsageContextValue = {
  status: "ready", scopeMatches: true, refresh: () => {},
  data: { spend: null, spendUnavailable: true, subscriptions: [
    { provider: "chatgpt", state: "current", windows: [{ label: "7-day window", remaining: 60, resetsAt: "2026-11-20T17:00:00Z" }] },
    { provider: "codex", state: "current", deviceName: "Studio Mac", windows: [{ label: "5-hour window", remaining: 0 }] },
    { provider: "claude", state: "stale", deviceName: "Studio Mac", windows: [] },
  ] },
};
const render = (props: Partial<LocationAiSettingsProps> = {}, context = usageContext) => renderToStaticMarkup(
  createElement(AiUsageContext.Provider, { value: context }, createElement(LocationAiSettings, {
    locationId: "loc_1", routing: view(),
    links: { computer: "/settings/devices/computer", openai: "/settings/connections/openai", gemini: "/settings/connections/gemini" },
    budgetForm: createElement("p", null, "Save cap"), ...props,
  })),
);

test("order editing: move, bounds, add, remove", () => {
  const chain = defaultChain();
  assert.deepEqual(moveStep(chain, 1, -1).map(s => s.kind), ["device_claude", "device_codex", "chatgpt_subscription"]);
  assert.equal(moveStep(chain, 0, -1), chain);
  assert.equal(moveStep(chain, 2, 1), chain);
  assert.deepEqual(addStep(chain, "openai_key").map(s => s.kind).at(-1), "openai_key");
  assert.equal(addStep(chain, "device_codex").length, 3);
  const withPaid = addStep(chain, "openai_key");
  assert.equal(moveStep(withPaid, 3, -1), withPaid);
  assert.deepEqual(addStep([{ kind: "openai_key", model: null }], "device_codex").map(step => step.kind), ["device_codex", "openai_key"]);
  assert.deepEqual(missingKinds(removeStep(chain, 0)), ["device_codex", "openai_key", "gemini_key", "device_ollama"]);
});

test("default order has no paid step", () => {
  assert.ok(defaultChain().every(s => s.kind !== "openai_key" && s.kind !== "gemini_key"));
});

test("a teammate's Mac never counts toward the viewer's status", () => {
  const kinds = summarizeKinds(populated);
  assert.equal(kinds.device_claude.status, "not_connected");
  assert.equal(kinds.device_codex.status, "limit_reached");
  assert.equal(kinds.device_codex.resetsAt, "2026-11-20T18:00:00Z");
});

test("task models and payload", () => {
  const next = setTaskModel({}, "extraction", "device_codex", "gpt-5.5");
  assert.deepEqual(next, { extraction: { device_codex: "gpt-5.5" } });
  assert.deepEqual(setTaskModel(next, "extraction", "device_codex", null), {});
  assert.deepEqual(routingPayload(defaultChain(), next, 3).version, 3);
  assert.ok(sameRouting({ chain: defaultChain(), taskDefaults: {} }, { chain: defaultChain(), taskDefaults: {} }));
  assert.deepEqual(kindsForFamily("summaries"), ["device_codex", "device_claude", "chatgpt_subscription", "openai_key", "gemini_key"]);
});

test("populated admin view shows model settings, statuses, paid marks and the teammate rule", () => {
  const html = render();
  for (const title of ["Models per task", "Fallback order", "Usage &amp; limits"]) assert.match(html, new RegExp(`>${title}</h2>`));
  assert.match(html, /Limit reached · resets/);
  assert.doesNotMatch(html, />paid</);
  assert.match(html, /Team use is available for saved Knowledge pastes/);
  assert.match(html, /This is the default order: no paid steps/);
  assert.match(html, /aria-label="Move Codex down"/);
  assert.match(html, /aria-label="Move Codex up"[^>]*disabled/);
  assert.match(html, /Alt \+ Up or Down arrow/);
  assert.match(html, /href="\/settings\/devices\/computer"/);
  assert.match(html, /href="\/settings\/devices\/computer#computer-d1"/);
  assert.match(html, /\$5\.00<\/span> spent/);
  assert.match(html, /7-day window/);
  assert.match(html, /40% used · 60% left/);
  assert.match(html, /17:00 UTC/);
  assert.match(html, /100% used · 0% left/);
  assert.match(html, /The last reading expired/);
  assert.match(html, /Save order and models/);
  assert.doesNotMatch(html, />Connections<\/h2>|key ending|Replace or remove key|type="password"/);
  assert.doesNotMatch(html, /Teammate Mac/);
});

test("read-only view for non-admins has no editing controls", () => {
  const subscriptions = usageContext.data!.subscriptions!.filter(subscription => subscription.provider === "codex");
  const html = render({ routing: view({ canManage: false, budget: null }) }, {
    ...usageContext, data: { spend: null, spendUnavailable: false, subscriptions },
  });
  assert.match(html, /Only a Location admin/);
  assert.match(html, /100% used · 0% left/);
  assert.doesNotMatch(html, /Save order and models|Move Codex|Save cap|Add key|Restore default|\$5\.00|40% used/);
});

test("empty Location: nothing connected, no cap, empty order", () => {
  const html = render({
    routing: view({ connections: [], chain: [], saved: true, budget: { capMicros: 0, spentMicros: 0, heldMicros: 0, month: "2026-11-01" } }) }, { ...usageContext, data: { ...usageContext.data!, subscriptions: [] } });
  assert.match(html, /href="\/settings\/devices\/computer"/);
  assert.match(html, /href="\/settings\/connections"/);
  assert.match(html, /The order is empty/);
  assert.match(html, /No cap set\. Paid steps are skipped/);
  assert.match(html, /No subscription is connected yet/);
  assert.match(html, /Nothing in the fallback order can run this/);
});


test("Location members can grant and revoke their own team permission", () => {
  const grant = render({ routing: view({ canManage: false, subscriptionOptIn: { enabled: false, canChange: true } }) });
  assert.match(grant, /aria-pressed="false"[^>]*>Allow team use/);
  const revoke = render({ routing: view({ canManage: false, subscriptionOptIn: { enabled: true, canChange: true } }) });
  assert.match(revoke, /aria-pressed="true"[^>]*>Turn off team use/);
  const impersonated = render({ routing: view({ canManage: false, subscriptionOptIn: { enabled: true, canChange: false } }) });
  assert.match(impersonated, /<button[^>]*aria-pressed="true"[^>]*disabled[^>]*>Turn off team use/);
});

test("scheduled comparisons disclose the Location, account and quota separately from paste sharing", () => {
  const maintenanceSubscription = { enabled: false, canChange: true, canEnable: true, locationName: "Orchard Lab" };
  const html = render({ routing: view({ subscriptionOptIn: { enabled: true, canChange: true }, maintenanceSubscription }) });
  assert.match(html, /aria-pressed="true"[^>]*>Turn off team use/);
  assert.match(html, /subjects you created in <strong>Orchard Lab<\/strong>/);
  assert.match(html, /your own paired Mac and count toward your Codex or Claude subscription quota/);
  assert.match(html, /aria-pressed="false"[^>]*aria-describedby="[^"]+"[^>]*>Allow comparisons/);

  const member = render({ routing: view({ maintenanceSubscription: { ...maintenanceSubscription, canEnable: false } }) });
  assert.match(member, /Only a Knowledge decision-maker can allow comparisons/);
  assert.match(member, /aria-label="Allow scheduled outline comparisons"[^>]*disabled[^>]*>Allow comparisons/);
  const formerDecider = render({ routing: view({ maintenanceSubscription: { ...maintenanceSubscription, enabled: true, canEnable: false } }) });
  assert.match(formerDecider, /aria-describedby="[^"]+">Turn off comparisons/);
  const impersonated = render({ routing: view({ maintenanceSubscription: { ...maintenanceSubscription, enabled: true, canChange: false } }) });
  assert.match(impersonated, /aria-label="Allow scheduled outline comparisons"[^>]*disabled[^>]*>Turn off comparisons/);
});

test("paid fallback status and daily spending appear independently of subscription quota", () => {
  const routing = view();
  const html = render({ routing: { ...routing, budget: { ...routing.budget!, todaySpentMicros: 0,
    limits: { dailyMicros: 2_500_000, openaiMonthlyMicros: 8_000_000, geminiMonthlyMicros: 0, paidFallbackEnabled: false },
  } } });
  assert.match(html, /Paid fallback off/);
  assert.match(html, /spent today.*2\.50/);
  assert.match(html, /Subscriptions/);
});

test("Ollama can be selected and reordered for Research while paid steps stay last", () => {
  const chain = addStep(addStep(defaultChain(), "openai_key"), "device_ollama");
  const order = moveStep(chain, 3, -1);
  assert.deepEqual(order.map(step => step.kind), ["device_codex", "device_claude", "device_ollama", "chatgpt_subscription", "openai_key"]);
  const ollama = conn({ id: "device_ollama:d1", kind: "device_ollama", status: "ready", mine: true, label: "Ollama on Studio Mac",
    models: [{ id: "orchard:4b", label: "orchard:4b · 32,768 context" }] });
  const taskDefaults = setTaskModel({}, "research", "device_ollama", "orchard:4b");
  const html = render({ routing: view({ connections: [...populated, ollama], chain: order, taskDefaults }) });
  assert.match(html, /Ollama on Studio Mac/);
  assert.match(html, />paid</);
  assert.match(html, /href="\/settings\/connections\/openai"/);
  assert.match(html, /id="ai-task-research"/);
  assert.match(html, /Ollama model/);
  assert.match(html, /aria-label="Move Ollama up"/);
  assert.doesNotMatch(html, /ai-task-summaries[^]*Ollama model[^]*ai-task-research/);
});
