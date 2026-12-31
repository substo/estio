import test from "node:test";
import assert from "node:assert/strict";
import { getConversationAssignmentUserId } from "./contact-assignment-access";
import type { ActiveContactsAccess } from "../contacts/active-location-access";

test("forged workspace scope cannot load or change another member's conversations, tasks or deal timeline", async t => {
    function stub(path: string, exports: object) {
        const key = require.resolve(path);
        const previous = require.cache[key];
        require.cache[key] = { exports, loaded: true } as NodeModule;
        t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
    }
    const access: ActiveContactsAccess = {
        userId: "account", locationId: "here", internalUserId: "me", role: "MEMBER", contactAccessScope: "LOCATION_WIDE",
    };
    const contact = { is: { locationId: "here", assignedUserId: "me" } };
    const checked: string[] = [];
    function checkTask({ where }: any) {
        assert.deepEqual(where.contact, contact);
        assert.deepEqual(where.OR[1].conversation.is.contact, contact);
        assert.equal(where.locationId, "here");
        checked.push(where.id || "list");
        return [];
    }
    const db = {
        user: { findUnique: async () => ({ id: "me" }) },
        location: { findUnique: async () => ({ id: "here", authRealm: "substo" }), findUniqueOrThrow: async () => ({ id: "here", authRealm: "substo" }) },
        contactTask: {
            groupBy: checkTask, findMany: checkTask,
            findFirst: (args: unknown) => { checkTask(args); return null; },
            update: () => assert.fail("Cannot change a hidden task"),
        },
        conversation: {
            findMany: ({ where }: any) => {
                assert.deepEqual((where.AND || where).contact, contact);
                checked.push(where.AND ? "timeline" : where.OR ? "deal references" : "list conversations");
                return [];
            },
            findFirst: ({ where }: any) => {
                if (where.id === "hidden") {
                    assert.deepEqual(where.contact, contact);
                    checked.push("metadata");
                    return null;
                }
                assert.deepEqual(where.AND[1].contact, contact);
                checked.push("deep link");
                return null;
            },
        },
        dealContext: {
            findMany: ({ where }: any) => {
                assert.equal(where.assignedUserId, "me");
                if (where.stage !== "ACTIVE") return [{ id: "deal", conversationIds: ["hidden"] }];
                checked.push("deal title");
                return [];
            },
            findFirst: ({ where }: any) => {
                assert.equal(where.assignedUserId, "me");
                return { id: "deal" };
            },
            findUnique: () => ({ conversationIds: ["hidden"] }),
        },
        $queryRaw: (query: { values: unknown[] }) => {
            assert.ok(query.values.includes("me"));
            checked.push("attention");
            return [];
        },
    };
    stub("@/lib/db", { __esModule: true, default: db });
    stub("@/lib/contacts/active-location-access", { getActiveContactsAccess: async () => access });
    stub("@/lib/auth/crm-action-guard", { assertCrmActionAllowed: async () => {} });
    stub("@/lib/auth/location-context", { getLocationContext: async () => ({ id: "here" }) });
    stub("@clerk/nextjs/server", { auth: async () => ({ userId: "account" }) });
    stub("@/lib/tasks/sync-engine", {});
    stub("@/lib/tasks/reminders", {});
    stub("@/lib/conversations/reply-guidance", {});
    stub("@/lib/ai/location-reply-language", { getLocationDefaultReplyLanguage: async () => "en" });
    stub("@/lib/conversations/scheduled-messages", {});
    const tasks = require("@/app/(main)/admin/tasks/actions");
    const { fetchConversationAttention } = require("@/app/(main)/admin/conversations/attention-actions");
    const { queryConversationListSnapshot, hydrateRankedConversationRows } = require("./conversation-list-loading");
    stub("@/lib/queue/deal-enrichment", {});
    stub("@/lib/ai/agent", {});
    const { fetchDealTimeline, getDealContexts } = require("@/app/(main)/admin/deals/actions");
    const { queryConversationWorkspaceCoreMetadata, queryConversationWorkspaceMetadata } = require("./workspace-metadata-loading");
    const scope = "location";
    const assignedUserId = getConversationAssignmentUserId(access, scope);
    const locationId = access.locationId;
    const snapshot = await queryConversationListSnapshot({ locationId, assignedUserId, status: "active", selectedConversationId: "hidden", pageSize: 10 });
    assert.deepEqual(snapshot.rows, []);
    assert.deepEqual(await hydrateRankedConversationRows({ location: { id: locationId, authRealm: "substo" }, assignedUserId, rankedConversationIds: ["hidden"] }), []);
    await fetchConversationAttention({ locationId, accountId: "account", scope, view: "reply", offset: 0 });
    const hidden = { locationId, assignedUserId, conversationId: "hidden" };
    assert.equal(await queryConversationWorkspaceCoreMetadata(hidden), null);
    assert.equal(await queryConversationWorkspaceMetadata(hidden), null);
    assert.deepEqual((await getDealContexts(scope))[0].conversationIds, []);
    const timeline = await fetchDealTimeline("deal");
    assert.deepEqual(timeline.events, []);
    assert.deepEqual((await tasks.listLocationTasks("open", { scope })).tasks, []);
    assert.equal((await tasks.getTaskDetail("detail")).success, false);
    assert.equal((await tasks.updateConversationTask({ taskId: "edit", title: "Hidden" })).success, false);
    assert.equal((await tasks.setConversationTaskCompletion("complete", true)).success, false);
    assert.equal((await tasks.deleteConversationTask("delete")).success, false);
    assert.deepEqual(checked, ["list conversations", "deep link", "deal title", "list conversations", "deal title", "attention", "metadata", "metadata", "deal references", "timeline", "list", "list", "detail", "edit", "complete", "delete"]);
});
