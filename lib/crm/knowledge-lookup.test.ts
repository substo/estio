import { CRM_THINKING_BUDGET, geminiThinkingBudget } from "../ai/model-policy";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { classifySubstoRoute } from "@/lib/auth/host-routing-policy";
import { StudioCommandError } from "@/lib/studio/command-error";
import { studioCommandResponse } from "@/lib/studio/command-http";
import { StudioDbError } from "@/lib/studio/db";
import { knowledgeLookupRequest } from "./knowledge-lookup-policy";

const origin = "https://crm.example.test";
const pathname = "/api/admin/conversations/knowledge";
const subjectId = "d22b5326-56f6-4320-9407-434da74f74dd";
const statementId = "209ee18c-dbe2-442c-81b7-18b8842e6d3e";
const evidenceId = "8d29954e-9f7a-4a81-9011-d934cffde271";
const marker = "CRM_STAFF_ONLY_MARKER";

function compile(source: string) {
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

function routeFixture(app: "estio" | "substo" = "substo") {
  const scope = { app, accountId: "staff", sessionId: "session-a", locationId: "location-a" };
  const state = { app, userId: scope.accountId, sessionId: scope.sessionId, locationId: scope.locationId,
    crm: true, studio: true, memberAtRead: true };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const deps: Record<string, unknown> = {
    "@/lib/contacts/active-location-access": { getActiveContactsAccess: async (asserted: string) =>
      state.crm && asserted === state.locationId ? state : null },
    "@/lib/crm/knowledge-lookup-policy": { knowledgeLookupRequest },
    "@/lib/platform/profile": { getPlatformProfile: async () => ({ ...state, brand: state.app, origin }) },
    "@/lib/studio/access": { getStudioAccess: async (asserted: string) =>
      state.studio && asserted === state.locationId ? state : null },
    "@/lib/studio/command-error": { StudioCommandError },
    "@/lib/studio/command-http": { studioCommandResponse },
    "@/lib/studio/db": { StudioDbError },
    "@/lib/studio/studio-db": { studioDb: { async call(name: string, args: Record<string, unknown>) {
      assert.equal(name, "studio_crm_knowledge_lookup");
      assert.deepEqual([args.p_location, args.p_app, args.p_user], [state.locationId, state.app, state.userId]);
      calls.push({ name, args });
      if (!state.memberAtRead) throw new StudioDbError(403, "42501");
      if (args.p_action === "search") return { items: [{ statementId, revision: 2, evidenceId, text: marker }] };
      if (args.p_action === "citation") return args.p_revision === 2 ? { quote: marker } : null;
      return { ok: true };
    } } },
  };
  const exports = { POST: (_request: Request): Promise<Response> => { throw new Error("Missing lookup route"); } };
  const requireDependency = (name: string) => {
    assert.ok(name in deps, name);
    return deps[name];
  };
  vm.runInNewContext(compile(readFileSync("app/api/admin/conversations/knowledge/route.ts", "utf8")), { exports, require: requireDependency });
  const post = (command: object, asserted = scope, requestOrigin = origin) => exports.POST(new Request(origin + pathname, {
    method: "POST",
    headers: { "content-type": "application/json", origin: requestOrigin },
    body: JSON.stringify({ scope: asserted, command }),
  }));
  return { state, scope, calls, post };
}

for (const app of ["estio", "substo"] as const) {
  test(`${app} staff search and exact citation use the active account and Location`, async () => {
    const { post, calls } = routeFixture(app);
    const search = await post({ action: "search", subjectId, focus: " Airport " });
    assert.equal(search.status, 200);
    assert.equal(search.headers.get("cache-control"), "private, no-store");
    assert.equal((await search.json()).items[0].text, marker);
    assert.equal(calls[0].args.p_focus, "Airport");

    const address = { action: "citation", subjectId, statementId, evidenceId, revision: 2 };
    assert.deepEqual(await (await post(address)).json(), { quote: marker });
    assert.deepEqual([calls[1].args.p_statement, calls[1].args.p_revision, calls[1].args.p_evidence], [statementId, 2, evidenceId]);
    assert.equal((await post({ ...address, revision: 3 })).status, 404);
    assert.equal((await post({ ...address, revision: 0 })).status, 400);
    assert.equal((await post({ ...address, conversationId: "customer-conversation" })).status, 400);
    assert.equal((await post(address, undefined, "https://foreign.example.test")).status, 403);
  });
}

test("lookup denies account, session, Location and app changes and rechecks membership", async () => {
  const { post, scope, state, calls } = routeFixture();
  const confirm = { action: "confirm" };
  assert.equal((await post(confirm, { ...scope, app: "estio" })).status, 409);
  assert.equal((await post(confirm, { ...scope, accountId: "other-account" })).status, 409);
  assert.equal((await post(confirm, { ...scope, sessionId: "other-session" })).status, 409);
  state.locationId = "location-b";
  assert.equal((await post(confirm)).status, 403);
  state.locationId = scope.locationId;
  state.crm = false;
  assert.equal((await post({ action: "subjects" })).status, 403);
  state.crm = true;
  state.studio = false;
  assert.equal((await post({ action: "subjects" })).status, 403);
  state.studio = true;
  assert.equal(calls.length, 0);
  assert.equal((await post({ action: "search", subjectId, focus: "airport" })).status, 200);
  state.memberAtRead = false;
  const revoked = await post(confirm);
  assert.equal(revoked.status, 403);
  assert.doesNotMatch(await revoked.text(), new RegExp(marker));
  assert.equal(classifySubstoRoute(pathname), "crm-api");
  assert.equal(classifySubstoRoute(pathname + "/private"), "blocked");
});

function functionsFrom(file: string, names: string[]) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const selected = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""));
  assert.equal(selected.length, names.length);
  return selected.map(node => node.getText(source)).join("\n");
}

test("customer drafts still consume existing CRM learning and exclude the staff lookup marker", async () => {
  const { post } = routeFixture();
  assert.equal((await (await post({ action: "search", subjectId, focus: "airport" })).json()).items[0].text, marker);

  const prompts: string[] = [];
  const oldMarker = "EXISTING_APPROVED_CRM_LEARNING";
  const cannedDraft = "Fixture customer reply.";
  const noText = () => "";
  const stop = new Error("Stopped at the simulated provider boundary");
  const existingThread = [{ direction: "inbound", body: "Can I book a transfer?" }];
  const code = [
    functionsFrom("lib/ai/location-learning.ts", ["normalizeContent", "listActiveLocationKnowledge", "formatLocationKnowledgeForPrompt"]),
    functionsFrom("lib/ai/coordinator.ts", ["generateDraft"]),
    functionsFrom("lib/ai/runtime/engine.ts", ["buildRuntimePrompt", "processClaimedRuntimeJob"]),
    "exports.processClaimedRuntimeJob = processClaimedRuntimeJob;",
  ].join("\n");
  const exports: Record<string, (...args: any[]) => any> = {};
  vm.runInNewContext(compile(code), {
    exports,
    console: { log() {}, info() {}, warn() {}, error() {} },
    db: {
      locationKnowledgeEntry: { findMany: async ({ where }: any) => {
        assert.equal(where.locationId, "location-a");
        assert.equal(where.archivedAt, null);
        return [{ title: "Existing guidance", content: oldMarker }];
      } },
      contact: { findFirst: async () => null },
      conversation: { findUnique: async () => ({ messages: [...existingThread] }), findFirst: async () => null },
      message: { findMany: async () => existingThread },
      aiDecision: { update: async () => {}, updateMany: async () => ({ count: 1 }), findFirst: async () => ({ id: "decision" }) },
      aiSuggestedResponse: { create: async ({ data }: any) => assert.equal(data.body, cannedDraft) },
    },
    outreachHoldReason: async () => null,
    GEMINI_DRAFT_FAST_DEFAULT: "fixture-model",
    CRM_THINKING_BUDGET, geminiThinkingBudget,
    DRAFT_STATIC_CONTEXT_VERSION: "test",
    DRAFT_STATIC_CONTEXT_PROMPT: "Fixture system prompt",
    TIMELINE_FAST_FETCH_TAKE: 10,
    TIMELINE_FAST_RECENT_EVENT_WINDOW: 10,
    TIMELINE_FAST_LINE_MAX_CHARS: 100,
    getLocationConfig: async () => ({}),
    resolveLocationGoogleAiApiKey: async () => null,
    loadCrmRoutePlan: async () => ({ steps: [{ kind: "fixture" }] }),
    draftRouteModelValue: () => "fixture-model",
    parseMessageTimestamp: () => null,
    resolveDraftChannelName: () => "SMS",
    assembleTimelineEvents: async () => ({ conversations: [{}], events: [] }),
    buildTimelineCompaction: () => ({ stats: { totalEvents: 0, includedEvents: 0, omittedEvents: 0 } }),
    getScheduledMessageAiContext: async () => "",
    getLocationDefaultReplyLanguage: async () => "en",
    resolveCommunicationLanguage: () => ({ expectedLanguage: "en" }),
    buildDealProtectiveCommunicationContract: noText,
    buildConversationalMessagingContract: noText,
    hasExplicitOpeningGreeting: () => false,
    normalizeDraftOutputLength: () => "short",
    resolveFastDraftMaxOutputTokens: () => 2048,
    getDraftOutputLengthInstruction: noText,
    withAiWorkflowInstructions: (value: string) => value,
    runLocationCrmRoute: (plan: any, _loc: string, _estimate: unknown, run: (step: unknown) => unknown) => run(plan.steps[0]),
    executeCrmRouteStep: async (_step: unknown, system: string, prompt: string) => {
      prompts.push(system + prompt);
      throw stop;
    },
    resolveReplyGuidance: async () => ({ version: 1, teamGuidance: "Team reply guidance" }),
    draftMessageWhere: () => ({}),
    buildVisibleMessageSourceWhere: () => ({}),
    parsePolicyFromRow: () => ({ stylePolicy: {}, researchPolicy: {}, skillId: "fixture" }),
    SkillLoader: { loadSkill: () => ({}) },
    mapSkillToIntent: () => "DRAFT_REPLY",
    orchestrate: async (context: unknown) => {
      prompts.push(JSON.stringify(context));
      return { draftReply: cannedDraft };
    },
    sha256: () => "fixture-idempotency",
    finalizeRuntimeJobSuccess: async () => {},
    finalizeRuntimeJobFailure: ({ error }: { error: unknown }) => { throw error; },
  });
  await assert.rejects(exports.generateDraft({ locationId: "location-a", conversationId: "conv", contactId: "contact", teamGuidance: "Team reply guidance", latencyMode: "fast" }),
    (error: Error) => error.cause === stop);
  assert.equal(await exports.processClaimedRuntimeJob({
    id: "job", locationId: "location-a", decision: {
      id: "decision", contactId: "contact", locationId: "location-a", status: "queued", dueAt: new Date(),
      policy: { enabled: true, locationId: "location-a" }, conversation: { id: "conv", contactId: "contact" },
    },
  }, new Date()), "completed");
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /Team reply guidance/);
    assert.match(prompt, new RegExp(oldMarker));
    assert.match(prompt, /Can I book a transfer/);
    assert.doesNotMatch(prompt, new RegExp(marker));
  }
});
