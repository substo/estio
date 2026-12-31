import assert from "node:assert/strict";
import test from "node:test";

const target = { locationId: "team", conversationId: "thread", accountId: "account", contactId: "person", latestMessageId: "in" };
function port(path: string, value: unknown) {
    require.cache[require.resolve(path)] = { exports: value, loaded: true } as NodeModule;
}

test("only the assigned Estio agent sees fresh evidence for a current linked listing", async () => {
    let calls = 0, assigned = true, role = "viewing_management", realm = "estio", revision = "v1";
    let stale = false, foreign = false, linked = true, checks = 0;
    const link = { body: "Can I view it tomorrow at 3 pm?", createdAt: new Date("2099-01-08T10:00Z"),
        conversation: { location: { timeZone: "Europe/Nicosia" } } };
    port("@/lib/auth/crm-action-guard", { assertCrmActionAllowed(module: string, name: string) {
        assert.equal(module, "conversations/viewing-calendar-actions.ts");
        assert.equal(name, "reviewViewingCalendar");
    } });
    port("@/lib/auth/request-realm", { getRequestAuthRealm: () => realm });
    port("@/lib/contacts/active-location-access", { getActiveContactsAccess: () => ({
        internalUserId: "agent", userId: "account", locationId: "team",
    }) });
    port("./starter-actions", { getConversationStarter(input: typeof target, mode: string) {
        assert.equal(mode, "calendar");
        return { skillId: role, revision };
    } });
    port("@/lib/db", {
        message: { findFirst({ where }: any) {
            assert.equal(where.id, "in");
            assert.equal(where.conversation.contact.assignedUserId, "agent");
            return assigned ? link : null;
        } },
        property: { findMany({ where }: any) {
            assert.deepEqual(where, { locationId: "team", status: "ACTIVE", contactRoles: { some: { contactId: "person" } } });
            return linked ? [{ id: "villa", title: "Villa 42", reference: "V42", updatedAt: new Date(1) }] : [];
        } },
    });
    port("@/lib/ai/tools/calendar", { checkAvailability(owner: string, start: Date, end: Date, duration: number, options: any) {
        calls++;
        if (stale) revision = "v2";
        assert.equal(start.toISOString(), "2099-01-09T13:00:00.000Z");
        assert.equal(duration, 60);
        assert.equal(options.bufferMinutes, 30);
        assert.equal(owner, "agent");
        checks++;
        return { status: "free", evidence: { userId: owner, locationId: "team", timeZone: "Europe/Nicosia",
            propertyId: foreign ? "other" : "villa", start: start.toISOString(), end: end.toISOString(),
            checkedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30000).toISOString(),
            privateEvent: "PRIVATE" } };
    } });
    const { reviewViewingCalendar: review } = require("./viewing-calendar-actions") as typeof import("./viewing-calendar-actions");
    const prepared = await review(target);
    assert.ok(prepared);
    assert.equal(prepared.suggested, "2099-01-09T15:00");
    const selection = { local: prepared.suggested, revision: prepared.revision, propertyId: "villa" };
    assert.equal(await review(target, { ...selection, propertyId: "other" }), null);
    assert.equal(await review(target, { ...selection, local: "2027-03-28T03:30" }), null);
    linked = false;
    assert.equal(await review(target, selection), null);
    linked = true;
    assigned = false;
    assert.equal(await review(target, selection), null);
    assigned = true;
    realm = "substo";
    assert.equal(await review(target), null);
    realm = "estio";
    role = "product_help";
    assert.equal(await review(target), null);
    role = "viewing_management";
    assert.equal(calls, 0);
    const good = await review(target, selection);
    assert.equal(good?.result?.status, "free");
    assert.doesNotMatch(JSON.stringify(good), /PRIVATE|agent|account/);
    foreign = true;
    assert.equal((await review(target, selection))?.result, null);
    foreign = false;
    stale = true;
    assert.equal(await review(target, selection), null);
    assert.equal(calls, 3);
    assert.equal(checks, calls);
});
