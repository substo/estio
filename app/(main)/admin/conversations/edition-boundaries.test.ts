import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { runInNewContext } from "node:vm";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { composerDraftStorageKey } from "./_components/use-conversation-composer-drafts";

// Execute just the production actions under test. Other dependencies, including providers,
// cannot run unless the test explicitly supplies them.
function actions(file: string, names: string[], ports: Record<string, unknown>) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const declarations = source.statements.filter(node =>
        ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text));
    assert.equal(declarations.length, names.length);
    const code = ts.transpileModule(declarations.map(node => node.getText(source)).join("\n"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const output = {};
    runInNewContext(code, { ...ports, exports: output });
    return output as Record<string, (...args: any[]) => Promise<any>>;
}

const moduleFile = "app/(main)/admin/conversations/actions.ts";
const access = { locationId: "brand", internalUserId: "member", role: "MEMBER", contactAccessScope: "ASSIGNED_ONLY" };
const location = { id: "brand", authRealm: "substo" };
const ports = {
    assertCrmActionAllowed: async () => {},
    getRequestAuthRealm: async () => "substo",
    getAuthenticatedConversationContext: async () => ({ access, location }),
    getAuthenticatedLocationReadOnly: async () => location,
    resolveLocationActorContext: async () => ({ hasAccess: true }),
    buildConversationVisibilityWhere,
    buildContactVisibilityWhere: () => ({ locationId: "brand", assignedUserId: "member" }),
};

test("a stale Substo action cannot send a suggestion, check SMS or request provider sync", async () => {
    const api = actions(moduleFile, ["acceptSuggestedResponse", "getSmsChannelEligibility", "refreshConversationOnDemand"],
        { ...ports, createTraceId: () => "test" });
    assert.match((await api.acceptSuggestedResponse("suggestion", { sendNow: true })).error, /copy/i);
    assert.equal((await api.getSmsChannelEligibility("thread")).eligible, false);
    assert.equal((await api.refreshConversationOnDemand("thread", "full_sync")).success, false);
});

test("after reassignment, a direct suggestion ID and activity request cannot bypass contact visibility", async () => {
    let checked = 0;
    const api = actions(moduleFile, ["acceptSuggestedResponse", "rejectSuggestedResponse", "suggestionVisibility",
        "fetchConversationActivityLog", "buildAuthorizedConversationReferenceWhere"], {
        ...ports, getActiveContactsAccess: async () => access,
        buildConversationReferenceWhere: () => ({ id: "thread" }),
        db: {
            aiSuggestedResponse: { findFirst: async ({ where }: any) => {
                assert.equal(where.conversation.is.contact.is.assignedUserId, "member");
                assert.equal(where.AND[0].OR[1].contact.is.assignedUserId, "member");
                checked++;
                return null;
            } },
            conversation: { findFirst: async ({ where }: any) => {
                assert.equal(where.AND[1].contact.is.assignedUserId, "member");
                checked++;
                return null;
            } },
        },
    });
    assert.equal((await api.acceptSuggestedResponse("suggestion")).success, false);
    assert.equal((await api.rejectSuggestedResponse("suggestion")).success, false);
    assert.equal((await api.fetchConversationActivityLog("thread")).length, 0);
    assert.equal(checked, 3);
});

test("internal notes reach the timeline in both editions, only Estio runs property follow-up", async () => {
    for (const realm of ["substo", "estio"]) {
        const events: any[] = [];
        const effects: string[] = [];
        const api = actions(moduleFile, ["addConversationActivityEntry"], {
            ...ports, getRequestAuthRealm: async () => realm,
            auth: async () => ({ userId: "account" }), buildAuthorizedConversationReferenceWhere: async () => ({}),
            deriveFirstName: () => "Team", formatCrmLogEntry: (_: string, text: string) => text,
            db: {
                user: { findUnique: async () => ({ id: "member" }) },
                conversation: { findFirst: async () => ({ id: "thread", contactId: "contact" }) },
                contactHistory: { create: async ({ data }: any) => {
                    assert.equal(data.contactId, "contact");
                    assert.equal(data.changes.entry, "Follow up");
                    return { id: "saved", createdAt: new Date() };
                } },
            },
            processActivityNotePropertyFeedback: async () => effects.push("feedback"),
            runDetachedTask: () => effects.push("requirements"),
            emitConversationRealtimeEvent: (event: unknown) => events.push(event),
            revalidatePath() {}, invalidateConversationReadCaches() {},
        });
        const result = await api.addConversationActivityEntry("thread", "Follow up", "2026-12-30T12:00:00Z");
        assert.equal(result.activityEntry.id, "history:saved");
        assert.equal(events[0].payload.activityEntry.changes.entry, "Follow up");
        assert.deepEqual(effects, realm === "estio" ? ["feedback", "requirements"] : []);
    }
});

test("Substo deal binding links the complete selection without property jobs or a false pending state", async () => {
    let linked = 0;
    const api = actions("app/(main)/admin/deals/actions.ts", ["createPersistentDeal"], {
        ...ports, getAuthenticatedDealAccess: async () => ({ access, location }),
        resolveDealConversationRefs: async () => [{ conversationId: "thread" }],
        db: { conversation: { count: async () => 1 }, dealContext: { create: async ({ data }: any) => data } },
        syncDealConversationLinks: async () => linked++,
    });
    await assert.rejects(api.createPersistentDeal("Campaign", ["thread", "missing"]), /unavailable/);
    const deal = await api.createPersistentDeal("Campaign", ["thread"]);
    assert.equal(deal.assignedUserId, "member");
    assert.equal(deal.metadata, undefined);
    assert.equal(linked, 1);
});

test("draft storage separates accounts and active locations", () => {
    assert.notEqual(composerDraftStorageKey("one", "a"), composerDraftStorageKey("two", "a"));
    assert.notEqual(composerDraftStorageKey("one", "a"), composerDraftStorageKey("one", "b"));
});
