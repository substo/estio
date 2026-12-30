import { test } from "node:test";
import assert from "node:assert/strict";

test("only admins can transfer one matching contact to a current member with the expected owner", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    const access = { role: "MEMBER", locationId: "here", userId: "account" };
    const input = { id: "chat", contactId: "contact", accountId: "account", locationId: "here", owner: "first", next: "second" };
    let writes = 0;
    let owner = "first";
    const tx = {
        user: { findFirstOrThrow: async ({ where }: any) => {
            assert.deepEqual(where.locations, { some: { id: "here" } });
            assert.deepEqual(where.locationRoles, { some: { locationId: "here" } });
            if (where.id !== "second") throw new Error("Not a member");
        } },
        contact: { updateMany: async ({ where, data }: any) => {
            assert.equal(where.id, "contact");
            assert.equal(where.locationId, "here");
            assert.deepEqual(where.conversations.some, { id: "chat", locationId: "here", deletedAt: null });
            if (where.assignedUserId !== owner) return { count: 0 };
            assert.deepEqual(data, { assignedUserId: "second", leadAssignedToAgent: "second" });
            owner = data.assignedUserId;
            writes++;
            return { count: 1 };
        } },
    };
    stub("@/lib/db", { __esModule: true, default: { $transaction: (fn: (db: typeof tx) => unknown) => fn(tx) } });
    stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
    stub("@/lib/conversations/reply-guidance", {});
    stub("@/lib/conversations/conversation-list-loading", {});
    stub("@/lib/contacts/active-location-access", {
        getActiveContactsAccess: async () => access,
        canAssignContactTo: () => true,
        buildContactManageWhere: () => ({ locationId: access.locationId }),
    });
    const { transferChatOwnership } = require("@/app/(main)/admin/conversations/attention-actions");
    await assert.rejects(transferChatOwnership(input), /Unauthorized/);
    access.role = "ADMIN";
    await assert.rejects(transferChatOwnership({ ...input, accountId: "other" }), /Unauthorized/);
    await assert.rejects(transferChatOwnership({ ...input, locationId: "away" }), /Unauthorized/);
    await assert.rejects(transferChatOwnership({ ...input, next: "outsider" }), /Not a member/);
    await assert.rejects(transferChatOwnership({ ...input, contactId: undefined }), /Unauthorized/);
    assert.equal(writes, 0);
    await transferChatOwnership(input);
    await assert.rejects(transferChatOwnership(input), /Contact changed/);
    assert.equal(writes, 1);
});
