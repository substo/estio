import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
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
  assert.match(process.cwd(), /^\/private\/tmp\/dearbuild-build\.[a-zA-Z0-9_]{8}\/src$/);
  for (const file of [".env",".env.local",".env.production",".env.production.local"]) {
    assert.equal(existsSync(file), false);
  }
  assert.ok(existsSync(".next/BUILD_ID"));
  const { db, sql, url } = await buildTestDatabase(t, "/opt/homebrew/opt/postgresql@17/bin");
  for (const migration of ["20261220120000_dearbuild_owner_chat","20261220130000_dearbuild_chat_tasks",
      "20261221140000_dearbuild_task_preferences","20261221170000_dearbuild_chat_input","20261222120000_dearbuild_task_access"]) {
    sql("-f", "prisma/migrations/" + migration + "/migration.sql");
  }

  const secret = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, ["--require","./tests/dearbuild-built/loopback.cjs","node_modules/next/dist/bin/next","start"], {
    stdio: ["ignore","pipe","pipe"],
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      NODE_ENV:"production", NEXT_TELEMETRY_DISABLED:"1", PROCESS_ROLE:"web", PORT:"0",
      DATABASE_URL:url, DIRECT_URL:url, REDIS_URL:"redis://127.0.0.1:1",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:"pk_test_" + Buffer.from("clerk.dearbuild.invalid$").toString("base64"),
      CLERK_SECRET_KEY:"sk_test_synthetic_no_access",
      DEARBUILD_OWNER_LOOKUP_ONLY:"1", DEARBUILD_OWNER_CHAT_ENABLED:"1", DEARBUILD_CHAT_TASKS_ENABLED:"1",
      DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED:"1",
      DEARBUILD_OWNER_PILOT_SETUP_ENABLED:"1", DEARBUILD_OWNER_PRODUCT_RULES_ENABLED:"1",
      DEARBUILD_CHAT_MODELS:"gpt-6.2-sol", DEARBUILD_CHAT_TASK_MODELS:"gpt-6.2-sol,gpt-6.3-astra",
      DEARBUILD_CHAT_RELAY_SECRET:secret,
    }
  });
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 7000);
    try { await exit; } finally { clearTimeout(force); }
  });
  child.stderr.resume();
  const port = await new Promise<number>((resolve,reject) => {
    let output = "";
    const deadline = setTimeout(() => reject(Error("Next did not start")), 30000);
    child.stdout.on("data", data => {
      output = (output + String(data)).slice(-4096);
      const match = output.match(/Fixture listener (\d+)/);
      if (match && output.includes("Ready in")) {
        clearTimeout(deadline);
        resolve(Number(match[1]));
      }
    });
    child.once("error", reject);
    child.once("exit", () => { clearTimeout(deadline); reject(Error("Next exited before readiness")); });
  });
  assert.ok(port > 0);
  // A fixed socket and an explicit Host exercise middleware without public DNS.
  function visit(path:string, host:string, body?:object, extra:Record<string,string> = {}) {
    return new Promise<{status:number; data:string; cache:string|undefined}>((resolve,reject) => {
      const req = request({hostname:"127.0.0.1", port, path, method:body ? "POST":"GET",
        headers:{host,"x-forwarded-host":host,"x-forwarded-proto":"https","x-forwarded-port":"443",
          ...(body ? {"content-type":"application/json"}:{accept:"text/html"}), ...extra},
        signal:AbortSignal.timeout(15000),agent:false}, res => {
        let data = "";
        res.on("data", chunk => data += chunk);
        res.on("error",reject);
        res.on("end", () => resolve({status:res.statusCode!,data,cache:res.headers["cache-control"]}));
      });
      req.on("error",reject);
      req.end(body ? JSON.stringify(body):undefined);
    });
  }

  const site = "estio.co";
  const relay = "/api/build/chat-relay";
  const bearer = {authorization:"Bearer " + secret};
  const poll = {action:"poll",planner:true,taskProtocol:2,models:["gpt-6.3-astra"],routes:["astra-high"]};
  const preflight = {...poll,action:"preflight"};
  const access = {"sec-fetch-site":"same-origin",origin:"https://" + site};
  const listing = await visit("/api/build/owner-chat",site,{action:"list"},access);
  assert.equal(listing.status,403,"anonymous owner lookup");
  assert.match(listing.cache ?? "",/no-store/);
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
  const ticket = {id:"00000000-0000-4000-8000-000000000001",claim:"00000000-0000-4000-8000-000000000002",
    thread:"fixture-thread",run:"fixture-run",action:"check-finish"};
  assert.equal((await visit(relay,site,ticket)).status,404);
  assert.equal((await visit(relay,"substo.com",ticket,bearer)).status,404);
  assert.equal((await visit(relay,site,{...ticket,run:undefined},bearer)).status,400);
  const denied = await visit(relay,site,ticket,bearer);
  assert.equal(denied.status,200);
  assert.match(denied.cache ?? "",/no-store/);
  assert.deepEqual(JSON.parse(denied.data),{receipt:"denied"});
  assert.equal(await db.buildChatRelay.count(),0);
  assert.equal(await db.buildChatTurn.count(),0);
  // Use the Mac poller with a short catalog. Only a task model is online.
  const projectId = "fixture";
  const config = {root,checkout,directory,projectId,tasks:true,fullAccess:true,models};
  let requests = 0;
  const handled = await runChatPoll(config, async tool => {
    if (tool === "t3_project_list") return {projects:[{id:projectId,workspaceRoot:root}],nextCursor:null};
    assert.equal(tool,"orchestrator_capabilities");
    return {features:{appOwnedSubagents:true},providers:[{providerInstanceId:"codex",canRunChildTask:true,models:[
      {id:"gpt-6.3-astra",options:[{id:"reasoningEffort",values:["high"]}]}
    ]}]};
  }, async (payload,accessMode) => {
    assert.equal(++requests,1);
    assert.deepEqual(payload,{...poll,subagents:true,modelCheck:true});
    assert.equal(accessMode,"full-access");
    const response = await visit(relay,site,payload,{...bearer,[taskAccessHeader]:accessMode});
    assert.equal(response.status,200,"planner heartbeat");
    assert.match(response.cache ?? "",/no-store/);
    const assignment: unknown = JSON.parse(response.data);
    assert.equal(assignment,null);
    return assignment;
  }, secret);
  assert.equal(handled,false);
  assert.equal(requests,1);
  const row = await db.buildChatRelay.findFirstOrThrow({where:{projectId:"estio-pilot"}});
  assert.deepEqual(row.models,[]);
  assert.equal(row.taskAccess,"full-access");
  assert.deepEqual(row.routes,["astra-high"]);
  const direct = await visit(relay,site,poll,bearer);
  assert.equal(direct.status,200);
  assert.equal(JSON.parse(direct.data),null);
  const updated = await db.buildChatRelay.findFirstOrThrow({where:{projectId:"estio-pilot"}});
  assert.notEqual(updated.policy,row.policy);
  assert.equal(updated.taskAccess,null);
  assert.deepEqual(updated.routes,row.routes);
  assert.equal(await db.buildChatTurn.count(),0);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
});
