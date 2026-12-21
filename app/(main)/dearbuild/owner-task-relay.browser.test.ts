import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { taskBranch, type Report } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { runChatPoll } from "../../../scripts/build/owner-chat-bridge";
import { taskRepo } from "../../../scripts/build/chat-task-repo.test.fixture";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone review runs the approved plan in one relay thread and stops before push", {skip: !bin}, async t => {
  const { session, post, relay, secret, db } = await taskWorkspace(t, bin!);
  const { root, checkout, tree, directory, git, commit } = taskRepo(t);
  const file = "app/(main)/admin/platform/page.tsx";
  mkdirSync(root + "/app/(main)/admin/platform", {recursive: true});
  writeFileSync(root + "/" + file, "export default () => <table />;\n");
  git("-C", root, "add", file);
  commit(root);
  git("-C", root, "update-ref", "refs/remotes/origin/release/studio-go-live", "HEAD");
  const baseline = git("-C", root, "rev-parse", "HEAD");
  const projectId = "test-project", threadId = "private-thread";
  const models = ["gpt-6.2-sol","gpt-6.3-astra"];
  const config = {root, checkout, directory, projectId, tasks:true, models};
  const question = "https://estio.co/admin/platform\n\nThe platform overview is not mobile friendly.";
  const base = {ok:true, why:"Keep the page inside the phone viewport.",how:"Constrain the table wrapper."};
  const results: Report[] = [
    {...base, what:"Plan the Platform layout", checks:"Compare phone and desktop.",
      steps:[{title:"Make the overview responsive", difficulty:"standard"}],
      modelPlan:{steps:[{route:"astra-low",delegate:false,reason:"One shared table needs a wrapper."}],
        verify:{route:"sol-high",reason:"Check the narrow and wide layouts."}}},
    {...base, what:"Wrapped the table", checks:"Checked the fixture diff.", steps:[]},
    {...base, what:"Verified the wrapper", checks:"Inspected the committed component.", steps:[]},
  ];
  let selection = {instanceId:"codex",model:models[0],options:{reasoningEffort:"medium"}};
  let branch = "", launches = 0;
  const sent: {model:string; effort:string; message:string}[] = [];
  // Only T3 itself is simulated on the worker side. Keep real claim, release,
  // completion, Git revision checks and the relay's on-disk conversation binding.
  async function call(tool:string, args:Record<string,unknown>) {
    const count = sent.length;
    const run = count ? "test-run-" + count : null;
    const thread = {threadId, projectId, providerInstanceId:"codex", model:selection.model,
      runtimeMode:"approval-required",interactionMode:"default",parentThreadId:null,settled:false,
      snoozed:false,latestRunId:run,status:run?"completed":"idle",itemCount:count*2,runCount:count,
      archived:false,activeRunId:null,pendingRequestCount:0,pendingBackgroundTasks:[],worktreePath:tree,branch};
    switch (tool) {
      case "t3_project_list": return {projects:[{id:projectId, workspaceRoot:root}],nextCursor:null};
      case "orchestrator_capabilities": return {providers:[{providerInstanceId:"codex",models:models.map(id =>
        ({id,options:[{id:"reasoningEffort",values:["low","medium","high"]}]}))}]};
      case "t3_thread_launch":
        assert.equal(++launches,1);
        assert.equal(args.runtimeMode,"approval-required");
        assert.equal(args.title, "DearBuild task · " + id.slice(0,8));
        assert.equal(args.message,undefined);
        assert.deepEqual(args.workspaceStrategy,{type:"worktree",baseRef:"origin/release/studio-go-live",branch,startFromOrigin:true});
        git("-C",root,"worktree","add","-b",branch,tree,"origin/release/studio-go-live");
        return {threadId,projectId,runId:null};
      case "t3_thread_list": return {threads:[thread],nextCursor:null};
      case "t3_thread_configure":
        assert.equal(args.threadId,threadId);
        if (args.modelSelection) selection=args.modelSelection as typeof selection;
        return {...thread,modelSelection:selection};
      case "t3_thread_read":
        assert.equal(args.threadId,threadId);
        return {thread,recentRuns:run?[{runId:run,status:"completed",model:sent[count-1].model,
          executedModel:sent[count-1].model,providerInstanceId:"codex"}]:[],
          items:run?[{type:"assistant_message",runId:run,sourceThreadId:threadId,visibility:"local",
            status:"completed",text:JSON.stringify(results[count-1]),textTruncated:false,position:count*2}]:[]};
      case "t3_thread_send":
        assert.equal(args.threadId,threadId);
        assert.ok(count<3);
        sent.push({model:selection.model,effort:selection.options.reasoningEffort,message:String(args.message)});
        if (count===1) {
          writeFileSync(tree+"/"+file, 'export default () => <div className="overflow-x-auto"><table /></div>;\n');
          git("-C",tree,"add",file);
          commit(tree);
        }
        if (count===2) assert.match(readFileSync(tree+"/"+file,"utf8"),/overflow-x-auto/);
        return {threadId,runId:"test-run-"+sent.length,delivery:"started"};
      case "t3_thread_wait":
        assert.equal(args.untilDelegatedWorkSettled,true);
        assert.equal(args.runId,run);
        return {runId:run,status:"completed",timedOut:false};
      default: throw Error(tool);
    }
  }
  const poll = () => runChatPoll(config,call,relay,secret);
  assert.equal(await poll(),false);
  const { page } = await session(390);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await page.getByRole("textbox",{name:"Question",exact:true}).fill(question);
  await page.getByRole("combobox",{name:"Task mode"}).selectOption("review");
  await button("Create plan").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  const list = chatSnapshot.parse(await (await post({action:"list"})).json());
  assert.equal(list.threads.length,1);
  const id: string = list.threads[0].id;
  branch = taskBranch(id);
  assert.equal(await poll(),true);
  assert.ok(sent[0].message.includes(question));
  assert.match(sent[0].message,/<table at line 1/);
  assert.equal(await poll(),false);
  assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
  await page.clock.runFor(3500);
  await page.getByText("One shared table needs a wrapper.").waitFor();
  await button("Continue in Chats").click();
  await button("Approve plan and models").click();
  await page.getByText("Waiting for the Mac…").waitFor();
  assert.equal(await poll(),true);
  assert.equal(await poll(),true);
  assert.equal(await poll(),false);
  await page.clock.runFor(3500);
  await button("Push task branch").waitFor();
  await button("Jump to latest step").press("Enter");
  const latest=page.getByRole("article",{name:"Latest task step"});
  assert.ok(await latest.evaluate(node=>document.activeElement===node && node.getBoundingClientRect().top<innerHeight));
  assert.equal(await button("Push task branch").isEnabled(),true);
  assert.equal(launches,1);
  assert.deepEqual(sent.map(s=>[s.model,s.effort]),[[models[0],"medium"],[models[1],"low"],[models[0],"high"]]);
  const result = chatSnapshot.parse(await (await post({action:"read", threadId:id})).json());
  const turns = result.thread!.turns;
  assert.deepEqual(turns.map(turn=>[turn.status,turn.workflow?.stage]),
    [["answered","plan"],["answered","implement"],["answered","verify"]]);
  assert.equal(turns[0].workflow?.head,baseline);
  const changed = git("-C",tree,"rev-parse","HEAD");
  assert.notEqual(changed,baseline);
  assert.equal(turns[1].workflow?.head,changed);
  assert.equal(turns[2].workflow?.head,changed);
  assert.equal(git("-C",root,"rev-parse","HEAD"),baseline);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
});
