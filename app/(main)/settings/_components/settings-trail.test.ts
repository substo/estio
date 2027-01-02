import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { settingsTrail } from "./settings-trail";

test("each nested Settings page links its actual parent pages in URL order", () => {
  const pages = readdirSync(new URL("../", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith("/page.tsx"))
    .map(file => "/settings/" + file.slice(0, -"/page.tsx".length));
  assert.ok(pages.includes("/settings/devices/mobile"));
  for (const path of pages) {
    const parents = pages.filter(page => path.startsWith(page + "/")).sort();
    const records = parents.filter(page => page.includes("[")).map(href => ({ href, label: "Record" }));
    const trail = settingsTrail(path, "Current", [...records, { label: "Current" }]);
    assert.deepEqual(trail.slice(0, -1).map(item => item.href), ["/settings", ...parents], path);
    assert.equal(trail.at(-1)?.href, undefined);
  }
});

test("Settings keeps the destination, account scope, contextual names and editor return path", () => {
  const root = { href: "/settings", label: "Settings" };
  const connections = { href: "/settings/connections", label: "Connections" };
  assert.deepEqual(settingsTrail("/settings/devices/mobile?from=studio#sto-secure-delivery", "Mobile"), [
    root, { href: "/settings/devices", label: "Devices" }, { label: "Mobile" },
  ]);
  assert.deepEqual(settingsTrail("/settings/ai/voice", "AI"), [
    root, { href: "/settings/ai", label: "AI" }, { label: "Voice generation" },
  ]);
  assert.deepEqual(settingsTrail("/settings/ai/voice-enhancement", "AI"), [
    root, { href: "/settings/ai", label: "AI" }, { label: "Voice enhancement" },
  ]);
  assert.deepEqual(settingsTrail("/settings/connections/whatsapp/linked-phone", "Link", [{ label: "Linked phone" }]), [
    root, connections, { href: "/settings/connections/whatsapp", label: "WhatsApp" }, { label: "Linked phone" },
  ]);
  assert.deepEqual(settingsTrail("/settings/connections/social", "Social accounts"), [root, { label: "Social accounts" }]);
  assert.deepEqual(settingsTrail("/settings/connections/social", "Social accounts", [connections, { label: "Social accounts" }]),
    [root, connections, { label: "Social accounts" }]);
  const profile = { href: "/settings/general/profile", label: "Business profile" };
  const draft = { label: "Private brand draft" };
  assert.deepEqual(settingsTrail(profile.href + "?draft=brand", "Draft", [root, profile, draft]),
    [root, { href: "/settings/general", label: "General" }, profile, draft]);
});
