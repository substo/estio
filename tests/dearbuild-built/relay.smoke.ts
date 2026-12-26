import { builtListener, requireBuildArchive } from "./listener.fixture";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { routeIds } from "../../lib/build/chat-task";
import { taskAccessHeader } from "../../lib/build/owner-chat-api";
import { checkRelay } from "../../scripts/build/chat-preflight";
import { taskRepo } from "../../scripts/build/chat-task-repo.test.fixture";
import { runChatPoll } from "../../scripts/build/owner-chat-bridge";
import { buildTestDatabase } from "../../lib/build/test-postgres";

// Run only in the temporary archive made by the build rehearsal. Never
// accept a listener, database URL, credential or a checkout from the caller.
test("Built Estio accepts the planner heartbeat and keeps the owner workspace private", async t => {
  requireBuildArchive();
  const { db, sql, url } = await buildTestDatabase(t, "/opt/homebrew/opt/postgresql@17/bin");
  for (const migration of ["20261220120000_dearbuild_owner_chat","20261226140000_dearbuild_mac_reader","20261220130000_dearbuild_chat_tasks",
      "20261221140000_dearbuild_task_preferences","20261221170000_dearbuild_chat_input","20261222120000_dearbuild_task_access","20261223040000_dearbuild_thread_settlement"]) {
    sql("-f", "prisma/migrations/" + migration + "/migration.sql");
  }

  const secret = randomBytes(32).toString("hex");
  const visit = await builtListener(t,url,secret,true);
  const site = "estio.co";
  const relay = "/api/build/chat-relay";
  const bearer = {authorization:"Bearer " + secret};
  const poll = {action:"poll",planner:true,taskProtocol:2,models:["gpt-6.3-astra"],routes:["astra-high"]};
  const preflight = {...poll,action:"preflight"};
  const access = {"sec-fetch-site":"same-origin",origin:"https://" + site};
  const listing = await visit("/api/build/owner-chat",site,{action:"list"},access);
  assert.equal(listing.status,403,"anonymous owner lookup");
  assert.match(listing.cache ?? "",/no-store/);
  const closed = await visit("/api/build/owner-chat",site,
    {action:"browse",kind:"settlement",app:null,before:null},
    {...access,"x-dearbuild-release-read":"v3","x-dearbuild-thread-settlement":"v1","x-dearbuild-settlement-detail":"v1"});
  assert.equal(closed.status,403,"anonymous settlement list");
  assert.match(closed.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(closed.data),{error:"Ask AI unavailable"});
  // The new client capability cannot grant a read or a task revision.
  const scopes={...access,"x-dearbuild-release-read":"v3","x-dearbuild-scope-review":"v1"};
  for (const body of [{action:"read",threadId:"00000000-0000-4000-8000-000000000001"},
    {action:"send",task:{stage:"plan",scopeReview:"a".repeat(64)}}]) {
    const reply=await visit("/api/build/owner-chat",site,body,scopes);
    assert.equal(reply.status,403,"anonymous scope review");
    assert.match(reply.cache ?? "",/no-store/);
    assert.deepEqual(JSON.parse(reply.data),{error:"Ask AI unavailable"});
  }
  assert.equal(await db.buildChatTurn.count(),0);
  const graphUrl = "/api/build/owner-panels?view=architecture";
  const navigation = await visit(graphUrl,site);
  assert.equal(navigation.status,307,"anonymous HTML navigation redirects to sign in");
  assert.doesNotMatch(navigation.data,/architecture-source|library-import-form/);
  const graph = await visit(graphUrl,site,undefined,{...access,accept:"*/*"});
  assert.equal(graph.status,403,"anonymous source graph");
  assert.match(graph.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(graph.data), {error:"Forbidden"});
  // Requesting Library evidence never grants access to the owner's Home panel.
  const panel = await visit("/api/build/owner-panels?view=home", site, undefined,
    {...access, accept:"*/*", "x-dearbuild-library-read":"v1"});
  assert.equal(panel.status, 403, "anonymous owner Home");
  assert.match(panel.cache ?? "", /no-store/);
  assert.deepEqual(JSON.parse(panel.data), {error:"Forbidden"});
  // Enable the optional editor in this isolated listener only. An anonymous
  // request must stop before parsing any draft or returning project evidence.
  const book = await visit("/api/build/owner-panels?view=playbook",site,undefined,
    {...access,accept:"*/*","x-dearbuild-playbook-sources":"v1"});
  assert.equal(book.status,403,"anonymous Playbook sources");
  assert.match(book.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(book.data),{error:"Forbidden"});
  for (const action of ["review-rule","approve-rule","check-rule"]) {
    const rule = await visit("/api/build/pilot-setup",site,{action},access);
    assert.equal(rule.status,403,"anonymous " + action);
    assert.match(rule.cache ?? "",/no-store/);
    assert.deepEqual(JSON.parse(rule.data),{error:"Forbidden"});
  }
  assert.equal(await db.buildMemoryEvent.count(),0);
  const page = await visit("/dearbuild",site);
  assert.ok([302,303,307,404].includes(page.status), "anonymous dashboard status " + page.status);
  assert.doesNotMatch(page.data,/Approve plan and models|Recent chats/);
  assert.equal((await visit("/dearbuild","substo.com")).status,404);
  assert.equal((await visit("/api/build/review",site,{},access)).status,404);
  assert.equal((await visit(relay,site,poll)).status,404);
  assert.equal((await visit(relay,"substo.com",poll,bearer)).status,404);
  assert.equal((await visit(relay,site,poll,{...bearer,...access})).status,404);
  assert.equal((await visit(relay,site,{...poll,planner:undefined},bearer)).status,409);
  assert.equal((await visit(relay,site,preflight)).status,404);
  assert.equal((await visit(relay,site,preflight,{...bearer,cookie:"fixture"})).status,404);
  // Node fetch sends */*. An HTML navigation triggers the Clerk development handshake.
  const version = await visit("/api/version",site,undefined,{accept:"*/*"});
  assert.equal(version.status,200);
  const buildId = readFileSync(".next/BUILD_ID","utf8").trim();
  assert.equal(JSON.parse(version.data).buildId,buildId);
  const ordinary = await visit("/api/version",site,undefined,{
    accept:"*/*", "cache-control":"no-store", "x-estio-review-check":"closed.invalid",
  });
  assert.equal(ordinary.status,200);
  assert.match(ordinary.cache ?? "",/no-store/);
  const body = JSON.parse(ordinary.data);
  assert.deepEqual(body,{buildId,checkedAt:new Date(body.checkedAt).toISOString()});
  const readiness = await visit(relay,site,preflight,bearer);
  assert.equal(readiness.status,200);
  assert.match(readiness.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(readiness.data),{
    buildId,taskProtocol:2,supportsAskInput:true,taskEvidenceVersion:2,models:[],routes:["astra-high"],queued:0,sending:0,expired:0,
  });
  const { root, checkout, directory } = taskRepo(t);
  // The new Mac must negotiate recovery capabilities with this exact web build.
  const models = ["gpt-6.2-sol","gpt-6.3-astra"];
  const negotiated = await checkRelay(buildId,directory,[models[0]],models,
    {models,choices:routeIds},async () => JSON.parse(version.data).buildId,async input => {
      const reply = await visit(relay,site,input,bearer);
      assert.equal(reply.status,200);
      assert.match(reply.cache ?? "",/no-store/);
      return JSON.parse(reply.data);
    });
  assert.deepEqual(negotiated,{
    ...JSON.parse(readiness.data),models:[models[0]],routes:routeIds,modelCheck:true,lateReceipt:true,completedRead:true,
  });
  const high = await checkRelay(buildId,directory,[models[0]],models,
    {models,choices:routeIds,astraInput:true},async()=>buildId,async input=>{
      assert.equal(input.astraInput,true);
      const response=await visit(relay,site,input,bearer);
      assert.equal(response.status,200);
      return JSON.parse(response.data);
    });
  assert.deepEqual(high,{...negotiated,models});
  const ticket = {id:"00000000-0000-4000-8000-000000000001",claim:"00000000-0000-4000-8000-000000000002",
    thread:"fixture-thread",run:"fixture-run",action:"check-finish"};
  const reopen={action:"reopen-thread",threadId:ticket.id,turnId:ticket.claim};
  assert.equal((await visit("/api/build/owner-chat",site,reopen,{...scopes,
    "x-dearbuild-thread-settlement":"v1","x-dearbuild-reopen-thread":"v1"})).status,403);
  const authorization={action:"reopen-check",id:ticket.id,claim:ticket.claim,conversation:ticket.id};
  assert.equal((await visit(relay,site,authorization)).status,404);
  assert.equal((await visit(relay,site,authorization,bearer)).status,409);
  assert.equal((await visit(relay,site,{action:"settle-next",allowReopen:true},bearer)).data,"null");
  assert.equal((await visit(relay,site,ticket)).status,404);
  assert.equal((await visit(relay,"substo.com",ticket,bearer)).status,404);
  assert.equal((await visit(relay,site,{...ticket,run:undefined},bearer)).status,400);
  const denied = await visit(relay,site,ticket,bearer);
  assert.equal(denied.status,200);
  assert.match(denied.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(denied.data),{receipt:"denied"});
  assert.equal(await db.buildChatRelay.count(),0);
  assert.equal(await db.buildChatTurn.count(),0);
  // Without mutual opt-in the short catalog offers only a task model.
  const projectId = "fixture";
  const config = {root,checkout,directory,projectId,tasks:true,fullAccess:true,models};
  let requests = 0;
  const heartbeat = async (astraInput:boolean)=>runChatPoll({...config,astraInput,chatModels:[models[0]]}, async tool => {
    if (tool === "t3_project_list") return {projects:[{id:projectId,workspaceRoot:root}],nextCursor:null};
    assert.equal(tool,"orchestrator_capabilities");
    return {features:{appOwnedSubagents:true},providers:[{providerInstanceId:"codex",canRunChildTask:true,models:[
      {id:"gpt-6.3-astra",options:[{id:"reasoningEffort",values:["high"]}]}
    ]}]};
  }, async (payload,accessMode) => {
    requests++;
    assert.deepEqual(payload,{...poll,subagents:true,modelCheck:true,...(astraInput ? {astraInput:true} : {})});
    assert.equal(accessMode,"full-access");
    const response = await visit(relay,site,payload,{...bearer,[taskAccessHeader]:accessMode});
    assert.equal(response.status,200,"planner heartbeat");
    assert.match(response.cache ?? "",/no-store/);
    const assignment: unknown = JSON.parse(response.data);
    assert.equal(assignment,null);
    return assignment;
  }, secret);
  assert.equal(await heartbeat(false),false);
  assert.equal(requests,1);
  const row = await db.buildChatRelay.findFirstOrThrow({where:{projectId:"estio-pilot"}});
  assert.deepEqual(row.models,[]);
  assert.equal(row.taskAccess,"full-access");
  assert.deepEqual(row.routes,["astra-high"]);
  assert.equal(await heartbeat(true),false);
  assert.equal(requests,2);
  const extended=await db.buildChatRelay.findFirstOrThrow({where:{projectId:"estio-pilot"}});
  assert.deepEqual(extended.models,[models[1]]);
  assert.deepEqual(extended.routes,row.routes);
  const direct = await visit(relay,site,poll,bearer);
  assert.equal(direct.status,200);
  assert.equal(JSON.parse(direct.data),null);
  const updated = await db.buildChatRelay.findFirstOrThrow({where:{projectId:"estio-pilot"}});
  assert.notEqual(updated.policy,row.policy);
  assert.equal(updated.taskAccess,null);
  assert.deepEqual(updated.models,[]);
  assert.deepEqual(updated.routes,row.routes);
  assert.equal(await db.buildChatTurn.count(),0);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
});
