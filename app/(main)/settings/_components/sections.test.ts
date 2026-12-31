import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { classifySubstoRoute } from "@/lib/auth/host-routing-policy";
import { connectionItems, visibleSettingsSections } from "./sections";

const locationRoutesInBothApps = ["general", "connections", "conversations", "automation", "voices", "ai", "computer", "team", "notifications", "knowledge", "website"];
const estioSections = ["contacts", "live-assist", "property-media", "prospecting", "media", "location-data"];
const integrationPages = [
  "google", "microsoft", "sms-relay", "provider-sync", "ghl", "old-crm", "gemini", "openai-api",
  "chatgpt-subscription", "whatsapp", "whatsapp/linked-phone", "whatsapp/meta", "whatsapp/twilio",
];

const pageExists = (path: string) => existsSync(new URL(`../..${path}/page.tsx`, import.meta.url));
const menu = (...args: Parameters<typeof visibleSettingsSections>) => visibleSettingsSections(...args).map(section => section.href);

test("shared Settings and retained integrations agree with their realm-specific menu and route policies", () => {
  const estio = menu("estio", "ADMIN", false);
  const substo = menu("substo", "ADMIN", false);
  for (const section of locationRoutesInBothApps) {
    const route = `/settings/${section}`;
    assert.ok(estio.includes(route) && substo.includes(route), route);
    assert.equal(classifySubstoRoute(route), "settings", route);
    assert.ok(pageExists(route), route);
  }
  for (const section of estioSections) {
    const route = `/settings/${section}`;
    assert.ok(estio.includes(route) && !substo.includes(route), route);
    assert.equal(classifySubstoRoute(route), "blocked", route);
    assert.ok(pageExists(route), route);
  }
  for (const section of integrationPages) {
    const route = `/settings/integrations/${section}`;
    assert.ok(pageExists(route), route);
    assert.equal(classifySubstoRoute(route), "blocked", route);
  }
  for (const section of ["appearance", "navigation"]) {
    const route = `/admin/content/website/${section}`;
    assert.ok(pageExists(route), route);
    assert.equal(classifySubstoRoute(route), "crm", route);
    assert.ok(!estio.includes(route) && !substo.includes(route), route);
  }
});

test("Knowledge settings is available to signed-in Studio members on the two first-party hosts", () => {
  const route = "/settings/knowledge";
  for (const app of ["estio", "substo"] as const) {
    assert.ok(menu(app, "MEMBER", false).includes(route));
    assert.ok(!menu(app, "ADMIN", true).includes(route));
    assert.ok(!menu(app, null, false).includes(route));
  }
  assert.equal(classifySubstoRoute("/settings/knowledge/subject"), "blocked");
  assert.equal(existsSync(new URL("../../studio/(tenant)/knowledge/settings/page.tsx", import.meta.url)), false);
});

test("personal connections are in Settings independently of the selected Location or role", () => {
  const route = "/account/connections";
  assert.ok(pageExists(route));
  assert.equal(classifySubstoRoute(route), "profile");
  for (const realm of ["estio", "substo"] as const) {
    for (const role of ["ADMIN", "MEMBER"] as const) {
      assert.ok(!menu(realm, role, false).includes(route));
      assert.ok(connectionItems(realm, role, false, false).some(item => item.href === route));
    }
    assert.deepEqual(menu(realm, null, false), [route]);
  }
  assert.ok(!menu("estio", "ADMIN", true).includes(route));
  assert.ok(!menu("estio", "ADMIN", false, true).includes(route));
  for (const section of ["team", "contacts", "conversations", "live-assist", "property-media", "media", "location-data"]) {
    assert.ok(!menu("estio", "MEMBER", false).includes(`/settings/${section}`), section);
  }
});

test("Website settings are available to active members and have dedicated Domains and Redirects pages", () => {
  for (const app of ["estio", "substo"] as const) {
    assert.ok(menu(app, "MEMBER", false).includes("/settings/website"));
    assert.ok(!menu(app, null, false).includes("/settings/website"));
  }
  assert.ok(pageExists("/settings/website/domains"));
  assert.ok(pageExists("/settings/website/redirects"));
  assert.ok(!pageExists("/admin/content/website"));
});


test("Connections lists each owner and editor once and does not expose restricted services", () => {
  for (const app of ["estio", "substo"] as const) {
    for (const role of ["MEMBER", "ADMIN"] as const) {
      for (const impersonating of [true, false]) {
        const items = connectionItems(app, role, false, impersonating);
        const routes = items.map(item => item.href);
        assert.equal(new Set(routes).size, routes.length);
        assert.equal(routes.includes("/account/connections"), !impersonating);
        assert.equal(routes.includes("/settings/integrations/google"), app === "estio" && !impersonating);
        assert.equal(routes.includes("/settings/integrations/chatgpt-subscription"), app === "estio" && !impersonating);
        assert.equal(routes.includes("/settings/integrations/whatsapp"), app === "estio" && role === "ADMIN");
        assert.ok(!routes.includes("/settings/integrations/ghl"));
        assert.ok(routes.includes("/settings/ai/connections"));
        assert.equal(menu(app, role, false, impersonating).filter(path => path === "/settings/connections").length, 1);
        assert.ok(!menu(app, role, false).includes("/settings/integrations"));
        for (const item of items) {
          assert.ok(pageExists(item.href));
          if (app === "substo") assert.notEqual(classifySubstoRoute(item.href), "blocked");
          if (["Social accounts", "Google Workspace", "Microsoft Outlook"].includes(item.label)) assert.equal(item.group, "Your account");
        }
      }
    }
  }
  assert.ok(connectionItems("estio", "ADMIN", false, false, true).some(item => item.href.endsWith("/ghl")));
  assert.deepEqual(connectionItems("estio", null, false, false).map(i => i.href), ["/account/connections"]);
  assert.deepEqual(connectionItems("estio", null, false, true), []);
  assert.deepEqual(connectionItems("estio", null, true, false), []);
});
