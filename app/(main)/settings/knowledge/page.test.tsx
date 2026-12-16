import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StudioAccess } from "@/lib/studio/access";
import type { TriageRule } from "@/lib/studio/knowledge-triage-policy";
import { StudioTenantProvider } from "../../studio/_components/studio-tenant-context";

Object.assign(globalThis, { React });

const rule = { id: "72627b67-3bb2-4298-ba88-4ef41ca25c40", text: "Prefer dated evidence." };
const activeLocation: StudioAccess = {
  locationId: "fixture-location", locationName: "Fixture workspace", userId: "fixture-admin", app: "estio", role: "ADMIN",
};
let access: StudioAccess | null = activeLocation;
let tenantHost = false;
let impersonating = false;
let rules: TriageRule[] = [];
const read = mock.fn(async (_locationId: string, _subjectId: string | null) => ({ location: { rules, version: 1 }, subject: null }));
const save = mock.fn(async (_locationId: string, _subjectId: string | null, _request: string, rules: TriageRule[]) =>
  ({ ok: true, rules }));

const requireFromTest = createRequire(import.meta.url);
mock.module(requireFromTest.resolve("@clerk/nextjs/server"), { namedExports: { auth: async () => ({ actor: impersonating ? {} : undefined }) } });
mock.module("next/navigation", { namedExports: {
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  useRouter: () => ({ refresh() {} }),
} });
mock.module("../_components/context", { namedExports: { requireSettingsContext: async () => ({ access, tenantHost }) } });
mock.module("@/lib/studio/knowledge-triage", { namedExports: { getTriagePreferences: read } });
mock.module("../../studio/(tenant)/knowledge/triage-actions", { namedExports: {
  savePreferencesAction: save,
  describePreferencesAction: () => assert.fail("This page uses direct entry"),
  autoTriageAction: () => assert.fail("Settings do not start a review"),
  triageStatusAction: () => assert.fail("Settings do not poll"),
} });

const render = (page: React.ReactNode) => renderToStaticMarkup(
  <StudioTenantProvider locationId={activeLocation.locationId}>{page}</StudioTenantProvider>,
);

test("the active Location admin can edit shared preferences and reach the existing AI controls", async () => {
  const { default: Page } = await import("./page");
  const { saveLocationReviewPreferences } = await import("./actions");
  access = activeLocation;
  const html = render(await Page());
  assert.match(html, /<h1[^>]*>Knowledge settings<\/h1>/);
  assert.match(html, /across subjects in this location, <strong[^>]*>Fixture workspace/);
  assert.match(html, /New preference/);
  assert.match(html, /No preferences yet for this scope/);
  assert.doesNotMatch(html, /<select|Save as preferences|Sort takeaways with the agent/);
  assert.match(html, /Manage memory/);
  assert.match(html, /href="\/settings\/ai#knowledge-run-limits"/);
  assert.match(html, /href="\/studio\/knowledge"[^>]*>Choose a subject/);
  assert.deepEqual(read.mock.calls.at(-1)?.arguments, [activeLocation.locationId, null]);
  assert.deepEqual(await saveLocationReviewPreferences(activeLocation.locationId, rule.id, [rule]), { ok: true, rules: [rule] });
  assert.deepEqual(save.mock.calls.at(-1)?.arguments, [activeLocation.locationId, null, rule.id, [rule]]);
});

test("members and impersonating admins see the shared rules with no edit controls", async () => {
  const { default: Page } = await import("./page");
  const { saveLocationReviewPreferences } = await import("./actions");
  rules = [rule];
  access = { ...activeLocation, app: "substo", role: "MEMBER" };
  let html = render(await Page());
  assert.match(html, /across subjects in this brand/);
  assert.match(html, /Prefer dated evidence/);
  assert.match(html, /href="\/settings\/ai#subscription-sharing-title"/);
  assert.doesNotMatch(html, /Manage memory|New preference|Remove preference|knowledge-run-limits/);
  assert.equal((await saveLocationReviewPreferences(activeLocation.locationId, rule.id, [])).ok, false);

  access = activeLocation;
  impersonating = true;
  html = render(await Page());
  assert.doesNotMatch(html, /Manage memory|New preference|Remove preference/);
  assert.equal((await saveLocationReviewPreferences(activeLocation.locationId, rule.id, [])).ok, false);
  impersonating = false;
});

test("an absent Location, satellite host, and stale Location cannot reach the settings write", async () => {
  const { default: Page } = await import("./page");
  const { saveLocationReviewPreferences } = await import("./actions");
  const writes = save.mock.callCount();
  const reads = read.mock.callCount();
  access = null;
  assert.equal(await Page(), null);
  assert.equal((await saveLocationReviewPreferences(activeLocation.locationId, rule.id, [])).ok, false);
  access = activeLocation;
  tenantHost = true;
  await assert.rejects(Page(), /NEXT_NOT_FOUND/);
  assert.equal((await saveLocationReviewPreferences(activeLocation.locationId, rule.id, [])).ok, false);
  tenantHost = false;
  assert.equal((await saveLocationReviewPreferences("previous-location", rule.id, [])).ok, false);
  assert.equal(save.mock.callCount(), writes);
  assert.equal(read.mock.callCount(), reads);
});
