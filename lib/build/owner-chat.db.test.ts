import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { reviewFixture, origin } from "./review-authority.test.fixture";
import { chatSnapshot,releaseReadHeader,taskAccessHeader } from "./owner-chat-api";
import { releaseGuidance } from "./release-preferences";
import { runChatPoll } from "../../scripts/build/owner-chat-bridge";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Ask AI with private PostgreSQL, actual handlers and a local T3 protocol fixture", { skip: !bin }, async t => {
  const { request, sql, db } = await reviewFixture(t, bin!);
  sql("-f", "prisma/migrations/20261220120000_dearbuild_owner_chat/migration.sql");
  sql("-f", "prisma/migrations/20261226140000_dearbuild_mac_reader/migration.sql");
  sql("-f", "prisma/migrations/20261220130000_dearbuild_chat_tasks/migration.sql");
  sql("-c", `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER')`);
  const model = "gpt-6.3-astra", secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_PILOT_SETUP_ENABLED: "1",
    DEARBUILD_CHAT_RELAY_SECRET: secret, DEARBUILD_CHAT_MODELS: model, DEARBUILD_OWNER_CHAT_ENABLED: "0"
  });
  const { POST } = await import("../../app/api/build/owner-chat/route");
  const { POST: worker } = await import("../../app/api/build/chat-relay/route");
  const { POST: setup } = await import("../../app/api/build/pilot-setup/route");
  const req = (input: unknown, path = "owner-chat") => request({
    url: origin + "/api/build/" + path, body: JSON.stringify(input),
    headers: {
      "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "x-forwarded-port": "443", "x-studio-tenant": null, cookie: "__session=fixture"
    }
  });
  const relayRequest = (input: unknown, key = secret) => new Request(origin + "/api/build/chat-relay", {
    method: "POST",
    headers: { host: "estio.co", "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(input)
  });
  async function relay(input: unknown) {
    const response = await worker(relayRequest(input));
    assert.equal(response.status, 200);
    return response.json();
  }
  async function query(input: unknown) {
    const res = await POST(req(input));
    assert.equal(res.status, 200);
    return chatSnapshot.parse(await res.json());
  }
  const poll = { action: "poll", models: [model] }, list = { action: "list" };
  assert.equal((await POST(req(list))).status, 404);
  assert.equal((await worker(relayRequest(poll))).status, 404);
  const probe = { action:"preflight", planner:true, taskProtocol:2, models:[model], routes:["sol-low"] };
  assert.equal((await worker(relayRequest(probe))).status,404);
  process.env.DEARBUILD_OWNER_CHAT_ENABLED = "1";
  assert.equal((await worker(relayRequest(probe,"bad"))).status,404);
  for (const bad of [{taskProtocol:1},{planner:false},{claim:randomUUID()},{question:"private"},{routes:["unknown"]}])
    assert.equal((await worker(relayRequest({...probe,...bad}))).status,400);
  assert.equal((await worker(relayRequest(probe))).status,409);
  sql("-f","prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql");
  assert.equal((await worker(relayRequest(probe))).status,409);
  sql("-f","prisma/migrations/20261222120000_dearbuild_task_access/migration.sql");
  sql("-f","prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql");
  const idle = await relay(probe);
  assert.deepEqual(await relay({...probe,modelCheck:true}),{...idle,modelCheck:true});
  assert.deepEqual(await relay({...probe,modelCheck:true,lateReceipt:true}),{...idle,modelCheck:true,lateReceipt:true});
  assert.deepEqual(await relay({...probe,modelCheck:true,lateReceipt:true,completedRead:true}),{...idle,modelCheck:true,lateReceipt:true,completedRead:true});
  assert.deepEqual(idle, {buildId:idle.buildId, taskProtocol:2,supportsAskInput:true,taskEvidenceVersion:2,models:[model],routes:[],queued:0,sending:0,expired:0});
  assert.equal(await db.buildChatRelay.count(),0);
  for (const [action, access, key, status] of [
    [poll, "full-access", "bad", 404],
    [poll, "full-access, approval-required", secret, 400],
    [probe, "full-access", secret, 400]
  ] as const) {
    const invalid = relayRequest(action,key);
    invalid.headers.set(taskAccessHeader,access);
    assert.equal((await worker(invalid)).status,status);
  }
  assert.equal(await db.buildChatRelay.count(),0);
  assert.equal((await worker(relayRequest(poll, "bad"))).status, 404);
  assert.equal((await POST(req({ ...list, projectId: "outside" }))).status, 400);
  assert.equal((await query(list)).online, false);
  const catalog = await (await setup(req({ action: "preview" }, "pilot-setup"))).json();
  assert.ok(catalog.digest);
  assert.equal((await setup(req({ action: "confirm-features", digest: catalog.digest }, "pilot-setup"))).status, 200);
  const feature = catalog.features.find((f: { name: string }) => f.name === "Import video");
  const threadId = randomUUID(), turnId = randomUUID(), question = "What happens if I paste a URL twice?";
  const send = { action: "send", threadId, turnId, question, app: "estio", model, previous: null, product: { id: feature.id, revision: 1 } };
  assert.equal((await POST(req(send))).status, 409);
  assert.equal(await relay(poll), null);
  assert.equal((await query(list)).online, true);
  assert.equal((await POST(req({ ...send, model: "unapproved" }))).status, 409);
  assert.equal((await POST(req({ ...send, product: { id: feature.id, revision: 2 } }))).status, 409);
  const first = await query(send);
  assert.equal(first.thread?.turns[0].status, "queued");
  const snapshot = async () => ({ device:await db.buildChatRelay.findMany(), turns:await db.buildChatTurn.findMany() });
  const queued = await snapshot();
  sql("-c", `UPDATE "BuildChatTurn" SET created=now()-interval '3 minutes'`);
  const aged = await snapshot();
  assert.deepEqual(await relay(probe), {...idle,expired:1});
  assert.deepEqual(await snapshot(),aged);
  await db.buildChatTurn.updateMany({data:{created:queued.turns[0].created}});
  assert.deepEqual(await relay(probe), {...idle,queued:1});
  assert.deepEqual(await snapshot(),queued);
  assert.equal((await query(send)).thread?.turns.length, 1);
  assert.equal((await POST(req({ ...send, question: "changed" }))).status, 409);
  const dir = realpathSync(mkdtempSync("/tmp/ask-ai-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = dir + "/root", checkout = dir + "/tree", projectId = "test-t3-project";
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", root);
  git("-C", root, "remote", "add", "origin", "https://github.com/substo/estio.git");
  git("-C", root, "-c", "user.name=fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "fixture");
  git("-C", root, "worktree", "add", "-b", "build/ask-test", checkout);
  const config = { root, checkout, directory: dir, projectId, models: [model] };
  const remote = "local-t3", prompts: string[] = [];
  const oversized = " ".repeat(65537);
  const padded = (request:Request, data:unknown, padding:string) => new Request(request.url,{
    method:"POST",headers:request.headers,body:JSON.stringify(data)+padding,
  });
  assert.equal((await worker(padded(relayRequest(probe),probe,oversized))).status,400);
  assert.equal((await POST(padded(req(list),list,oversized))).status,400);
  const large = "Answer 1 " + "資料".repeat(15000) + "📱 Done.";
  let reads = 0;
  let run: string | null = null, opens = 0, mismatch = false;
  async function call(tool: string, args: Record<string, unknown>) {
    const thread = {
      threadId: remote, projectId, providerInstanceId: "codex", model, runtimeMode: "approval-required",
      interactionMode: "plan", parentThreadId: null, settled: false, snoozed: false, latestRunId: run,
      status: run ? "completed" : "idle", itemCount: prompts.length * 2, runCount: prompts.length,
      archived: false, activeRunId: null, pendingRequestCount: 0, worktreePath: checkout, branch: "build/ask-test"
    };
    switch (tool) {
      case "t3_project_list": return { projects: [{ id: projectId, workspaceRoot: root }], nextCursor: null };
      case "orchestrator_capabilities": return { providers: [{ providerInstanceId: "codex", models: [{ id: model, options:[{id:"reasoningEffort",values:["low","high"]}] }] }] };
      case "t3_thread_launch":
        opens++; assert.equal(args.message, undefined); assert.equal(args.runtimeMode, "approval-required");
        assert.equal(args.interactionMode, "plan");
        assert.deepEqual(args.modelSelection,{instanceId:"codex",model,options:{reasoningEffort:"high"}});
        return { projectId, threadId: remote, runId: null, modelSelection: args.modelSelection };
      case "t3_thread_configure":
        assert.deepEqual(args,{threadId:remote});
        assert.equal(prompts.length,0);
        return {...thread,modelSelection:{instanceId:"codex",model,options:{reasoningEffort:"high"}}};
      case "t3_thread_list": return { threads: [{ ...thread, projectId: mismatch ? "wrong" : projectId }], nextCursor: null };
      case "t3_thread_read": {
        const first = prompts.length === 1;
        const paged = first && args.maxCharsPerItem === 20000;
        const next = args.itemId !== undefined;
        if (next) {
          assert.equal(args.itemId,"answer-one");
          assert.equal(args.textOffset,20000);
          if (++reads === 1) throw Error("T3 read interrupted");
        }
        return {
        thread, recentRuns: run ? [{ runId: run, model, providerInstanceId: "codex", status: "completed" }] : [],
        items: run ? [{
          type: prompts.length === 1 ? "proposed_plan" : "assistant_message",
          runId: run, sourceThreadId: remote, visibility: "local", itemId:"answer-one", updatedAt:"2026-12-22T00:00:00.000Z",
          text:paged ? (next ? large.slice(20000) : large.slice(0,20000)) : "Answer " + prompts.length,
          status:"completed",textTruncated:paged && !next,nextTextOffset:paged && !next ? 20000 : null, position: prompts.length * 2
        }, ...next ? [] : [{
          type: "assistant_message", runId: run, sourceThreadId: remote, visibility: "local", text: "I’ll investigate.",
          status: "completed", textTruncated: false, position: prompts.length * 2 - 1
        }, {
          type: "proposed_plan", runId: run, sourceThreadId: "another-thread", visibility: "local", text: "Unrelated plan",
          status: "completed", textTruncated: false, position: prompts.length * 2 + 1
        }]] : []
        };
      }
      case "t3_thread_send":
        assert.equal(args.threadId, remote);
        prompts.push(String(args.message)); run = randomUUID();
        return { threadId: remote, runId: run, delivery: "started" };
      case "t3_thread_wait": return { runId: run, status: "completed", timedOut: false };
      default: throw new Error("Unexpected call");
    }
  }
  const read = { action: "read", threadId };
  let lost = true;
  // The provider accepted this run before the first heartbeat was lost.
  // Recovery must not request another prompt, even for an Ask-only chat.
  // Even a Full access Mac must launch Ask only as a supervised plan.
  await assert.rejects(runChatPoll({...config,fullAccess:true}, async(tool,args) => {
    if(tool==="t3_thread_wait") return {timedOut:true,runId:run,status:"running"};
    return call(tool,args);
  }, async input => {
    if(input.action==="heartbeat") {
      await relay(input);
      throw Error("lost heartbeat");
    }
    return relay(input);
  },secret),/lost heartbeat/);
  const inFlight = await snapshot();
  assert.deepEqual(await relay(probe), {...idle,sending:1});
  assert.deepEqual(await snapshot(),inFlight);
  assert.equal((await query(read)).thread?.turns[0].status,"sending");
  await assert.rejects(runChatPoll(config,call,relay,secret),/T3 read interrupted/);
  assert.deepEqual(await snapshot(),inFlight);
  assert.equal(prompts.length,1);
  assert.equal(existsSync(dir+"/active-chat.json"),true);
  assert.equal(readFileSync(dir+"/active-chat.json","utf8").includes("資料"),false);
  await assert.rejects(runChatPoll(config,async tool => {
    assert.equal(tool,"t3_project_list");
    throw Error("T3 still offline");
  },relay,secret),/still offline/);
  assert.deepEqual(await snapshot(),inFlight);
  await runChatPoll(config, call, async input => {
    assert.ok(input.action==="resume" || input.action==="finish");
    if (input.action === "finish") {
      assert.ok(Buffer.byteLength(JSON.stringify(input)) > 65536);
      assert.equal((await worker(padded(relayRequest(input),input,oversized.repeat(4)))).status,400);
      assert.equal((await worker(relayRequest({...input,answer:"a".repeat(32001)}))).status,400);
    }
    const result = await relay(input);
    if (input.action === "finish" && lost) { lost = false; throw new Error("lost acknowledgement"); }
    return result;
  },secret);
  assert.equal((await query(read)).thread?.turns[0].answer, large);
  assert.equal(reads,2);
  assert.equal(prompts.length,1);
  assert.equal(existsSync(dir+"/active-chat.json"),false);
  assert.ok(prompts[0].endsWith(question));
  assert.match(prompts[0], /Import video/);
  assert.match(prompts[0], /one consistent breadcrumb on every Studio page in Estio and Substo/);
  assert.ok(!prompts[0].includes(releaseGuidance));
  const follow = { ...send, question: "Please explain deployment safety.", previous: turnId, product: null, turnId: randomUUID() };
  await query(follow);
  assert.equal((await POST(req({ ...follow, previous: null }))).status, 409);
  assert.equal((await query(follow)).thread?.turns.length, 2);
  const checkpoint = dir + "/pending-chat-finish.json";
  let attempts = 0, responses = 0, offered = false;
  const questionId = "private-phone-choice";
  let followChecks=0;
  const waitingCall = async (tool:string,args:Record<string,unknown>)=>{
    if(tool==="t3_thread_configure") {
      assert.deepEqual(args,{threadId:remote});
      assert.equal(prompts.length,1);
      followChecks++;
      return {threadId:remote,interactionMode:"plan",runtimeMode:"approval-required",
        modelSelection:{instanceId:"codex",model,options:{reasoningEffort:"high"}}};
    }
    if(tool==="t3_thread_wait" && !responses) return {timedOut:true,status:"waiting",runId:run};
    if(tool==="t3_thread_read" && prompts.length===2 && !responses) {
      const current = await call(tool,args) as {thread:object};
      return {thread:{...current.thread,status:"waiting",activeRunId:run,pendingRequestCount:1,
        pendingQuestionRequestIds:[questionId]}};
    }
    if(tool==="t3_pending_request") {
      assert.equal(args.threadId,remote);
      assert.equal(args.requestId,questionId);
      if (args.action==="read") return {requestId:questionId,questions:[{
        header:"Focus",id:"private-field",question:"Which part?",allowCustomAnswer:false,
        options:[{label:"Import video",description:"",value:"private-value"}],
      }]};
      assert.equal(args.action,"respond");
      assert.deepEqual(args.answers,{"private-field":"private-value"});
      assert.equal(++responses,1);
      return {sequence:3};
    }
    return call(tool,args);
  };
  await assert.rejects(runChatPoll({...config,chatModels:["gpt-6.2-sol"],tasks:true,taskModels:[model],astraInput:true},waitingCall,async input => {
    if(input.action==="poll") assert.equal(input.astraInput,true);
    if(input.action==="heartbeat"){
      assert.ok(input.inquiry);
      assert.doesNotMatch(JSON.stringify(input),/private-/);
      const ack=await relay(input);
      if (!offered) {
        offered=true;
        const answer=req({action:"answer-question",threadId,turnId:follow.turnId,ref:input.inquiry.ref,answers:[[0]]});
        answer.headers.set(releaseReadHeader,"v2");
        const response=await POST(answer);
        assert.equal(response.status,200);
        const snapshot=chatSnapshot.parse(await response.json());
        const current=snapshot.thread?.turns.at(-1);
        assert.equal(current?.askInput?.inquiry?.status,"queued");
        assert.equal(current?.workflow,undefined);
        assert.doesNotMatch(JSON.stringify(snapshot),/pendingReply|private-field|private-value/);
      }
      return ack;
    }
    if (input.action !== "finish") {
      assert.notEqual(input.action,"stop");
      return relay(input);
    }
    if (++attempts === 2) await relay(input);
    throw Error("interrupted");
  },secret),/interrupted/);
  assert.equal(attempts,2);
  assert.equal(followChecks,2);
  assert.equal(responses,1);
  assert.equal(prompts.length,2);
  assert.equal(prompts[1].split(releaseGuidance).length,2);
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:follow.turnId}})).askInput,null);
  assert.equal(readFileSync(checkpoint,"utf8").includes("Answer 2"),false);
  const noCall = async () => { throw Error("Unexpected T3 call during receipt recovery"); };
  await assert.rejects(runChatPoll({...config,projectId:"another-project"},noCall,relay,secret));
  assert.equal(await runChatPoll(config,noCall,async input => {
    assert.equal(input.action,"finish");
    return relay(input);
  },secret),true);
  assert.equal(existsSync(checkpoint),false);
  assert.equal(opens, 1);
  assert.equal(prompts.length, 2);
  assert.equal((await query(read)).thread?.turns[1].answer, "Answer 2");
  assert.equal((await POST(req({ ...follow, turnId: randomUUID() }))).status, 409);
  await query({ ...follow, previous: follow.turnId, turnId: randomUUID() });
  mismatch = true;
  await assert.rejects(runChatPoll(config, call, relay));
  assert.equal(prompts.length, 2);
  assert.equal((await query(read)).thread?.turns[2].status, "blocked");
  await query({ ...send, threadId: randomUUID(), turnId: randomUUID() });
  const claims = await Promise.all([relay(poll), relay(poll)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const { id, claim } = claims.find(Boolean);
  assert.ok(!JSON.stringify(claims).includes(question));
  const release = { action: "release", id, claim, thread: "other" };
  assert.equal((await worker(relayRequest({ ...release, claim: randomUUID() }))).status, 409);
  assert.equal((await worker(relayRequest({ ...release, thread: remote }))).status, 409);
  const resume = {...release, action:"resume"};
  const check = {...release, action:"check-finish", run:"original-run"};
  const denied = {receipt:"denied"};
  assert.deepEqual(await relay(check),denied);
  assert.equal((await worker(relayRequest({...check,answer:"not metadata"}))).status,400);
  assert.equal((await worker(relayRequest(check,"wrong"))).status,404);
  assert.deepEqual(await relay(resume),{ok:false});
  await relay(release);
  assert.equal((await worker(relayRequest(release))).status, 409);
  // Even before the first heartbeat or an acknowledged run, releasing a
  // prompt permanently removes this turn from reservation recovery.
  await db.$executeRaw`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '3 minutes' WHERE id=${id}::uuid`;
  const original = await db.buildChatTurn.findUniqueOrThrow({where:{id}});
  assert.equal(original.t3Run,null);
  assert.equal(original.t3Thread,release.thread);
  assert.equal(await relay(poll),null);
  assert.deepEqual(await db.buildChatTurn.findUniqueOrThrow({where:{id}}),original);
  assert.deepEqual(await relay(check),{receipt:"wait"});
  assert.deepEqual(await relay({...check,claim:randomUUID()}),denied);
  assert.deepEqual(await relay({...check,thread:remote}),denied);
  assert.deepEqual(await relay({...resume,claim:randomUUID()}),{ok:false});
  assert.deepEqual(await relay({...resume,thread:remote}),{ok:false});
  assert.deepEqual(await relay(resume),{ok:true});
  assert.deepEqual(await db.buildChatTurn.findUnique({where:{id}}),original);
  sql("-c", `UPDATE "BuildChatTurn" SET updated=now()-interval '16 minutes' WHERE id='${id}'`);
  assert.deepEqual(await relay(resume),{ok:false});
  // Adding a run ID cannot turn an ordinary Ask only chat into a task.
  assert.deepEqual(await relay({...resume,run:check.run}),{ok:false});
  const expired = await db.buildChatTurn.findUniqueOrThrow({where:{id}});
  assert.equal(await relay(poll),null);
  assert.deepEqual(await relay(check),{receipt:"ready"});
  assert.equal((await worker(relayRequest({action:"heartbeat",id,claim,waiting:true}))).status,409);
  assert.deepEqual(await db.buildChatTurn.findUnique({where:{id}}),expired);
  assert.deepEqual(await relay(resume),{ok:false});
  sql("-c", `UPDATE "BuildChatTurn" SET updated=now() WHERE id='${id}'`);
  const offer={action:"heartbeat",id,claim,waiting:true,inquiry:{ref:"a".repeat(64),fields:[
    {title:"Scope",question:"Which screen?",multiple:false,custom:true,options:[]},
  ]}};
  const reply=async(ref:string,conversation=original.threadId)=>{
    const payload=req({action:"answer-question",threadId:conversation,turnId:id,ref,answers:["Library"]});
    payload.headers.set(releaseReadHeader,"v2");
    return (await POST(payload)).status;
  };
  await relay(offer);
  assert.equal(await reply(offer.inquiry.ref,threadId),409);
  assert.equal(await reply(offer.inquiry.ref),200);
  const changed={...offer,inquiry:{...offer.inquiry,ref:"c".repeat(64)}};
  assert.deepEqual(await relay(changed),{ok:true});
  assert.equal(await reply(offer.inquiry.ref),409);
  assert.equal(await reply(changed.inquiry.ref),200);
  sql("-c", `UPDATE "BuildChatTurn" SET updated=now()-interval '46 seconds' WHERE id='${id}'`);
  assert.equal(await reply(changed.inquiry.ref),409);
  assert.deepEqual(await relay(changed),{ok:true});
  assert.equal(await reply(changed.inquiry.ref),200);
  sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
  assert.deepEqual(await relay(check),denied);
  assert.equal(await reply(changed.inquiry.ref),403);
  assert.equal((await worker(relayRequest(changed))).status,409);
  await relay({action:"stop",id,claim});
  assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id}})).askInput,null);
  assert.deepEqual(await relay(resume),{ok:false});
  assert.equal((await POST(req(read))).status, 403);
  assert.equal((await worker(relayRequest({ action: "finish", id, claim, thread: "other", run: "r", answer: "late" }))).status, 409);
  assert.equal(await db.buildJob.count(), 0);
  assert.equal(await db.buildTalk.count(), 0);
});
