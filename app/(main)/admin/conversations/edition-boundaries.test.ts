import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CRM_THINKING_BUDGET } from "@/lib/ai/model-policy";
import { crmVocabulary } from "@/lib/branding/crm-vocabulary";
import { visibleSettingsSections } from "../../settings/_components/sections";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { runInNewContext } from "node:vm";
import { buildConversationVisibilityWhere, resolveConversationScope } from "@/lib/conversations/contact-assignment-access";
import { composerDraftStorageKey } from "./_components/use-conversation-composer-drafts";

// Execute just the production functions under test. Other dependencies, including providers,
// cannot run unless the test explicitly supplies them.
function actions(file: string, names: string[], ports: Record<string, unknown>) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const declarations = source.statements.filter(node =>
        ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text));
    assert.equal(declarations.length, names.length);
    const code = ts.transpileModule(declarations.map(node => node.getText(source).replace(/^async function /, "export async function ")).join("\n"), {
        fileName: file,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
    const output = {};
    runInNewContext(code, { ...ports, exports: output });
    return output as Record<string, (...args: any[]) => Promise<any>>;
}

const moduleFile = "app/(main)/admin/conversations/actions.ts";
const access = { locationId: "brand", internalUserId: "member", role: "MEMBER", contactAccessScope: "ASSIGNED_ONLY" };
const location = { id: "brand", authRealm: "substo" };
const ports = {
    currentSuggestionPolicy: async () => () => true,
    outreachHoldReason: async () => null,
    assertCrmActionAllowed: async () => {},
    getRequestAuthRealm: async () => "substo",
    getAuthenticatedConversationContext: async () => ({ access, location }),
    getAuthenticatedLocationReadOnly: async () => location,
    resolveLocationActorContext: async () => ({ hasAccess: true }),
    buildConversationVisibilityWhere,
    buildContactManageWhere: () => ({ locationId: "brand", assignedUserId: "member" }),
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

test("both draft actions enforce assignment before preparation and share Substo's review path", async () => {
    let allowed = false;
    const api = actions(moduleFile, ["generateAIDraft", "generateComposerAIDraft", "generateMultiContextDraftAction"], {
        ...ports,
        generateReviewedDraft: async (loc: unknown, thread: string, person: string,
            instruction: string, model: string, options: any, destination = "composer") => {
            assert.equal(loc, location);
            assert.equal(thread, "chat");
            assert.equal(person, "contact");
            if (!allowed) throw new Error("Unauthorized");
            assert.equal(destination, expected);
            assert.equal(instruction, "reply");
            assert.equal(model, "model");
            assert.equal(options.baseDraft, "hi");
            return { draft: "Review" };
        },
    });
    let expected: string;
    for (const action of [api.generateAIDraft, api.generateComposerAIDraft]) {
        expected = action === api.generateAIDraft ? "suggestion" : "composer";
        allowed = false;
        await assert.rejects(action("chat", "contact"), /Unauthorized/);
        allowed = true;
        assert.equal((await action("chat", "contact", "reply", "model", { baseDraft: "hi" })).draft, "Review");
    }
    await assert.rejects(api.generateMultiContextDraftAction("deal", "OWNER"), /Unauthorized/);
});

test("selection summaries follow the edition, preserve the contact and reject empty output", async () => {
    let authRealm = "substo";
    let readable = false;
    let output = "Jo needs a quote.";
    const prompts: string[] = [];
    let writes = 0;
    const api = actions(moduleFile, ["summarizeSelectionToCrmLog", "runCustomSelectionPrompt"], {
        ...ports,
        getAuthenticatedLocationReadOnly: async () => ({ ...location, authRealm }),
        trimSelectionText: (s: string) => s.trim(),
        resolveConversationForCrmLog: async () => readable ? { id: "chat", contactId: "jo", contact: {} } : null,
        deriveOptionalFirstName: () => "Jo",
        callLLMWithMetadata: async (model: string, prompt: string, _: unknown, options: any) => {
            assert.equal(model, "chosen");
            assert.equal(options.operation, "crm_summary");
            assert.equal(options.locationId, "brand");
            prompts.push(prompt);
            return { text: output, usage: {} };
        },
        normalizeSingleLine: (s: string, fallback: string) => s.trim() || fallback,
        replaceContactIdentityMentionsWithFirstName: (s: string) => s,
        persistSelectionLogEntry: async (args: any) => {
            assert.equal(args.conversationId, "chat");
            assert.equal(args.expectedContactId, "jo");
            writes++;
            return { success: true, conversation: { id: "chat" }, entry: args.entryBody };
        },
        persistSelectionAiExecution: async () => {},
    });
    const summarize = () => api.summarizeSelectionToCrmLog("alias", "Please quote me.", "chosen");
    assert.equal((await summarize()).success, false);
    assert.equal((await api.runCustomSelectionPrompt("alias", "Please quote me.", "extract")).success, false);
    assert.equal(prompts.length, 0);
    readable = true;
    assert.equal((await summarize()).entry, output);
    assert.match(prompts[0], /business or creator/);
    assert.doesNotMatch(prompts[0], /property|real estate/i);
    authRealm = "estio";
    assert.equal((await summarize()).entry, output);
    assert.match(prompts[1], /property preferences/);
    output = " ";
    assert.equal((await summarize()).success, false);
    assert.equal(writes, 2);
});

test("a contact change during generation prevents an activity write", async () => {
    const api = actions(moduleFile, ["persistSelectionLogEntry"], {
        ...ports,
        auth: async () => ({ userId: "user" }),
        db: { user: { findUnique: async () => ({ id: "member" }) } },
        resolveConversationForCrmLog: async () => ({ id: "chat", contactId: "changed" }),
    });
    const result = await api.persistSelectionLogEntry({ conversationId: "chat", expectedContactId: "original", entryBody: "Summary" });
    assert.equal(result.success, false);
});

test("translations, insights and traces restrict local reads to assigned contacts", async () => {
    const seen: string[] = [];
    const api = actions(moduleFile, ["translateConversationMessage", "getContactInsightsAction", "getTraceTreeAction"], {
        ...ports,
        getTrace: async (_: string, locationId: string, where: any) => {
            assert.equal(locationId, "brand");
            assert.equal(where.contact.is.assignedUserId, "member");
            seen.push("trace");
        },
        db: {
            contact: { findFirst: async ({ where }: any) => {
                assert.equal(where.assignedUserId, "member");
                seen.push("insight");
                return null;
            } },
            message: { findFirst: async ({ where }: any) => {
                assert.equal(where.conversation.is.contact.is.assignedUserId, "member");
                seen.push("message");
                return null;
            } },
        },
    });
    await api.getTraceTreeAction("trace");
    await api.getContactInsightsAction("contact");
    await api.translateConversationMessage("message");
    assert.deepEqual(seen, ["trace", "insight", "message"]);
});

test("Substo note editing does not fall back to a foreign contact or a property workflow", async () => {
    let calls = 0;
    let allowed = false;
    const api = actions(moduleFile, ["improveInternalNoteText", "buildImproveNotePrompt"], {
        ...ports,
        ImproveNoteInputSchema: { safeParse: (input: unknown) => ({ success: true, data: input }) },
        CRM_THINKING_BUDGET,
        NOTE_IMPROVEMENT_MAX_OUTPUT_TOKENS: { activity: 200 },
        resolveConversationForCrmLog: async () => allowed ? { id: "thread", contact: {} } : null,
        deriveOptionalFirstName: () => "Jo",
        callLLMWithMetadata: async (model: unknown, prompt: string, _: unknown, options: any) => {
            calls++;
            assert.equal(model, null);
            assert.equal(options.operation, "crm_text");
            assert.equal(options.thinkingBudget, CRM_THINKING_BUDGET.short);
            assert.match(prompt, /creator/);
            assert.doesNotMatch(prompt, /real.estate|property|viewing/i);
            return { text: "Confirm the brief.", usage: {}, model: "actual" };
        },
        normalizeImprovedNoteOutput: (s: string) => s,
        replaceContactIdentityMentionsWithFirstName: (s: string) => s,
        persistSelectionAiExecution: async (args: any) => assert.equal(args.modelId, "actual"),
    });
    const input = { noteType: "activity", text: "confirm brief", conversationId: "thread", contactId: "jo" };
    assert.equal((await api.improveInternalNoteText(input)).success, false);
    allowed = true;
    assert.equal((await api.improveInternalNoteText({ ...input, noteType: "viewing" })).success, false);
    assert.equal(calls, 0);
    assert.equal((await api.improveInternalNoteText(input)).improvedText, "Confirm the brief.");
    assert.equal(calls, 1);
});

test("suggestions require a fresh pending thread and never dispatch a message", async () => {
    const row = {
        id: "s", expiresAt: null as Date | null, body: "A possible answer", status: "pending", createdAt: new Date(200), updatedAt: new Date(200),
        conversation: { id: "chat", contactId: "person", lastMessageAt: new Date(100), archivedAt: null, deletedAt: null },
        contactId: "person",
    };
    let claims = 0;
    let changed = false;
    let sends = 0;
    const api = actions(moduleFile, ["acceptSuggestedResponse", "rejectSuggestedResponse", "isCurrentSuggestion", "suggestionVisibility"], {
        ...ports, getRequestAuthRealm: async () => "estio",
        currentSuggestionPolicy: async () => () => !changed,
        sendReply: async () => { sends++; },
        invalidateConversationReadCaches() {}, emitConversationRealtimeEvent() {},
        db: { aiSuggestedResponse: {
            findFirst: async () => row,
            updateMany: async ({ where }: any) => {
                assert.equal(where.status, "pending");
                assert.equal(where.updatedAt, row.updatedAt);
                assert.equal(where.conversation.is.lastMessageAt.lte, row.createdAt);
                assert.equal(where.conversation.is.contact.is.assignedUserId, "member");
                return { count: ++claims === 1 ? 1 : 0 };
            },
        } },
    });
    const insert = () => api.acceptSuggestedResponse("s", { mode: "insertOnly" });
    for (const status of ["sent", "accepted", "expired", "rejected", "pending"]) {
        row.status = status;
        assert.equal((await api.acceptSuggestedResponse("s", { mode: "sendNow" })).success, false);
        if (status !== "pending") assert.equal((await insert()).success, false);
    }
    row.expiresAt = new Date(0);
    assert.equal((await insert()).success, false);
    row.expiresAt = null;
    row.contactId = "other";
    assert.equal((await insert()).success, false);
    row.contactId = "person";
    row.conversation.lastMessageAt = new Date(300);
    assert.equal((await insert()).success, false);
    assert.equal(claims, 0);
    row.conversation.lastMessageAt = new Date(100);
    changed = true;
    assert.equal((await insert()).success, false);
    assert.equal(claims, 0);
    changed = false;
    assert.equal((await insert()).body, row.body);
    assert.equal((await insert()).success, false);
    assert.equal(sends, 0);
});

test("creating a task rechecks both assignment and the selected chat contact before writing", async () => {
    let assigned = false;
    let writes = 0;
    const api = actions("app/(main)/admin/tasks/actions.ts", ["createContactTask"], {
        ...ports, getAuthContext: async () => ({ location, userId: "member", currentUserTimeZone: "UTC" }),
        createTaskSchema: { parse: (data: unknown) => data },
        getActiveContactsAccess: async () => access,
        buildContactManageWhere: () => ({ assignedUserId: "member", locationId: "brand" }),
        buildConversationReferenceWhere: (locationId: string, id: string) => ({ locationId, id }),
        db: {
            conversation: { findFirst: async ({ where }: any) => {
                assert.equal(where.id, "thread");
                assert.equal(where.locationId, "brand");
                assert.equal(where.deletedAt, null);
                assert.equal(where.contact.is.assignedUserId, "member");
                return assigned && where.contact.is.OR[0].id === "contact" ? { id: "thread", contactId: "contact" } : null;
            } },
            contactTask: { create: async ({ data }: any) => {
                assert.equal(data.contactId, "contact");
                assert.equal(data.conversationId, "thread");
                assert.equal(data.title, "Check availability");
                return { id: ++writes };
            } },
        },
        parseDueAt: () => null, Prisma: { JsonNull: null },
        enqueueTaskSyncJobs: async () => {}, rebuildTaskReminderJobs: async () => {},
    });
    const input = { conversationId: "thread", contactId: "contact", title: "Check availability" };
    assert.equal((await api.createContactTask(input)).success, false);
    assigned = true;
    assert.equal((await api.createContactTask({ ...input, contactId: "previous" })).success, false);
    assert.equal((await api.createContactTask(input)).success, true);
    assert.equal(writes, 1);
});

for (const app of ["substo", "estio"] as const) {
    test(`${app} inbox and settings navigation agree with the reply settings page during impersonation`, async () => {
        for (const [role, actor] of [["ADMIN", null], ["MEMBER", null], ["ADMIN", { sub: "operator" }]] as const) {
            const member = { ...access, role, userId: "account" };
            const session = { auth: async () => ({ actor }), React };
            const inbox = actions("app/(main)/admin/conversations/page.tsx", ["ConversationsPage"], {
                ...session, crmVocabulary, getRequestAuthRealm: async () => app,
                getLocationContext: async () => location, getActiveContactsAccess: async () => member,
                resolveConversationScope, getConversationFeatureFlags: () => ({}),
                fetchConversations: async () => ({ conversations: [] }), Link: "a", Suspense: React.Suspense,
                ConversationInterface: (props: { canViewAllContacts: boolean; canOpenSettings: boolean; scope: string }) => {
                    assert.equal(props.canViewAllContacts, role === "ADMIN");
                    assert.equal(props.scope, role === "ADMIN" ? "location" : "my");
                    assert.equal(props.canOpenSettings, role === "ADMIN" && !actor);
                    return "Inbox";
                },
            });
            const settings = actions("app/(main)/settings/conversations/page.tsx", ["Page"], {
                ...session, requireSettingsContext: async () => ({ app, access: member, locationId: location.id }),
                notFound: () => { throw new Error("not found"); },
                resolveActiveLocation: async () => ({ role, user: { id: "local" }, location }),
                getBusinessProfile: async () => null, businessView: () => ({ voice: { preferredWords: [], avoidedWords: [] } }),
                replyReadiness: async () => ({ state: "unavailable" }),
                readReplyRules: async () => ({ payload: {}, version: 1 }),
                db: app === "estio" ? { aiSkillPolicy: { findMany: async () => [] } } : undefined,
                SettingsPage: React.Fragment, MacPermission: () => null, readMacPermission: async () => null, CustomerAnswerSettings: () => null, ReplySettings: () => null, CrmFeatureSettingsPage: () => null, FormButtonLink: "a",
            });
            const allowed = role === "ADMIN" && !actor;
            const html = renderToStaticMarkup(await inbox.default({ searchParams: { scope: "location" } }));
            assert.match(html, /Inbox/);
            assert.equal(visibleSettingsSections(app, role, false, !!actor).some(s => s.href === "/settings/conversations"), allowed);
            if (allowed) await settings.default();
            else await assert.rejects(settings.default(), /not found/);
        }
    });
}

test("an older Estio deal shortcut cannot read property context or bypass a contact restriction", async () => {
    const api = actions(moduleFile, ["generateMultiContextDraftAction"], {
        ...ports, getRequestAuthRealm: async () => "estio",
        getAuthenticatedConversationContext: async () => { throw new Error("unexpected lookup"); },
        generateMultiContextDraft: async () => { throw new Error("unexpected provider call"); },
    });
    await assert.rejects(api.generateMultiContextDraftAction("deal", "LEAD"), /Select a participant/);
});
