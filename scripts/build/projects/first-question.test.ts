import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import test, { type TestContext } from "node:test";
import { startProjectQuestion, type FirstQuestion } from "./first-question";
import { privateLedger } from "../../../lib/build/first-question-ledger.test.fixture";
import { firstQuestionLedger } from "../first-question-ledger";
import { projectQuestionContext, questionContext } from "./question-context";

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(tmpdir() + "/question-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
  const repository = "github.com/example/videos";
  git("init");
  git("remote", "add", "origin", "https://" + repository + ".git");
  git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-m", "root");
  const revision = git("rev-parse", "HEAD");
  const input: FirstQuestion = {
    checkout: { project: "project-" + randomUUID(), repository, revision, harness: "external" },
    feature: randomUUID(), version: 1, question: "Keep both?\nWhat about the notes?",
    model: "fixture", provider: "local",
  };
  const thread = { cwd: root, id: randomUUID(), ephemeral: true, status: { type: "idle" }, turns: [], canAcceptDirectInput: true };
  const start = { thread, cwd: root, model: input.model, modelProvider: input.provider, approvalPolicy: "on-request",
    sandbox: { type: "readOnly", networkAccess: false } };
  const tools: Record<string, object> = { dearbuild_read_guidance: {} };
  const guidance = { feature: input.feature, version: 1, number: 7, status: "current",
    decision: { rule: "Keep one", reason: "Save time", source: "Interview" } };
  const calls: string[] = [];
  const { directory, ledger, generation } = privateLedger(t);
  const approval = { root, input: structuredClone(input), generation, approval:randomUUID(), reservation:randomUUID(),
    expires:Date.now()+60000 };
  const revoke = new AbortController();
  const host = {
    root, ledger, current: () => approval, revoked:revoke.signal,
    rpc: async (method: string, params: object): Promise<unknown> => {
      calls.push(method);
      if (method === "thread/start") return start;
      if (method === "thread/read") return { thread };
      if (method === "mcpServerStatus/list") return { data: [{ name: "dearbuild", tools }] };
      if (method === "mcpServer/tool/call") {
        const {event, checkout} = (params as { arguments: { event: string; checkout: object } }).arguments;
        return { structuredContent: { event, checkout, guidance, operation: "read-guidance", version: 1 } };
      }
      if (method === "turn/start") throw Error("Lost reply");
      throw Error("Unexpected request");
    },
  };
  return { host, calls, input, start, tools, guidance, git, thread, directory, approval, revoke };
}

test("a lost first turn reply consumes the request once and retains its thread ID", async t => {
  const {host, calls, input, thread, directory, approval} = fixture(t);
  assert.deepEqual(await startProjectQuestion(host, input), {status:"uncertain", threadId:thread.id});
  const restarted = {...host,ledger:firstQuestionLedger(directory)};
  thread.id = randomUUID();
  const saved = approval.reservation;
  approval.reservation = randomUUID();
  assert.deepEqual(await startProjectQuestion(restarted, input), {status:"withheld"});
  approval.reservation = saved;
  approval.approval = randomUUID();
  assert.deepEqual(await startProjectQuestion(restarted, input), {status:"withheld"});
  assert.equal(calls.filter(method => method === "turn/start").length, 1);
});

test("the owner authorization must be current at handoff", async t => {
  const {host, input, approval, calls, revoke} = fixture(t);
  approval.expires = Date.now()-1;
  assert.deepEqual(await startProjectQuestion(host, input), {status:"withheld"});
  approval.expires = Date.now()+60000;
  assert.deepEqual(await startProjectQuestion(host, {...input,question:"Something else"}), {status:"withheld"});
  assert.equal(calls.length, 0);
  const stopped = await startProjectQuestion({...host,rpc:async (method,params)=>{
    const reply = await host.rpc(method,params);
    if (method === "thread/read") revoke.abort();
    return reply;
  }}, input);
  assert.deepEqual(stopped,{status:"withheld"});
  assert.equal(calls.filter(m=>m==="mcpServer/tool/call").length,1);
  assert.ok(!calls.includes("turn/start"));
});

test("do not disclose the question or approved rule to another host configuration", async t => {
  const {host, calls, input, start, tools, guidance} = fixture(t);
  async function withheld() {
    assert.deepEqual(await startProjectQuestion(host, input), {status:"withheld"});
    assert.ok(!calls.includes("turn/start"));
  }
  start.model = "other";
  await withheld();
  start.model = input.model;
  start.sandbox.networkAccess = true;
  await withheld();
  start.sandbox.networkAccess = false;
  start.thread.status.type = "active";
  await withheld();
  start.thread.status.type = "idle";
  tools.dearbuild_register_work = {};
  await withheld();
  assert.ok(!calls.includes("mcpServer/tool/call"));
  delete tools.dearbuild_register_work;
  guidance.feature = randomUUID();
  await withheld();
  guidance.feature = input.feature;
  guidance.status = "withdrawn";
  await withheld();
  assert.equal(calls.filter(method => method === "mcpServer/tool/call").length, 2);
});

test("the selected question and Git identity must survive the last guidance read", async t => {
  const {host, calls, input, git} = fixture(t);
  for (const change of [
    () => { input.question = "Another question"; },
    () => { git("remote", "set-url", "origin", "https://github.com/example/other.git"); },
  ]) {
    const original = input.question;
    let reads = 0;
    const changed = await startProjectQuestion({ ...host, rpc: async (method, params) => {
      const result = await host.rpc(method, params);
      if (method === "mcpServer/tool/call" && ++reads === 2) change();
      return result;
    }}, input);
    assert.equal(reads, 2);
    assert.deepEqual(changed, {status:"withheld"});
    assert.ok(!calls.includes("turn/start"));
    input.question = original;
  }
});

test("the project brief must match the negotiated device, displayed feature and approved question",async t=>{
  const {input,host,calls,tools,approval}=fixture(t);
  const context={outcome:"One source",success:"Keep notes",name:"Import",purpose:"Save a source",
    registrations:[],partial:false};
  input.context=context;
  assert.equal((await startProjectQuestion({...host,verify:async()=>true},input)).status,"withheld");
  assert.equal(calls.length,0);
  approval.input=structuredClone(input);
  assert.equal((await startProjectQuestion(host,input)).status,"withheld");
  assert.equal(calls.length,0);
  const verify=async()=>true;
  assert.equal((await startProjectQuestion({...host,verify},input)).status,"withheld");
  assert.ok(!calls.includes("mcpServer/tool/call"));
  tools.dearbuild_read_context={};
  const brief={name:"Project",audience:"Editors",outcome:context.outcome,success:context.success};
  const feature={id:input.feature,version:input.version,name:context.name,purpose:context.purpose};
  const map={brief,revision:input.checkout.revision,features:[feature]};
  for(const override of [
    {revision:"b".repeat(40)},{brief:{...brief,success:"A different measure"}},{event:randomUUID()},
    {features:[]},{features:[feature,feature]},{features:[{...feature,version:2}]},
    {features:[{...feature,purpose:"Other purpose"}]},
  ]) {
    const result=await startProjectQuestion({...host,verify,rpc:async (method,params)=>{
      if(method==="mcpServer/tool/call" && (params as {tool:string}).tool==="dearbuild_read_context") {
        const {event}=(params as {arguments:{event:string}}).arguments;
        return {structuredContent:{version:1,operation:"read-context",event,...map,...override}};
      }
      return host.rpc(method,params);
    }},input);
    assert.equal(result.status,"withheld");
  }
  assert.ok(!calls.includes("turn/start"));
});

test("the owner preview filters earlier decisions, other commits and private fields before limiting work",()=>{
  const revision="a".repeat(40);
  const brief={name:"Internal project",audience:"Internal audience",outcome:"One source",success:"Keep notes"};
  const feature={name:"Import",purpose:"Save a source",version:2};
  const basis={current:true,version:2,number:4,name:"Import",original:"Private older name"};
  const item={basis,harness:"external" as const,registered:"private time",outcome:"Import once",
    feedback:{at:"earlier",text:"Private feedback"},
    evidence:{at:"later",check:"Keep source",passed:true,commit:revision}};
  const projection=projectQuestionContext(brief,feature,4,revision,{partial:false,items:[
    {...item,basis:null},{...item,basis:{...basis,current:false}},{...item,basis:{...basis,number:3}},
    {...item,basis:{...basis,version:1}},item,
    {...item,outcome:"Try another source",evidence:null},
    {...item,outcome:"Try again",evidence:{...item.evidence,commit:"b".repeat(40),check:"Private other check"}},
    {...item,outcome:"Excluded fourth match"},
  ]});
  assert.deepEqual(projection,{name:"Import",purpose:"Save a source",outcome:"One source",success:"Keep notes",
    partial:true,registrations:[
      {outcome:"Import once",latestCheck:{status:"reported-pass",check:"Keep source"}},
      {outcome:"Try another source",latestCheck:{status:"missing"}},
      {outcome:"Try again",latestCheck:{status:"different-commit"}},
    ]});
  assert.equal(projectQuestionContext(brief,feature,4,revision,{partial:true,items:[]}).partial,true);
  assert.ok(!questionContext.safeParse({...projection,feedback:item.feedback}).success);
});
