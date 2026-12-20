import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { advance, defaults, nextCommand, routes, taskBranch, type Report, type Workflow } from "../../lib/build/chat-task";
import type { Assignment, RelayRequest } from "../../lib/build/owner-chat-protocol";
import { runChatPoll } from "./owner-chat-bridge";
import { taskResult, verifySelection } from "./chat-task-bridge";

const planned = () => advance({stage:"plan",options:{ mode:"auto", models:defaults, push:true, execution:"steps" }});
const response: Report = {ok:true, what:"Rename heading",why:"Clarity",how:"Use a better title",checks:"Unit test",
  steps:[{ title:"Rename heading",difficulty:"hard" },{ title:"Fix documentation",difficulty:"easy" }]};

test("Automatic work follows only the approved sequence and stops at release or failed checks", () => {
  const prior = { ...planned(), steps: response.steps, head:"a".repeat(40), result:response };
  assert.throws(() => advance({stage:"push",head:prior.head}, prior));
  const step = advance(nextCommand(prior)!,prior,true);
  assert.equal(step.route,"astra-high");
  const second = advance(nextCommand({...step,result:response})!,{...step,result:response},true);
  assert.equal(second.route,"sol-low");
  assert.equal(second.index,1);
  const review = advance(nextCommand({...second,result:response})!,{...second,result:response},true);
  assert.equal(review.route,"sol-high");
  assert.equal(nextCommand({...review,result:{...response,ok:false}}),undefined);
  const push = advance(nextCommand({...review,result:response})!,{...review,result:response},true);
  assert.equal(push.stage,"push");
  assert.throws(() => advance(nextCommand({...push,result:response})!,{...push,result:response},true));
  assert.throws(() => advance({stage:"push",head:prior.head},{...review,result:response, options:{...review.options,push:false}},true));
});

test("Changed effort, runtime or invalid evidence stops the task",async () => {
  for (const [mode,effort] of [["full-access","high"],["approval-required","low"]]) {
    await assert.rejects(verifySelection(async()=>({threadId:"x",runtimeMode:mode,interactionMode:"default",
      modelSelection:{instanceId:"codex",model:"gpt-6.3-astra",options:[{id:"reasoningEffort",value:effort}]}}),"x","astra-high"));
  }
  const a = "a".repeat(40);
  assert.throws(()=>taskResult(planned(), "", "", a, "b".repeat(40),JSON.stringify(response)));
  assert.throws(()=>taskResult(planned(), "", "", a, a, "Starting..."));
  assert.throws(()=>taskResult({...planned(),stage:"implement"},"","",a,a,JSON.stringify(response)));
});

test("T3 task keeps one isolated checkout and conversation when the planner, writer and reviewer change", async t => {
  const directory = realpathSync(mkdtempSync("/tmp/task-bridge-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const root = directory + "/root", checkout = directory + "/legacy", tree = directory + "/task";
  const git = (...args: string[]) => execFileSync("git",args,{cwd:directory,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
  const commit = (dir:string)=>git("-C",dir,"-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","fixture");
  git("init",root);
  git("-C",root,"remote","add","origin","https://github.com/substo/estio.git");
  mkdirSync(root+"/scripts");
  writeFileSync(root+"/scripts/worktree-budget.py","import sys\nassert sys.argv[1:] == ['1']\n");
  git("-C",root,"add",".");
  commit(root);
  git("-C",root,"update-ref","refs/remotes/origin/release/studio-go-live","HEAD");
  git("-C",root,"worktree","add","-b","build/ask-test",checkout);
  const conversation = randomUUID(), branch=taskBranch(conversation), threadId="test-thread", projectId="test-project";
  const config={root,checkout,directory,projectId,tasks:true,models:["gpt-6.2-sol","gpt-6.3-astra"]};
  let run:string|null=null, opens=0, count=0, released=0, mismatch=false;
  let previousModel="", current=planned();
  let selected={instanceId:"codex",model:"gpt-6.2-sol",options:{reasoningEffort:"medium"}};
  let task: Assignment;
  const logs:string[]=[];
  async function call(tool:string,args:Record<string,unknown>) {
    const thread={threadId,projectId,providerInstanceId:"codex",model:selected.model,runtimeMode:"approval-required",
      interactionMode:"default",parentThreadId:null,settled:false,snoozed:false,latestRunId:run,
      status:run?"completed":"idle",itemCount:count*2,runCount:count,archived:false,activeRunId:null,
      pendingRequestCount:0,worktreePath:tree,branch:mismatch?"wrong":branch};
    switch(tool) {
      case "t3_project_list": return {projects:[{id:projectId,workspaceRoot:root}],nextCursor:null};
      case "orchestrator_capabilities":return {providers:[{providerInstanceId:"codex",models:config.models.map(id=>({id,options:[{id:"reasoningEffort",values:["low","medium","high"]}]}))}]};
      case "t3_thread_launch":
        opens++;
        assert.deepEqual(args.workspaceStrategy,{type:"worktree",baseRef:"origin/release/studio-go-live",branch,startFromOrigin:true});
        assert.equal(args.runtimeMode,"approval-required");
        assert.equal(args.interactionMode,"default");
        git("-C",root,"worktree","add","-b",branch,tree);
        return {threadId,projectId,runId:null};
      case "t3_thread_list":return {threads:[thread],nextCursor:null};
      case "t3_thread_configure":
        assert.equal(args.threadId,threadId);
        if(args.modelSelection) selected=args.modelSelection as typeof selected;
        return {...thread,modelSelection:selected};
      case "t3_thread_read": return {thread,recentRuns:run?[{runId:run,model:previousModel,providerInstanceId:"codex",status:"completed"}]:[],
        items:run?[{type:"assistant_message",runId:run,sourceThreadId:threadId,visibility:"local",status:"completed",
          text:JSON.stringify({...response,steps:count===1?response.steps:[]}),textTruncated:false,position:count*2}]:[]};
      case "t3_thread_send":
        assert.equal(args.threadId,threadId);
        assert.equal(args.message,"approved");
        count++;
        logs.push(selected.model+" "+selected.options.reasoningEffort);
        previousModel=selected.model;
        if(current.stage==="implement"){
          writeFileSync(tree+"/title",String(count));
          git("-C",tree,"add","title");commit(tree);
        }
        run=randomUUID();
        return {threadId,runId:run,delivery:"started"};
      case "t3_thread_wait":return {runId:run,status:"completed",timedOut:false};
      default:throw Error(tool);
    }
  }
  async function relay(input: RelayRequest) {
    if(input.action==="poll")return task;
    if(input.action==="release"){ released++; return {prompt:"approved"}; }
    if(input.action==="finish"){
      assert.equal(input.thread,threadId);
      assert.equal(input.run,run);
      assert.ok(input.completion);
      const {head,result}=input.completion;
      const done={...current,head,result,steps:current.stage==="plan"?result.steps:current.steps};
      current=advance(nextCommand(done)!,done,true);
    }
    return {ok:true};
  }
  function poll(w: Workflow) {
    task={workflow:w,id:randomUUID(),claim:randomUUID(),conversation,model:routes[w.route][0],prior:run?{thread:threadId,run}:null};
    return runChatPoll(config,call,relay);
  }
  for(let i=0;i<4;i++) await poll(current);
  assert.deepEqual(logs,["gpt-6.2-sol medium","gpt-6.3-astra high","gpt-6.2-sol low","gpt-6.2-sol high"]);
  assert.equal(opens,1);
  assert.equal(git("-C",checkout,"rev-parse","HEAD"),git("-C",root,"rev-parse","HEAD"));
  mismatch=true;
  await assert.rejects(poll(current));
  assert.equal(released,4);
  assert.equal(count,4);
});
