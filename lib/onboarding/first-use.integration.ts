import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";

// This file runs in its own Node test process. Replace only the Next request
// environment, Clerk session and cache invalidation. Use real business services.
const url = process.env.LOCATIONS_TEST_DATABASE_URL;
if (!url || process.env.DATABASE_URL !== url || process.env.NODE_ENV !== "test" ||
    !/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/estio_user_auth_realm_test\?schema=public$/.test(url)) {
  throw Error("Run scripts/test-user-auth-realm-db.sh --current");
}
const load = createRequire(import.meta.url);
function fixture(name: string, value: object) {
  const path = load.resolve(name);
  load.cache[path] = { id: path, filename: path, loaded: true, exports: value } as NodeModule;
}
fixture("server-only", {});
process.env.SUBSTO_APP_HOSTS = "substo.com";
let host = "";
let subject: string | null = null;
fixture("next/headers", { headers: async () => new Headers({ host }), cookies: async () => ({ get: () => undefined }) });
fixture("next/cache", { revalidatePath() {}, revalidateTag() {} });
fixture("@clerk/nextjs/server", { auth: async () => ({ userId: subject }) });

for (const app of ["estio", "substo"] as const) {
  test(app + " owner saves without AI, returns to the saved result and counts once", async t => {
    const { default: db } = await import("@/lib/db");
    const { allowed } = await import("@/lib/access/store");
    const { resolveActiveLocation } = await import("@/lib/auth/active-location");
    const { onboardingActor } = await import("./actor");
    const { getOnboardingView } = await import("./service");
    const { onboardingLandingFor } = await import("./auto-open");
    const { saveBasics } = await import("./owner");
    const { openedBusiness } = await import("@/lib/access/opened");
    const { summary } = await import("@/lib/access/reporting");
    const id = "user_" + randomUUID();
    host = app === "estio" ? "estio.co" : "substo.com";
    subject = id;
    const person = { id, firstName: "Example", lastName: null, primaryEmailAddressId: "primary",
      emailAddresses: [{ id: "primary", emailAddress: "first-use@example.org", verification: { status: "verified" } }] };
    await db.$executeRaw`update access_policy set mode='open' where realm=${app}`;
    assert.equal(await allowed(app, id, async () => person), true);
    const active = await resolveActiveLocation();
    assert.equal(active.status, "authorized");
    assert.ok(active.location && active.user);
    const locationId = active.location.id;
    const actor = await onboardingActor(locationId);
    assert.ok(actor);
    const product = app === "estio" ? "crm" : "studio";
    const firstAction = app === "estio" ? "contact" : "idea";
    assert.ok((await onboardingLandingFor(locationId, product))?.redirect);
    await openedBusiness(locationId);
    const view = await getOnboardingView(actor, true);
    assert.equal(view.firstAction, firstAction);
    assert.equal(view.version, 0);
    const input = { name: "Example " + app, timeZone: "Europe/London", mode: "manual", version: view.version,
      previousName: active.location.name, previousTimeZone: active.location.timeZone, firstAction } as const;
    await saveBasics(actor, input);
    await assert.rejects(saveBasics(actor, input), /Reload/);
    await db.$disconnect();
    const landing = await onboardingLandingFor(locationId, product);
    assert.equal(landing?.redirect, null);
    assert.equal(landing?.href, app === "estio" ? "/admin/contacts?first=1" : "/studio/content/create?first=idea");
    const location = await db.location.findUniqueOrThrow({ where: { id: locationId } });
    assert.equal(location.name, input.name);
    assert.equal(location.timeZone, input.timeZone);

    let reopen: () => Promise<void>;
    if (app === "estio") {
      const { createContact } = await import("@/app/(main)/admin/contacts/actions");
      const form = new FormData();
      for (const [k,v] of Object.entries({ locationId, name: "Example buyer", leadNextAction: "Call about the viewing",
        leadFollowUpDate: "2027-01-08", leadAssignedToAgent: active.user.id, matchingEmailMatchedProperties: "No - Manual" })) form.set(k, v);
      const log = t.mock.method(console, "log", () => {});
      const result = await createContact({}, form);
      assert.doesNotMatch(JSON.stringify(log.mock.calls.map(call => call.arguments)), /Example buyer|Call about the viewing/);
      log.mock.restore();
      assert.ok(result.success && result.contact, JSON.stringify(result));
      const contactId = result.contact.id;
      reopen = async () => {
        const { getActiveContactsAccess, buildContactVisibilityWhere } = await import("@/lib/contacts/active-location-access");
        const access = await getActiveContactsAccess(locationId);
        assert.ok(access);
        const row = await db.contact.findFirstOrThrow({ where: { ...buildContactVisibilityWhere(access, "my"), id: contactId } });
        assert.equal(row.leadNextAction, "Call about the viewing");
        assert.equal(row.leadFollowUpDate?.toISOString().slice(0, 10), "2027-01-08");
        assert.equal(row.matchingEmailMatchedProperties, "No - Manual");
      };
    } else {
      const { saveContentAction } = await import("@/app/(main)/studio/(tenant)/content/actions");
      const { getStudioContentRecord } = await import("@/lib/studio/content");
      const recordId = randomUUID();
      const form = new FormData();
      form.set("stage", "idea");
      form.set("title", "Bicycle workshop");
      form.set("summary", "How to fix a loose chain");
      await assert.rejects(saveContentAction(locationId, recordId, 0, {}, form),
        (error: { digest?: string }) => Boolean(error.digest?.includes("/studio/content/" + recordId)));
      reopen = async () => {
        const item = await getStudioContentRecord(locationId, recordId);
        assert.equal(item?.record.payload.summary, "How to fix a loose chain");
        assert.equal(item?.record.title, "Bicycle workshop");
        assert.equal(item?.record.version, 1);
      };
    }
    subject = null;
    await db.$disconnect();
    assert.equal((await resolveActiveLocation()).status, "unauthenticated");
    subject = id;
    assert.equal(await allowed(app, id, undefined, false), true);
    await openedBusiness(locationId);
    await reopen();
    const totals = (await summary(app)).find(row => row.intent === "owner");
    assert.equal(totals?.saved, 1);
    // Saving a private page should return to Pages, including on the Studio-first host.
    const { upsertPage } = await import("@/app/(main)/admin/content/actions");
    const { classifySubstoRoute, substoPlatformSiteRewrite } = await import("@/lib/auth/host-routing-policy");
    const page = new FormData();
    page.set("locationId", locationId);
    page.set("title", "Private draft");
    page.set("slug", "private-draft");
    page.set("blocks", "[]");
    const saveDraft = async () => {
      await assert.rejects(upsertPage({}, page), (error: { digest?: string }) =>
        error.digest?.split(";")[2] === "/admin/content/pages");
      assert.equal(classifySubstoRoute("/admin/content/pages"), "crm");
      assert.equal(substoPlatformSiteRewrite("GET", "/admin/content/pages"), null);
      return db.contentPage.findUniqueOrThrow({ where: { locationId_slug: { locationId, slug: "private-draft" } } });
    };
    const original = await saveDraft();
    assert.equal(original.published, false);
    page.set("id", original.id);
    page.set("title", "Revised private draft");
    const revised = await saveDraft();
    assert.equal(revised.id, original.id);
    assert.equal(revised.title, "Revised private draft");
    assert.equal(revised.published, false);
    // Neither queuing a fresh invitation nor cancelling it needs a provider lookup.
    const invite = new FormData();
    invite.set("locationId", locationId);
    invite.set("role", "MEMBER");
    const teammate = "user_" + randomUUID();
    const email = "invite-first-use@example.org";
    invite.set("email", email);
    if (app === "substo") {
      const { inviteLocationMemberAction, revokeLocationInvitationAction } =
        await import("@/app/(main)/settings/_components/substo-location-actions");
      const queued = await inviteLocationMemberAction({}, invite);
      assert.equal(queued.message, "Team invitation queued.");
      const invitation = await db.locationInvitation.findFirstOrThrow({ where: { locationId, email } });
      invite.set("invitationId", invitation.id);
      await revokeLocationInvitationAction(invite);
      assert.equal((await db.locationInvitation.findUniqueOrThrow({ where: { id: invitation.id } })).status, "REVOKED");
      invite.delete("invitationId");
      assert.equal((await inviteLocationMemberAction({}, invite)).message, "Team invitation queued.");
    } else {
      const { inviteUserToLocation } = await import("@/app/(main)/settings/team/actions");
      assert.equal((await inviteUserToLocation(invite)).success, true);
    }
    subject = teammate;
    assert.equal(await allowed(app, teammate, async () => ({ ...person, id: teammate,
      emailAddresses: [{ ...person.emailAddresses[0], emailAddress: email }] })), true);
    const joined = await resolveActiveLocation();
    assert.equal(joined.location?.id, locationId);
    assert.equal(joined.role, "MEMBER");
    assert.equal(joined.locationCount, 1);
    assert.equal(await onboardingLandingFor(locationId, product), null);
    assert.equal((await summary(app)).find(row => row.intent === "owner")?.saved, 1);
    await db.$disconnect();
  });
}
