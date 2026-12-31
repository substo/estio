import assert from "node:assert/strict";
import test from "node:test";
import { experienceFor, pageRoute } from "./experience";

test("screens come from page routes and read as the user sees them", () => {
  assert.equal(pageRoute("app/(main)/admin/conversations/page.tsx"), "/admin/conversations");
  assert.equal(pageRoute("app/(main)/admin/conversations/layout.tsx"), null);
  assert.equal(pageRoute("app/page.tsx"), "/");
  assert.deepEqual(experienceFor("app/(main)/settings/connections/whatsapp/page.tsx"), { route: "/settings/connections/whatsapp", section: "CRM", area: "Settings", product: "crm", name: "Settings › Connections › WhatsApp" });
  assert.equal(experienceFor("app/(main)/admin/conversations/[id]/page.tsx")?.name, "Conversations › Detail");
  assert.equal(experienceFor("app/studio/knowledge/page.tsx")?.product, "studio");
  assert.equal(experienceFor("app/[domain]/property/[slug]/page.tsx")?.section, "Public website");
  assert.equal(experienceFor("app/[domain]/[page]/page.tsx")?.area, "Pages");
  assert.equal(experienceFor("app/sign-in/[[...sign-in]]/page.tsx")?.name, "Sign In");
});

test("DearBuild has two screens outside Platform and no duplicate legacy screens", () => {
  assert.equal(experienceFor("app/(main)/admin/platform/page.tsx")?.section, "Platform admin");
  assert.equal(experienceFor("app/(main)/admin/platform/build/route.ts"), null);
  assert.equal(experienceFor("app/(main)/dearbuild/page.tsx")?.section, "DearBuild");
  assert.equal(experienceFor("app/(main)/dearbuild/design/page.tsx")?.name, "Design");
  assert.equal(experienceFor("app/(main)/admin/platform/build/design/route.ts"), null);
});

const settingsCases = [
  ["/settings/connections/whatsapp/linked-phone", "Settings › Connections › WhatsApp › Linked Phone", "CRM", "crm"],
  ["/settings/connections/whatsapp/meta", "Settings › Connections › WhatsApp › Meta", "CRM", "crm"],
  ["/settings/connections/whatsapp/twilio", "Settings › Connections › WhatsApp › Twilio", "CRM", "crm"],
  ["/settings", "Settings", "Account & onboarding", "shared"],
  ["/settings/general", "Settings › General", "Account & onboarding", "shared"],
  ["/settings/connections/openai", "Settings › Connections › OpenAI", "Account & onboarding", "shared"],
  ["/settings/connections", "Settings › Connections", "Account & onboarding", "shared"],
  ["/settings/connections/google", "Settings › Connections › Google", "Account & onboarding", "shared"],
  ["/settings/connections/whatsapp-tools", "Settings › Connections › WhatsApp Tools", "Account & onboarding", "shared"],
];

for (const [route, name, section, product] of settingsCases) {
  test(`maps ${route} to the expected settings screen`, () => {
    assert.deepEqual(experienceFor(`app/(main)${route}/page.tsx`), {
      route, section, area: "Settings", product, name,
    });
  });
}
