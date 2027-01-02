import assert from "node:assert/strict";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import test from "node:test";
import { DevicePage } from "../device-page";
import { loadRoute } from "../route-test-helper";
import { SettingsPath } from "../../_components/settings-breadcrumb";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React, { Fragment, Suspense, createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsx from "react/jsx-runtime";
import { StudioTenantProvider, useStudioTenantHeaders } from "@/app/(main)/studio/_components/studio-tenant-context";
import type { StudioDeviceSummary } from "@/lib/studio/devices";
import { defaultDeviceConfig } from "@/lib/studio/devices-policy";
import { visibleSettingsSections } from "../../_components/sections";
import { CompanionSettings } from "./companion-settings";

type Case = {
  app: "estio" | "substo";
  role: "ADMIN" | "MEMBER";
  devices: StudioDeviceSummary[];
  code?: string;
  trends?: string;
  impersonating?: boolean;
};
const offline: StudioDeviceSummary = {
  id: "fixture-mac", name: "Fixture Mac", platform: "macOS", created_at: "2026-10-01T00:00:00Z",
  revoked_at: null, last_seen_at: "2026-10-01T00:00:00Z", release: null, started_at: null,
  allowed_kinds: [], capabilities: {}, online: false, busy: false, status: "offline", processingEnabled: true, paused: false,
  config: { version: 0, value: defaultDeviceConfig, appliedVersion: 0, status: "none", report: {} },
  commands: [], research: { online: false, ready: false, providers: [], reason: "Mac is offline" },
};
const router: AppRouterInstance = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

function TenantProbe() {
  return createElement("output", {}, useStudioTenantHeaders()["X-Studio-Tenant"]);
}

async function renderSettings({ app, role, devices, code, trends, impersonating }: Case) {
  const locationId = `${app}-fixture-location`;
  const requireSettingsContext = async () => ({
    app, locationId, tenantHost: false, access: { locationId, locationName: "Fixture location", role },
  });
  const shared = { "react/jsx-runtime": jsx, "./_components/context": { requireSettingsContext } };
  const layout = loadRoute<{ children: ReactNode }>(new URL("../../layout.tsx", import.meta.url), {
    ...shared,
    react: { Suspense },
    "@/components/form/button": { FormButtonLink: () => null },
    "@/components/form/content": { EmptyState: () => null, FormPage: ({ children }: { children: ReactNode }) => children },
    "@/app/(main)/studio/_components/studio-tenant-context": { StudioTenantProvider },
    "@/app/(main)/studio/_components/studio-shell-data": { getStudioShellData: async () => ({ app }) },
    "./_components/sections": { visibleSettingsSections },
    "./_components/settings-nav": { SettingsShell: ({ children }: { children: ReactNode }) => createElement(SettingsPath.Provider, { value: DEVICE_ROUTES.computer }, children) },
  });
  const page = loadRoute<{ searchParams: Promise<{ code?: string; trends?: string }> }>(new URL("./page.tsx", import.meta.url), {
    "react/jsx-runtime": jsx,
    "next/navigation": { notFound: () => assert.fail("Unexpected notFound") },
    "../device-page": { DevicePage },
    "./trends-device-settings": { TrendsDeviceSettings: ({ initiallyOpen }: { initiallyOpen: boolean }) =>
      createElement("details", { id: "trends-devices", open: initiallyOpen }) },
    "@/lib/branding/crm-vocabulary": { crmVocabulary },
    "@/lib/studio/trends/devices/companion": { companionAllows: () => false },
    "@/lib/platform/profile": { getPlatformProfile: async () => impersonating ? null : ({ brand: app, origin: app === "estio" ? "https://estio.co" : "https://substo.com" }) },
    "@/lib/studio/devices": {
      getStudioDevices: async (id: string) => {
        assert.equal(id, locationId);
        return { canManage: role === "ADMIN", ownedDeviceIds: devices.map(device => device.id), devices };
      },
    },
    "../../_components/context": { requireSettingsContext },
    "./companion-settings": { CompanionSettings },
  });
  const content = await page({ searchParams: Promise.resolve({ code, trends }) });
  const shell = await layout({ children: createElement(Fragment, null, content, createElement(TenantProbe)) });
  // tsx follows the repository's JSX preserve option for imported client components.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "React");
  Object.defineProperty(globalThis, "React", { value: React, configurable: true });
  try {
    const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, shell));
    assert.ok(html.includes(`<output>${locationId}</output>`), "active Location reached the Studio command context");
    return html;
  } finally {
    if (previous) Object.defineProperty(globalThis, "React", previous);
    else Reflect.deleteProperty(globalThis, "React");
  }
}

test("Devices renders an empty Location and a pairing link through Settings", async () => {
  const empty = await renderSettings({ app: "substo", role: "ADMIN", devices: [] });
  assert.match(empty, /href="\/settings\/devices">Devices<.*aria-current="page">Computer</);
  assert.match(empty, />Computer<\/h1>/);
  assert.match(empty, /No computers connected yet/);
  assert.match(empty, /Pairing code/);
  const pairing = await renderSettings({ app: "substo", role: "ADMIN", devices: [], code: "TEST-1234" });
  assert.match(pairing, /TEST-1234/);
});

test("Devices groups online and offline Macs by connectivity, even if processing is paused", async () => {
  const waiting: StudioDeviceSummary = { ...offline, id: "waiting", last_seen_at: null, processingEnabled: false };
  const online: StudioDeviceSummary = { ...offline, id: "online", name: "Online Mac", online: true, status: "paused", paused: true };
  const html = await renderSettings({ app: "estio", role: "ADMIN", devices: [offline, waiting, online] });
  assert.match(html, /Online \(1\).*Offline \(2\)/);
  assert.match(html, /Paused/);
  assert.match(html, /No recent heartbeat/);
  assert.match(html, /work waits until the Studio companion reconnects/);
  assert.match(html, /Paired, but the companion has never connected/);
  assert.match(html, /Turn processing on/);
  assert.match(html, /Turn processing off/);
  assert.match(html, /id="computer-fixture-mac"/);
  assert.match(html, /id="knowledge-cli-fixture-mac"/);
  assert.equal([...html.matchAll(/>Remove Mac</g)].length, 3);
});

test("Devices names the selected model in failure guidance and at the recovery notice target", async () => {
  const device: StudioDeviceSummary = {
    ...offline, online: true, status: "online", capabilities: {
      knowledgeCliChecks: [
        { provider: "codex", version: "0.177.3", result: "admitted" },
        { provider: "codex", version: "0.177.3", model: "synthetic-recovered", result: "admitted" },
        { provider: "claude", version: "2.1.346", model: "synthetic-failed", result: "failed" },
      ],
    },
  };
  const html = await renderSettings({ app: "substo", role: "ADMIN", devices: [device] });
  assert.match(html, /id="knowledge-cli-fixture-mac"/);
  const renderedText = html.replace(/<[^>]*>/g, "");
  assert.match(renderedText, /Codex 0\.177\.3 · synthetic-recovered passed the Knowledge tool check/);
  assert.match(renderedText, /Claude 2\.1\.346 · synthetic-failed did not pass the Knowledge check\. Select another Research model/);
});

test("Devices keeps video setup separate from the Mac connection", async () => {
  const device: StudioDeviceSummary = {
    ...offline, online: true, status: "online", allowed_kinds: ["studio.video_assemble"],
    capabilities: {
      handlers: ["studio.video_assemble"],
      videoAssembly: { ready: false, missing: ["Claude sign-in", "unrecognized tool"] },
    },
  };
  const html = await renderSettings({ app: "substo", role: "ADMIN", devices: [device] });
  assert.match(html, /Online \(1\)/);
  assert.match(html.replace(/<[^>]*>/g, ""), /Video assembly: Set up Claude sign-in on this Mac/);
  assert.doesNotMatch(html, /unrecognized tool/);
});

test("Devices is read-only for Location members", async () => {
  const html = await renderSettings({ app: "substo", role: "MEMBER", devices: [offline] });
  assert.match(html, /Ask a Business admin to change settings/);
  assert.doesNotMatch(html, /Turn processing off|>Remove Mac<|>Save setup</);
});

test("Devices shows bounded recent Mac work, throughput, memory pressure and a slow hint", async () => {
  const now = Date.now();
  const device: StudioDeviceSummary = { ...offline, online: true, capabilities: { metrics: { version: 1, memory: { swapUsedMb: 2560, freePercent: 7.4 }, recent: [
    { feature: "voice_preview", status: "succeeded", outcome: "succeeded", startedAtMs: now - 42_000, durationMs: 42_000, typicalDurationMs: 40_000, unit: "audio_seconds", units: 4, ratePerSecond: 0.1 },
    { feature: "make_video", status: "running", outcome: "running", startedAtMs: now - 400_000, durationMs: 400_000, typicalDurationMs: 100_000, slow: true, stages: { prepare: 12_000 } },
  ] } } };
  const html = await renderSettings({ app: "substo", role: "ADMIN", devices: [device] });
  assert.match(html, /Recent work on this Mac/);
  assert.match(html, /Voice preview/);
  assert.match(html, /0\.1 audio s\/s/);
  assert.match(html, /10\.0× real-time factor/);
  assert.match(html, /High memory pressure/);
  assert.match(html, /Running longer than usual/);
  assert.match(html, /prepare 12 s/);
});


test("A pairing code takes priority over the Trends deep link", async () => {
  const request: Case = { app: "substo", role: "ADMIN", devices: [], trends: "1" };
  const trends = await renderSettings(request);
  assert.match(trends, /id="trends-devices" open/);
  const html = await renderSettings({ ...request, code: "TEST-1234" });
  assert.match(html, /TEST-1234/);
  assert.doesNotMatch(html, /id="trends-devices" open/);
  assert.match(html, /aria-current="page" href="\/settings\/devices\/computer"/);
});

test("subscription-only Mac shows the independent start command and hides global device controls", async () => {
  const device = { ...offline, capabilities: { subscriptionProfile: true } };
  const html = await renderSettings({ app: "estio", role: "ADMIN", devices: [device] });
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(text, /Subscription connection/);
  assert.ok(text.includes("install --profile " + device.id));
  assert.match(text, /pair --additional --origin https:\/\/estio.co/);
  assert.match(text, /separate T3 Code relay/);
  assert.doesNotMatch(text, /Video transcription \(YouTube|Sign out of Claude|Local models|Video assembly|Business research|Model storage budget/);
});

test("the pairing guide is scoped to the current edition and administrator", async () => {
  const substo = await renderSettings({ app:"substo", role:"ADMIN", devices:[] });
  assert.ok(substo.includes("pair --additional --origin https://substo.com"));
  assert.ok(!substo.includes("pair --additional --origin https://estio.co"));
  const member = await renderSettings({ app:"substo", role:"MEMBER", devices:[] });
  const actor = await renderSettings({ app:"estio", role:"ADMIN", impersonating:true, devices:[] });
  for (const html of [member, actor]) assert.doesNotMatch(html, /pair --additional/);
});

test("Computer setup keeps a retired preference visible but prevents selecting it again", async () => {
  const device: StudioDeviceSummary = {
    ...offline, online: true, status: "online",
    capabilities: { codex: { installed: true, authenticated: true, ready: true, loginMethod: "chatgpt",
      modelsCheckedAt: new Date().toISOString(), models: ["current-choice"] } },
    config: { ...offline.config, version: 1, value: { ...defaultDeviceConfig, textProvider: "codex", textModel: "old-choice" } },
  };
  const html = await renderSettings({ app: "estio", role: "ADMIN", devices: [device] });
  assert.ok(html.includes('value="current-choice"'));
  const retired = html.match(/<option[^>]*value="old-choice"[^>]*>[^<]+/g) ?? [];
  assert.equal(retired.length, 1);
  assert.match(retired[0], /disabled/);
  assert.match(retired[0], /unavailable/i);
  assert.ok(html.includes("Provider default"));
});
