import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { webFixture } from "@/lib/build/serving-review-evidence.test.fixture";
import { reviewFixture, origin } from "@/lib/build/review-authority.test.fixture";
import { chooseProductHeader, reopenHeader, settlementDetailHeader, fullRequestHeader, taskAccessHeader, type TaskAccess, scopeReviewHeader, linkedCommitsHeader, releaseGapsHeader, pushPublicationHeader, handoffReviewHeader, inclusionHeader, reviewedEditHeader, analysisStatusHeader, freshnessHeader, activityHeader, relatedWorkHeader, releaseReadHeader } from "@/lib/build/owner-chat-api";
import { playbookSourcesHeader } from "@/lib/build/owner-panels-api";
import { defaults, routeIds, routes as taskRoutes } from "@/lib/build/chat-task";
import {taskRecallHeader} from "@/lib/build/thread-recall";
import {importCheckHeader} from "@/lib/build/isolated-import";
import { open } from "./offline-browser";

export async function taskWorkspace(t: TestContext, bin: string) {
  const web = await webFixture(t);
  const { request, sql, db, blocked, url, select, session: identity, admin } = await reviewFixture(t, bin);
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  process.env.DEARBUILD_OWNER_PILOT_SETUP_ENABLED = "1";
  const harness = await taskHarness(t, {request, sql});
  const {prepare} = harness;
  const { digest, decisions } = await (await prepare({ action: "preview" })).json();
  assert.equal((await prepare({ action: "confirm-features", digest })).status, 200);
  return {...harness, request, select, identity, admin, blocked, web, sql, db, url, digest, decisions};
}

export async function taskHarness(t: TestContext, {request, sql}:Pick<Awaited<ReturnType<typeof reviewFixture>>,"request"|"sql">,
  filing?:{sent:unknown[]}) {
  sql("-f", "prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f", "prisma/migrations/20261226140000_dearbuild_mac_reader/migration.sql");
  sql("-f", "prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-f","prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql");
  sql("-f","prisma/migrations/20261222120000_dearbuild_task_access/migration.sql");
  sql("-f","prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql");
  sql("-f","prisma/migrations/20261223010000_dearbuild_review_plan_link/migration.sql");
  sql("-f","prisma/migrations/20261221140000_dearbuild_task_preferences/migration.sql");
  const model = "gpt-6.2-sol" as const, secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    DEARBUILD_OWNER_LOOKUP_ONLY: "1",
    DEARBUILD_CHAT_RELAY_SECRET: secret, DEARBUILD_CHAT_MODELS: model, DEARBUILD_CHAT_TASK_MODELS: model + ",gpt-6.3-astra", DEARBUILD_CHAT_TASKS_ENABLED: "1", DEARBUILD_OWNER_CHAT_ENABLED: "1"
  });
  const catalog = await import("../../api/build/route");
  const chat = await import("../../api/build/owner-chat/route");
  const panels = await import("../../api/build/owner-panels/route");
  const setup = await import("../../api/build/pilot-setup/route");
  const worker = await import("../../api/build/chat-relay/route");
  const headers = {
    "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
    "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=fixture"
  };
  const prepare = (input: unknown) => setup.POST(request({ url: origin + "/api/build/pilot-setup", headers, body: JSON.stringify(input) }));
  async function relay(input: unknown, statusOrMode: number | TaskAccess=200, reported?: TaskAccess) {
    const status = typeof statusOrMode === "number" ? statusOrMode : 200;
    const access = typeof statusOrMode === "string" ? statusOrMode : reported;
    const mode: Record<string,string> = access ? { [taskAccessHeader]:access } : {};
    const response = await worker.POST(new Request(origin + "/api/build/chat-relay", {
      method: "POST",
      headers: { ...mode, host: "estio.co", authorization: "Bearer " + secret, "content-type": "application/json" }, body: JSON.stringify(input)
    }));
    assert.equal(response.status, status);
    const settlement = typeof input === "object" && input && "action" in input && input.action === "settle-next";
    assert.equal(response.headers.get(settlementDetailHeader), status === 200 && settlement ? "v1" : null);
    const polling=typeof input === "object" && input && "action" in input && input.action==="poll";
    assert.equal(response.headers.get(reopenHeader), status===200 && polling ? "v1":null);
    return response.json();
  }
  const poll = { action: "poll", planner:true, taskProtocol:2, subagents:true, models: [model, "gpt-6.3-astra"], routes: routeIds };
  const routes = new Map<string, (r: Request) => Promise<Response>>([
    ["GET /api/build", catalog.GET], ["GET /api/build/owner-panels", panels.GET],
    ["POST /api/build/product-memory",(await import("../../api/build/product-memory/route")).POST],
    ["POST /api/build/owner-chat", chat.POST], ["POST /api/build/pilot-setup", setup.POST],
  ]);
  routes.set("POST /api/build/review-note-association",(await import("../../api/build/review-note-association/route")).POST);
  const attempts = { answers: 0, settings: 0 };
  const session=(width:number, dropRule=false, hasTouch=false)=>open(t, {
    width, hasTouch, ownerDashboard: true, search: "?pilot-setup-fixture"+(process.env.DEARBUILD_OWNER_FEEDBACK_ENABLED==="1"?"&feedback-fixture":"")+(process.env.DEARBUILD_OWNER_PAGE_FEATURES_ENABLED==="1"?"&page-features-fixture":"")+(process.env.DEARBUILD_OWNER_PRODUCT_RULES_ENABLED==="1" ? "&rules-fixture" : ""), network: async route => {
      const incoming = route.request(), url = new URL(incoming.url());
      const handler = routes.get(incoming.method() + " " + url.pathname);
      assert.ok(handler, url.pathname);
      const response = await handler(request({ url: origin + url.pathname + url.search, method: incoming.method(),
        headers:{...headers,"x-dearbuild-background":incoming.headers()["x-dearbuild-background"]??null,"x-dearbuild-coverage":incoming.headers()["x-dearbuild-coverage"]??null,"x-dearbuild-roots":incoming.headers()["x-dearbuild-roots"]??null,[taskRecallHeader]:incoming.headers()[taskRecallHeader] ?? null, [importCheckHeader]:incoming.headers()[importCheckHeader] ?? null, [playbookSourcesHeader]:incoming.headers()[playbookSourcesHeader] ?? null,
          "x-dearbuild-routing":incoming.headers()["x-dearbuild-routing"] ?? null,
          "x-dearbuild-work-release":incoming.headers()["x-dearbuild-work-release"] ?? null,
          "x-dearbuild-deployments-v1":incoming.headers()["x-dearbuild-deployments-v1"] ?? null,
          [freshnessHeader]:incoming.headers()[freshnessHeader] ?? null,
          [fullRequestHeader]:incoming.headers()[fullRequestHeader] ?? null,
          "x-dearbuild-thread-settlement":incoming.headers()["x-dearbuild-thread-settlement"] ?? null,
          [reopenHeader]:incoming.headers()[reopenHeader] ?? null,
          "x-dearbuild-settlement-detail":incoming.headers()["x-dearbuild-settlement-detail"] ?? null,
          [chooseProductHeader]:incoming.headers()[chooseProductHeader] ?? null,
          [taskAccessHeader]:incoming.headers()[taskAccessHeader] ?? null,
          [scopeReviewHeader]:incoming.headers()[scopeReviewHeader] ?? null,
          [linkedCommitsHeader]:incoming.headers()[linkedCommitsHeader] ?? null,
          [releaseGapsHeader]:incoming.headers()[releaseGapsHeader] ?? null,
          [handoffReviewHeader]:incoming.headers()[handoffReviewHeader] ?? null,
          [pushPublicationHeader]:incoming.headers()[pushPublicationHeader] ?? null,
          [reviewedEditHeader]:incoming.headers()[reviewedEditHeader] ?? null,
          [inclusionHeader]:incoming.headers()[inclusionHeader] ?? null,
          [relatedWorkHeader]:incoming.headers()[relatedWorkHeader] ?? null,
          [analysisStatusHeader]:incoming.headers()[analysisStatusHeader] ?? null, [activityHeader]:incoming.headers()[activityHeader] ?? null, [releaseReadHeader]:incoming.headers()[releaseReadHeader] ?? null}, body: incoming.postData() }));
      if (dropRule && incoming.postDataJSON()?.action==="approve-rule") {
        dropRule=false;
        assert.equal(response.status,200);
        return route.abort("connectionreset");
      }
      if (filing && incoming.postDataJSON()?.action==="send" && response.status!==409) {
        assert.equal(response.status,200);
        filing.sent.push(incoming.postDataJSON());
        return route.abort("connectionreset");
      }
      if (incoming.postDataJSON()?.action==="save-preferences" && ++attempts.settings===1) {
        assert.equal(response.status,200);
        return route.abort("connectionreset");
      }
      if (incoming.postDataJSON()?.action==="answer-question" && ++attempts.answers===1) {
        assert.equal(response.status,200);
        return route.abort("connectionreset");
      }
      await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
    }
  });
  const reopenRequest = (threadId:string,turnId:string) => chat.POST(request({url:origin + "/api/build/owner-chat",
    headers:{...headers,[releaseReadHeader]:"v3","x-dearbuild-thread-settlement":"v1",[reopenHeader]:"v1"},
    body:JSON.stringify({action:"reopen-thread",threadId,turnId})}));
  const settlementPage = () => chat.POST(request({url:origin + "/api/build/owner-chat",
    headers:{...headers,[releaseReadHeader]:"v3","x-dearbuild-thread-settlement":"v1",[settlementDetailHeader]:"v1"},
    body:JSON.stringify({action:"browse",kind:"settlement",app:"estio",before:null})}));
  const legacySettlement = (threadId:string) => chat.POST(request({url:origin + "/api/build/owner-chat",
    headers:{...headers,[releaseReadHeader]:"v3","x-dearbuild-thread-settlement":"v1"},
    body:JSON.stringify({action:"read", threadId})}));
  const post = (body: unknown, capability?: string, activity?: string, inclusion?: string, scopes?: string, gaps?: string, pushPublication=false) => chat.POST(request({ url: origin + "/api/build/owner-chat",
    headers:{...headers, [pushPublicationHeader]:pushPublication?"v1":null, [releaseGapsHeader]:gaps ?? null, [scopeReviewHeader]:scopes ?? null, [inclusionHeader]:inclusion ?? null, [releaseReadHeader]:capability ?? null, [activityHeader]:activity ?? null}, body: JSON.stringify(body) }));
  return { attempts, session, post, settlementPage, legacySettlement, reopenRequest, relay, poll, model, plannerModel:taskRoutes[defaults.plan][0], secret, prepare };
}

export function trackingTables(sql:(...args:string[])=>unknown){
  for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
    "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history",
    "20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background","20261231203000_dearbuild_outcome_sections"]) sql("-f","prisma/migrations/"+name+"/migration.sql");
}
