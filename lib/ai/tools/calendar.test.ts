import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import matter from "gray-matter";
import ts from "typescript";
import { z } from "zod";
import * as datetime from "../../viewings/datetime";
import * as review from "../calendar-review";
import * as communication from "../prompts/communication-policy";

const modules = new Map<string, string>();
function isolated(file: string, deps: Record<string, unknown>, globals = {}) {
    if (!modules.has(file)) modules.set(file, ts.transpileModule(fs.readFileSync(path.join(__dirname, file), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }
    }).outputText);
    const module = { exports: {} as any };
    vm.runInNewContext(modules.get(file)!, {
        module, exports: module.exports, console: { log() {}, warn() {}, error() {} },
        process: { cwd: () => process.cwd(), env: {} }, Date, AbortSignal, ...globals,
        require: (name: string) => {
            assert.ok(Object.hasOwn(deps, name), "Unexpected dependency " + name);
            return deps[name];
        }
    });
    return module.exports;
}

const context = {
    contactId: "person", conversationId: "thread", agentUserId: "agent", locationId: "workspace",
    propertyId: "villa", scheduleMode: "DIRECT_SCHEDULE"
};
const request = { userId: "agent", startDate: "2030-01-07T09:00:00+02:00", endDate: "2030-01-07T18:00:00+02:00" };
const proposal = { agentUserId: "agent", propertyId: "villa" };
const email = "fixture@example.test";

function fixture(scenario = "empty", clock = "2030-01-06T08:00:00Z") {
    let now = Date.parse(clock);
    class Clock extends Date { static now() { return now; } }
    let checks = 0;
    const calls: string[] = [];
    const prompts: string[] = [];
    const traces: any[] = [];
    const zone = "Europe/Nicosia";
    const db = {
        conversation: { findFirst: async ({ where }: any) => {
            if (where.location.authRealm !== "estio" || where.locationId !== "workspace" ||
                where.contact.assignedUserId !== "agent" || where.id !== "thread" || where.contactId !== "person" ||
                scenario === "unassigned") return null;
            return {
                lastMessageAt: new Date(scenario === "changed" ? checks : 0),
                location: { timeZone: scenario === "noZone" ? null : zone },
                contact: { assignedUser: { email, timeZone: zone } }
            };
        } },
        property: { findFirst: async ({ where }: any) => where.id === "villa" && where.locationId === "workspace" &&
            where.status === "ACTIVE" ? { title: "Villa 42", updatedAt: new Date(0) } : null },
        contact: { findFirst: async () => ({ assignedUserId: "agent", locationId: "workspace" }) },
        user: { findUnique: async () => ({ id: "agent" }) }
    };
    const fetch = async (url: string, init: any) => {
        calls.push(url);
        assert.equal(init.cache, "no-store");
        assert.equal(init.headers.Authorization, "Bearer fixture");
        if (scenario === "timeout") throw new Error("private provider details");
        const response = (data: any) => ({
            status: scenario === "expired" ? 401 : 200,
            headers: new Headers({ Date: new Date(now - (scenario === "stale" ? 120_000 : 0)).toUTCString() }),
            json: async () => data
        });
        if (url.endsWith("/calendarList/primary") && init.method === "GET") return response({
            primary: true, id: scenario === "wrongOwner" ? "other" : email, accessRole: "owner",
            timeZone: scenario === "wrongZone" ? "UTC" : zone
        });
        assert.ok(url.endsWith("/freeBusy"));
        assert.equal(init.method, "POST");
        const { timeMin, timeMax, items, timeZone } = JSON.parse(init.body);
        assert.equal(items[0].id, email);
        assert.equal(timeZone, zone);
        const entry: any = { busy: [] };
        if (scenario === "denied") entry.errors = [{ reason: "forbidden" }];
        if (scenario === "missingBusy") delete entry.busy;
        if (scenario === "malformed") entry.busy = [{ start: timeMin, end: "bad" }];
        if (scenario === "busy") entry.busy = [{ start: timeMin, end: timeMax, summary: "PRIVATE", attendees: [email] }];
        if (scenario === "buffer") entry.busy = [{ start: timeMin, end: "2030-01-07T06:59:00Z" }];
        const data = {
            kind: "calendar#freeBusy", timeMin, timeMax: scenario === "partial" ? timeMin : timeMax,
            calendars: { [scenario === "other" ? "other" : email]: entry },
            ...(scenario === "topError" && { error: "secret" })
        };
        const result = response(data);
        if (scenario === "delayed") now += 90_000;
        return result;
    };
    const globals = { Date: Clock, fetch };
    const calendar = isolated("calendar.ts", {
        "@/lib/db": db, "@/lib/viewings/datetime": datetime,
        "@/lib/contacts/active-location-access": { getActiveContactsAccess: async () => {
            checks++;
            if (scenario === "revoked" && checks > 1) return null;
            return { internalUserId: "agent", locationId: "workspace" };
        } },
        "@/lib/google/credentials": { getGoogleTokens: async () => ({ accessToken: scenario === "missing" ? null : "fixture" }) }
    }, globals);
    const registry = isolated("../mcp/registry.ts", {});
    let planned: any[] = [];
    isolated("../mcp/server.ts", {
        "@modelcontextprotocol/sdk/server/mcp.js": { McpServer: class { tool() {} resource() {} } },
        zod: { z }, "./registry": registry, "../tools/calendar": calendar,
        "../tools": { resolveViewingPropertyContext: async () => ({
            resolutionStatus: "resolved", selectedProperty: { id: "villa", keyBoxCode: "PRIVATE", schedulePath: { mode: "DIRECT_SCHEDULE" } }
        }) },
        "../tools/lead-scoring": {}, "../tools/rebuttal": {}, "../memory": {}, "./tool-search": {},
        "../search/hybrid-search": {}, "../search/recommendations": {}, "@/lib/db": db, "@/lib/web/fetch-public-page": {}
    }, globals);
    const loader = isolated("../skills/loader.ts", {
        fs, path, "gray-matter": matter, zod: { z }, "../mcp/registry": registry, "../calendar-review": review,
        "../prompts/communication-policy": communication,
        "../pricing": { calculateRunCostFromUsage: () => ({ amount: 0 }) },
        "../llm": { callLLMWithMetadata: async (_model: string, system: string) => {
            prompts.push(system);
            return { text: JSON.stringify({ tool_calls: planned, final_response: "3pm works for me. Confirmed!" }),
                usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
        } }
    }, globals);
    const orchestrator = isolated("../orchestrator.ts", {
        "@/lib/db": db, "@/lib/ai/location-google-key": { resolveLocationGoogleAiApiKey: async () => null },
        "@/lib/business-profile/service": { getBusinessViewIfAny: async () => null },
        "./classifier": { classifyIntent: async () => ({ risk: "high", intent: "SCHEDULE_VIEWING", suggestedSkill: "viewing_management" }) },
        "./sentiment": { analyzeSentiment: async () => ({}) }, "./skills/loader": loader,
        "./memory": { getContactInsights: async () => [] }, "./policy": { validateAction: async () => ({ approved: true }) },
        "./review-gating": { shouldRequireHumanApproval: () => false }, "./prompts/communication-policy": communication,
        "./reflexion": { reflectOnDraft: async () => "Confirmed by unsafe critic!" },
        "./tracing": { startTrace: async () => ({}), startSpan: async () => ({}), endSpan: async () => {},
            endTrace: async (...args: any[]) => { traces.push(args); if (scenario === "slowTrace") now += 90_000; } }
    }, globals);
    const find = (name: string) => registry.toolRegistry.find((tool: any) => tool.name === name);
    return {
        calls, prompts, traces, find, calendar,
        tool: async (name: string, args: any, scope: any = context) =>
            JSON.parse((await find(name).handler(args, scope)).content[0].text),
        draft: (tools: any[], message = "Can I view tomorrow at 3pm?", lead = false) => {
            planned = tools;
            return orchestrator.orchestrate({
                ...context, message: "runtime template", conversationHistory: "User: viewing today at 2pm\nUser: " + message,
                ...(lead && { forcedSkill: "lead_intake_booking", forcedIntent: "GENERAL_QUESTION" }),
                textExecution: { executionMode: "interactive" }
            });
        }
    };
}

function unknown(result: any) {
    assert.equal(result.status, "unknown");
    assert.equal(result.freeSlots.length + result.slots.length, 0);
    assert.equal(result.evidence, null);
    assert.match(result.message, /Availability unverified/);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|@|forbidden|secret|\d+:\d+/);
}

test("a complete empty calendar permits nine weekday candidates in the requested zone, never a booking", async () => {
    const f = fixture();
    const result = await f.tool("check_availability", request);
    assert.equal(result.status, "free");
    assert.equal(result.freeSlots.length, 9);
    assert.equal(result.freeSlots[0].start, "2030-01-07T07:00:00.000Z");
    assert.equal(result.freeSlots.at(-1).end, "2030-01-07T16:00:00.000Z");
    const proposed = await f.tool("propose_slots", proposal);
    assert.equal(proposed.slots.length, 3);
    assert.equal(proposed.evidence.ownerApprovalRequired, true);
    assert.match(proposed.message.replace(/\s+/g, " "), /Villa 42.*Requested window.*Europe\/Nicosia.*Google Calendar checked.*owner approval/);
    assert.doesNotMatch(proposed.message, /three available|confirmed/);
    assert.equal(f.find("create_viewing"), undefined);
    assert.equal(f.find("confirm_viewing"), undefined);
});

test("both registrations fail closed for absent, wrong, partial, denied, stale and changed evidence", async () => {
    for (const scenario of ["missing", "expired", "timeout", "denied", "topError", "partial", "missingBusy",
        "wrongOwner", "wrongZone", "noZone", "other", "malformed", "stale", "delayed", "unassigned", "revoked", "changed"]) {
        for (const [name, params] of [["check_availability", request], ["propose_slots", proposal]] as const) {
            const f = fixture(scenario);
            unknown(await f.tool(name, params));
        }
    }
});

test("only the current assigned agent, active workspace and resolved property can query", async () => {
    const f = fixture();
    unknown(await f.calendar.checkAvailability("agent", request.startDate, request.endDate));
    for (const scope of [null, {}, { ...context, locationId: "other" }, { ...context, agentUserId: "other" },
        { ...context, propertyId: "other" }, { ...context, contactId: "other" }, { ...context, scheduleMode: "MANUAL" }]) {
        unknown(await f.tool("check_availability", request, scope));
        unknown(await f.tool("propose_slots", proposal, scope));
    }
    unknown(await f.tool("check_availability", { ...request, userId: "other" }));
    unknown(await f.tool("propose_slots", { ...proposal, propertyId: "other" }));
    for (const startDate of ["2024-01-01", "2024-01-01T10:00Z", "2030-01-07T09:00", "2030-02-31T12:00Z", "2030-01-07T09:00+03:00"]) {
        unknown(await f.tool("check_availability", { ...request, startDate }));
    }
    assert.equal(f.calls.length, 0);
});

test("busy and buffered requests disclose no event details or nearby alternatives", async () => {
    for (const scenario of ["busy", "buffer"]) {
        const f = fixture(scenario);
        const result = await f.tool("check_availability", { ...request, bufferMinutes: 30, endDate: "2030-01-07T10:00:00+02:00" });
        assert.equal(result.status, "busy");
        assert.equal(result.freeSlots.length, 0);
        assert.doesNotMatch(JSON.stringify(result), /PRIVATE|@|attendees|busySlots/);
    }
});

test("DST gaps and folds fail closed, and working hours follow the next local weekday", async () => {
    for (const clock of ["2030-03-30T08:00Z", "2030-10-26T08:00Z"]) {
        const f = fixture("empty", clock);
        unknown(await f.tool("check_availability", request, { ...context, requestedTime: { day: "tomorrow", hour24: 3, minute: 30 } }));
        assert.equal(f.calls.length, 0);
        const result = await f.tool("propose_slots", proposal);
        assert.equal(result.slots[0].start, clock.includes("-03-") ? "2030-04-01T06:00:00.000Z" : "2030-10-28T07:00:00.000Z");
    }
});

test("real skill, MCP and high-risk critic path hold the draft and isolate exact review evidence", async () => {
    for (const scenario of ["empty", "missing", "denied", "timeout", "busy", "changed", "slowTrace"]) {
        const f = fixture(scenario);
        const result = await f.draft([]);
        assert.equal(result.draftReply, review.STAFF_REPLY);
        assert.equal(result.requiresHumanApproval, true);
        assert.equal(f.prompts.length, 1);
        assert.match(f.prompts[0], /Never offer or confirm/);
        assert.doesNotMatch(f.prompts[0], /create_viewing|confirm_viewing/);
        const check = result.actions.find((c: any) => c.name === "check_availability").result;
        if (scenario === "empty") {
            assert.equal(check.freeSlots.length, 1);
            assert.equal(check.freeSlots[0].start, "2030-01-07T13:00:00.000Z");
        } else if (scenario === "busy") assert.equal(check.status, "busy");
        else unknown(check);
        assert.doesNotMatch(JSON.stringify(f.traces), /works for me|Confirmed|PRIVATE|freeSlots|candidates for review/);
    }
});

test("stale tool replays, changed requests and attempted booking cannot supply a review candidate", async () => {
    const f = fixture();
    const cached = await f.find("check_availability").handler(request, context);
    f.find("check_availability").handler = async () => cached;
    const replay = await f.draft([]);
    unknown(replay.actions.at(-1).result);
    const changed = await f.draft([{ name: "propose_slots", arguments: proposal }], "How about tomorrow at 4pm instead?");
    unknown(changed.actions.at(-1).result);
    const blocked = await f.draft([{ name: "confirm_viewing", arguments: { attendees: [email] } }]);
    assert.equal(blocked.draftReply, review.STAFF_REPLY);
    assert.doesNotMatch(JSON.stringify(blocked), /@|Confirmed/);
    assert.equal(f.calls.length, 2);
});

test("saved traces and suggestions never authorize replay of a calendar answer", () => {
    for (const row of [{ selectedSkillId: "viewing_management" }, { metadata: { skillUsed: "coordinating-viewings" } },
        { source: "manual:skill:lead_intake_booking" }, { toolCalls: JSON.stringify([{ name: "check_availability" }]) }]) {
        assert.equal(review.savedDraft(row, "Confirmed for 3pm"), review.STAFF_REPLY);
    }
    assert.equal(review.savedDraft({ selectedSkillId: "property_search" }, "Here are the listings."), "Here are the listings.");
});

test("the legacy executor cannot run a mixed write plan or return its pre-tool confirmation", async () => {
    let writes = 0;
    const registry = { toolRegistry: [{ name: "log_activity", inputSchema: {}, handler: async () => { writes++; } }] };
    const ptc = isolated("../prompts/ptc-instructions.ts", { "../mcp/registry": registry });
    const agent = isolated("../agent.ts", {
        "./calendar-review": review, "@/lib/db": { contact: { findUnique: async () => ({}) } },
        "./llm": { callLLMWithMetadata: async (_model: string, system: string) => {
            assert.doesNotMatch(system, /confirm_viewing|create_viewing/);
            return { text: JSON.stringify({
                tool_calls: [{ name: "log_activity" }, { name: "propose_slots" }],
                final_response: "Confirmed for Friday.", task_completed: true
            }), usage: {} };
        } },
        "./tools": {}, "./skills/loader": { SkillLoader: { getRegistry: () => [] } }, "./skills/tools": {},
        "@/lib/ai/pricing": {}, "./orchestrator": {}, "./mcp/registry": registry, "./mcp/server": {},
        "./tracing": {}, "./memory": { retrieveContext: async () => [] }, "./ptc/config": { shouldUsePTC: () => true },
        "./prompts/ptc-instructions": ptc, "./prompts/communication-policy": communication
    });
    const result = await agent.executeAgentTask("person", "workspace", "", { title: "Next step" }, []);
    assert.equal(result.draft, review.STAFF_REPLY);
    assert.equal(result.taskCompleted, false);
    assert.equal(writes, 0);
});

test("saved trace readers suppress previous free slots, private arguments and critic output", async () => {
    const rows = [
        { spanId: "root", traceId: "root", toolCalls: JSON.stringify([{ name: "propose_slots", result: { slots: ["PRIVATE"] } }]),
            thoughtSteps: ["PRIVATE"], draftReply: "Confirmed for Friday" },
        { spanId: "child", parentSpanId: "root", traceId: "root", draftReply: "Confirmed for Friday" }
    ];
    const api = isolated("../tracing-queries.ts", {
        "./calendar-review": review, "@/lib/db": { agentExecution: { findMany: async ({ where }: any) => where.traceId ? rows : [rows[0]] } }
    });
    const tree = await api.getTrace("root", "workspace", {});
    assert.equal(tree.metadata.output, review.STAFF_REPLY);
    assert.doesNotMatch(JSON.stringify(tree), /PRIVATE|Confirmed/);
    assert.doesNotMatch(JSON.stringify(await api.getConversationTraces("thread")), /PRIVATE|Confirmed/);
});

test("semi-automatic suggestions use a staff check when reloading an old decision", async () => {
    const api = isolated("../semi-auto/predictor.ts", {
        "../calendar-review": review,
        "@/lib/db": {
            conversation: { findUnique: async () => ({ id: "thread", locationId: "workspace" }), update: async () => ({}) },
            agentExecution: { count: async () => 0, findFirst: async () => null },
            aiDecision: { findUnique: async () => ({
                selectedSkillId: "viewing_management", selectedObjective: "book_viewing",
                suggestedResponses: [{ body: "Confirmed for Friday." }]
            }) }
        },
        "../runtime/engine": { runAiSkillDecision: async () => ({ success: true, decisionId: "decision" }) }
    });
    const result = await api.predictAndDraft({ ...context, triggerMessage: "Friday?", triggerSource: "ui" });
    assert.equal(result.draftReply, review.STAFF_REPLY);
    assert.ok(result.suggestedActions.includes("check_with_agent"));
});


test("lead intake holds a follow-up without reusing the last viewing time or executing side effects", async () => {
    const f = fixture();
    const result = await f.draft([{ name: "log_activity" }], "Yes, that works.", true);
    assert.equal(result.draftReply, review.STAFF_REPLY);
    assert.equal(result.requiresHumanApproval, true);
    assert.equal(f.calls.length, 0);
    assert.doesNotMatch(f.prompts[0], /log_activity|update_requirements/);
});
