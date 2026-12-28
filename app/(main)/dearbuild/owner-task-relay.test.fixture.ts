import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { reportText, taskBranch, taskText, type Report } from "@/lib/build/chat-task";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { interruptPoll } from "../../../scripts/build/chat-interruption.test.fixture";
import { privateRecord } from "../../../scripts/build/chat-receipt";
import { runChatPoll } from "../../../scripts/build/owner-chat-bridge";
import { offlineTaskRef, taskRepo } from "../../../scripts/build/chat-task-repo.test.fixture";
import { taskWorkspace } from "./owner-task.test.fixture";

export async function phoneRelease(t: TestContext, bin: string, scenario: "reopen-revoked" | "early-settlement" | "review-settlement" | "review-finding" | "second-review" | "select-models" | "reverted-edits" | "late-revoked" | "late-waiting" | "late-read" | "late-result" | "review" | "failed-handoff" | "lost-reply" | "auto" | "auto-product" | "recovery" | "lost-claim" | "model-setup" | "verify-setup" | "unusable-edit" | "unusable-plan" | "unusable-verification" | "verify-again" | "external" | "external-auto" | "queued-publication" | "interrupt" | "late-stop" | "swapped-stop" | "stop-edit" | "stop-verify" | "branch-recovered" | "branch-mismatch" | "branch-outage",
  throughVerification?: Awaited<ReturnType<typeof taskWorkspace>>) {
  if (throughVerification) assert.equal(scenario,"review");
  const earlySettlement=scenario==="early-settlement" || scenario==="reopen-revoked";
  const failed = scenario === "failed-handoff";
  const recovery = scenario === "recovery";
  const lostReply = scenario === "lost-reply";
  const stopAt=scenario==="stop-edit" ? 2 : scenario==="stop-verify" ? 3 : 1;
  const stopMode = stopAt>1 || ["interrupt","late-stop","swapped-stop"].includes(scenario);
  const stopped = scenario==="interrupt" || stopAt>1;
  const reverted = scenario === "reverted-edits";
  const badEdit = scenario === "unusable-edit";
  const unusable = scenario === "unusable-plan";
  const recheck = scenario === "verify-again";
  const badVerification = scenario === "unusable-verification" || recheck;
  const checkBranch = scenario.startsWith("branch-");
  const lateRead=scenario==="late-revoked" || scenario==="late-read" || scenario==="late-waiting";
  const autonomousRelease = scenario === "auto-product";
  const automatic = autonomousRelease || earlySettlement || reverted || badEdit || scenario === "verify-setup" || checkBranch || lateRead || scenario === "late-result" || scenario === "auto" || stopMode || unusable || badVerification;
  let beats=0;
  const stops:string[][]=[];
  const { session, post, settlementPage, legacySettlement, reopenRequest, relay, secret, db, web, sql } = throughVerification ?? await taskWorkspace(t, bin);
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
  const selectModels = scenario === "select-models";
  const finding = scenario === "review-finding";
  const closeReview = scenario === "review-settlement";
  const secondReview = closeReview || finding || scenario === "second-review";
  const lostClaim = scenario === "lost-claim";
  const full = autonomousRelease || earlySettlement || lostClaim || secondReview || selectModels || reverted || badEdit || scenario === "verify-setup" || checkBranch || lateRead || scenario === "late-result" || scenario === "review" || scenario === "auto" || scenario === "model-setup" || badVerification;
  const runtimeMode = full ? "full-access" : "approval-required";
  const settlements:string[]=[];
  const reopened:string[]=[];
  let reviewerPinned = closeReview;
  const config = {root, checkout, directory, projectId, tasks:true, models, fullAccess:full,
    reopen:earlySettlement ? async(target:string)=>{
      reopened.push(target);
      assert.deepEqual(settlements,[target]);
      settlements.pop();
      throw Error("T3 lost the response after reopening the exact parent");
    } : undefined,
    settle:(autonomousRelease || scenario==="external-auto" || earlySettlement || scenario==="review" || closeReview || stopMode) && !throughVerification ? async(target:string)=>{
      settlements.push(target);
      if (target==="reviewer") throw Error("T3 lost the response after settling the reviewer");
    } : undefined,
    interrupt:stopMode ? async (...ids:string[]) => {
      stops.push(ids);
      throw Error("T3 lost the stop receipt");
    } : undefined};
  const question = autonomousRelease
    ? "On the platform overview, make the mobile layout work for Companies and Deals."
    : "https://estio.co/admin/platform\n\nThe platform overview is not mobile friendly.";
  const base = {ok:true, why:"Keep the page inside the phone viewport.",how:"Constrain the table wrapper."};
  const results: Report[] = [
    {...base, what:"Plan the Platform layout", checks:"Compare phone and desktop.",
      steps:[{title:"Make the overview responsive", difficulty:"standard"}],
      modelPlan:{steps:[{route:"astra-low",delegate:false,reason:"One shared table needs a wrapper."}],
        verify:{route:"sol-high",reason:"Check the narrow and wide layouts."}}},
    {...base, what:"Wrapped the table", checks:"Checked the fixture diff.", steps:[]},
    {...base, what:"Verified the wrapper", checks:"Inspected the committed component.", steps:[]},
  ];
  if (autonomousRelease) {
    // Match the length of the report which previously stopped a verified push.
    results[2].checks = "Phone and desktop checks passed. ".repeat(15) + "No overflow.";
    assert.equal(results[2].checks.length, 507);
  }
  // In recovery the owner requests a revision before approving. The first
  // edit then fails verification and requires another plan and approval.
  const correction = "Keep the table on desktop. Use labelled rows at phone width.";
  const repair = "Fix the labels in the phone layout and check both widths again.";
  if (recovery) {
    const [plan, edit, verify] = results;
    results.splice(1,2,
      {...plan, what:"Plan a labelled phone layout", checks:"Compare desktop table and phone rows.", steps:[{title:"Use a table and phone rows",difficulty:"standard"}]},
      {...edit,what:"Added phone rows alongside the table"},
      {...verify,ok:false,what:"Phone rows lack labels",checks:"The label check failed."},
      {...plan,what:"Repair missing labels",checks:"Check each phone label and the original table.",steps:[{title:"Label the phone rows",difficulty:"standard"}]},
      {...edit,what:"Added phone labels"},
      {...verify,what:"Checked the repaired layout",checks:"The label and table checks passed."});
  }
  const stages = recovery
    ? ["plan", "plan", "implement", "verify", "plan", "implement", "verify", "push", "ship"]
    : ["plan","implement","verify","push","ship"];
  if (reverted) {
    results[0].steps.push({title:"Refine the phone display", difficulty:"standard"});
    results[0].modelPlan!.steps.push({route:"astra-low",delegate:false,reason:"Check the wrapper layout."});
    results.splice(2,0,{...results[1],what:"Updated the wrapper"});
    stages.splice(2,0,"implement");
  }
  if (badEdit) {
    results.splice(2,0,{...results[0],what:"Check the wrapper and label the table",checks:"Check both the label and the wrapper."},
      {...results[1],what:"Added a table label"});
    stages.splice(2,0,"plan","implement");
  }
  if (unusable || lostClaim || scenario === "model-setup") {
    results.unshift(results[0]);
    stages.unshift("plan");
  }
  if (recheck) {
    results.push({...results[2], checks:"Repeated the phone and desktop checks."});
    stages.splice(3,0,"verify");
  } else if (badVerification) {
    results.push({...results[0],what:"Plan a regression test for the existing change"});
    stages.splice(3,0,"plan");
  }
  let origin: ReturnType<typeof offlineTaskRef>;
  let selection = {instanceId:"codex",model:models[0],options:{reasoningEffort:"medium"}};
  let branch = "", launches = 0;
  const runningQuestion=scenario==="review" && !throughVerification;
  let planningReads=0, planningAnswers=0;
  const sent: {model:string; effort:string; message:string}[] = [];
  // Simulate T3 and the remote Git response. Keep real claim, release,
  // completion, Git revision checks and the relay's on-disk conversation binding.
  async function call(tool:string, args:Record<string,unknown>) {
    const count = sent.length;
    const run = count ? "test-run-" + count : null;
    const observedStop=stopped && count===stopAt && beats>=4;
    const thread = {threadId, projectId, providerInstanceId:"codex", model:selection.model,
      runtimeMode,interactionMode:"default",parentThreadId:null,settled:settlements.includes(threadId),
      snoozed:false,latestRunId:run,status:observedStop?"interrupted":run?"completed":"idle",itemCount:count*2,runCount:count,
      archived:false,activeRunId:null,pendingRequestCount:0,worktreePath:tree,branch};
    const at = (seconds:number) => new Date(seconds*1000).toISOString();
    const reviewer = secondReview && count === 4 ? {...thread,parentThreadId:threadId,threadId:"reviewer",
      settled:settlements.includes("reviewer"),
      createdBy:"agent",createdAt:at(2),relationshipToParent:"subagent",runCount:1,latestRunId:"review-run"} : undefined;
    switch (tool) {
      case "t3_project_list": return {projects:[{id:projectId, workspaceRoot:root}],nextCursor:null};
      case "orchestrator_capabilities": return {features:{appOwnedSubagents:true},providers:[{providerInstanceId:"codex",canRunChildTask:true,models:models.map(id =>
        ({id,options:[{id:"reasoningEffort",values:["low","medium","high"]}]}))}]};
      case "t3_thread_launch":
        assert.equal(++launches,1);
        assert.equal(args.runtimeMode,runtimeMode);
        assert.deepEqual(args.modelSelection,{instanceId:"codex",model:"gpt-6.3-astra",options:{reasoningEffort:"high"}});
        selection=args.modelSelection as typeof selection;
        assert.equal(args.title, "DearBuild task · " + id.slice(0,8));
        assert.equal(args.message,undefined);
        assert.deepEqual(args.workspaceStrategy,{type:"worktree",baseRef:"origin/release/studio-go-live",branch,startFromOrigin:true});
        git("-C",root,"worktree","add","-b",branch,tree,"origin/release/studio-go-live");
        return {threadId,projectId,runId:null};
      // T3 advertises delegation, but its child inventory is incomplete in
      // the autonomous case. This task must still finish without a child.
      case "t3_thread_list": {
        // The installed host reports pins, background work and input waits
        // in the project inventory. Individual thread reads omit those fields.
        const flags={pinned:false,pendingBackgroundTasks:[],blockedOnThreadWait:false,waitingForInput:false};
        const parent={...thread,...flags};
        if (reviewer && args.includeSubagents) return {
          threads:[parent,{...reviewer,...flags,pinned:reviewerPinned}],total:2,nextCursor:null,
        };
        // The incomplete inventory at planning must still disable delegation.
        // A later poll can obtain a complete list after the observed stop.
        // The inventory is complete again by the time the release request finishes.
        const afterHandoff = autonomousRelease && count === stages.length;
        return {threads:[parent],total:automatic && !afterHandoff && !observedStop && args.includeSubagents && !(earlySettlement && count===2) ? 2 : 1,nextCursor:null};
      }
      case "t3_thread_configure":
        if (reviewer && args.threadId===reviewer.threadId) {
          assert.deepEqual(args,{threadId:reviewer.threadId});
          return {...reviewer,modelSelection:selection};
        }
        assert.equal(args.threadId,threadId);
        if (args.modelSelection) selection=args.modelSelection as typeof selection;
        return {...thread,modelSelection:selection};
      case "t3_pending_request":
        assert.ok(runningQuestion && count===1 && planningReads>0);
        assert.equal(args.threadId,threadId);
        assert.equal(args.requestId,"private-scope");
        if(args.action==="read") return {requestId:args.requestId,questions:[{id:"screen",header:"Scope",
          question:"Which screens should I check?",allowCustomAnswer:false,options:[
            {label:"Phone and desktop",description:"Compare both layouts",value:"private-both"},
            {label:"Only phone",description:"Check the narrow layout",value:"private-narrow"}]}]};
        assert.equal(args.action,"respond");
        assert.deepEqual(args.answers,{screen:"private-both"});
        assert.equal(++planningAnswers,1);
        return {sequence:4};
      case "t3_thread_read":
        if (reviewer && args.threadId===reviewer.threadId)
          return {thread:reviewer,recentRuns:[{runId:"review-run",requestedAt:at(3),completedAt:at(4),status:"completed",
            model:selection.model,executedModel:selection.model,providerInstanceId:"codex"}]};
        assert.equal(args.threadId,threadId);
        if (runningQuestion && planningReads && !planningAnswers && count===1 && args.maxCharsPerItem===1)
          return {thread:{...thread,status:"running",activeRunId:run,
            pendingRequestCount:1,pendingQuestionRequestIds:["private-scope"]},
            recentRuns:[{runId:run,status:"running",providerInstanceId:"codex",model:selection.model,completedAt:null}]};
        if (stopMode && !observedStop && count===stopAt && args.maxCharsPerItem===1)
          return {thread:{...thread,status:"running",activeRunId:scenario==="swapped-stop" ? "unrelated" : run}};
        return {thread,recentRuns:run?[{runId:run,status:thread.status,requestedAt:at(1),completedAt:at(5),model:sent[count-1].model,
          executedModel:lostReply && count===1 ? null : sent[count-1].model,providerInstanceId:"codex"}]:[],
          items:run?[{type:"assistant_message",runId:run,sourceThreadId:threadId,visibility:"local",
            // The final fields look like a pass if the relay drops earlier failures.
            status:"completed",text:recheck && count===3
              ? '{"ok":false,"checks":"private-unusable-reply",' + JSON.stringify(results[2]).slice(1)
              : (badEdit && count===2) || (unusable && count===1) || (badVerification && count===3)
              ? "private-unusable-reply" : JSON.stringify(results[count-1]),
            textTruncated:false,position:count*2}]:[]};
      case "t3_thread_send":
        assert.equal(args.threadId,threadId);
        assert.ok(count<results.length);
        sent.push({model:selection.model,effort:selection.options.reasoningEffort,message:String(args.message)});
        const stage = stages[count];
        if (autonomousRelease && stage === "verify") {
          assert.match(sent[count].message, /maximum 1200/);
          assert.match(sent[count].message, /Give each JSON field once\. Use "steps":\[\] and omit modelPlan/);
        }
        if (stage === "implement" || stage === "verify") {
          const currentPlan = results[stages.lastIndexOf("plan",count)];
          const data = sent[count].message.split("\n").find(line=>line.includes(currentPlan.checks));
          assert.ok(data);
          assert.deepEqual(JSON.parse(data), stage === "verify" ? {checks:currentPlan.checks} :
            {step:currentPlan.steps[reverted ? count-1 : 0].title,checks:currentPlan.checks});
          assert.doesNotMatch(sent[count].message,/The label check failed|Checked the fixture diff/);
        }
        if (stage==="plan") {
          assert.match(String(args.message), /astra-high for intake and planning/);
          assert.match(String(args.message), /"easy":"sol-low","standard":"sol-medium","hard":"astra-low"/);
          assert.doesNotMatch(String(args.message), /lightest adequate/);
        }
        if (stage==="plan" && automatic) {
          assert.match(String(args.message), /delegate=false for every step/);
          assert.doesNotMatch(String(args.message), /delegate=true/);
        }
        if (stage==="implement") {
          const content = reverted && count===2 ? "<table />" : badEdit && count===3 ? '<div className="overflow-x-auto"><table aria-label="Locations" /></div>' : recovery
            ? (count===2 ? '<><table /><dl><dd>Location</dd></dl></>' : '<><table /><dl><dt>Name</dt><dd>Location</dd></dl></>')
            : '<div className="overflow-x-auto"><table /></div>';
          writeFileSync(tree+"/"+file, "export default () => "+content+";\n");
          git("-C",tree,"add",file);
          commit(tree);
          if (scenario==="stop-edit") writeFileSync(tree+"/"+file,content+" // unsaved local edits");
        }
        if (stage==="verify") {
          const head = git("-C",tree,"rev-parse","HEAD");
          assert.ok(sent[count].message.includes("Review the full diff from "+baseline+" to "+head));
          const source = readFileSync(tree+"/"+file,"utf8");
          assert.match(source, /<table/);
          if (reverted) assert.equal(source,readFileSync(root+"/"+file,"utf8"));
          else if (recovery) assert.equal(source.includes("<dt>Name</dt>"),results[count].ok);
          else assert.match(source,/overflow-x-auto/);
        }
        if (stage==="push") {
          assert.ok(sent[count].message.includes("Push only the reviewed commit "+changed+" to origin refs/heads/"+branch));
          origin.record(changed);
        }
        if (stage==="ship") {
          assert.ok(sent[count].message.includes("single guarded release request for "+branch+" at "+changed));
          assert.ok(sent[count].message.includes("Do not retry"));
          if (lostReply) throw Error("Lost deployment reply");
        }
        return {threadId,runId:"test-run-"+sent.length,delivery:"started"};
      case "t3_thread_wait":
        assert.equal(args.untilDelegatedWorkSettled,true);
        assert.equal(args.runId,run);
        if (runningQuestion && count===1 && !planningAnswers) {
          assert.ok(++planningReads<=2,"The relay must collect the answer on the next heartbeat");
          if (planningReads===2) {
            await page.clock.runFor(3500);
            const form=page.getByRole("form",{name:"Answer in DearBuild"});
            await form.getByText("Which screens should I check?").waitFor({timeout:5000});
            assert.equal(await button("Approve plan and models").count(),0);
            assert.doesNotMatch(await page.locator("body").innerText(),/private-scope|private-both|Only T3 Code can accept/);
            await form.getByRole("radio",{name:/Phone and desktop/}).check();
            await button("Send answer to T3").press("Enter");
            await page.getByText(/Answer saved/).waitFor({timeout:5000});
          }
          return {timedOut:true,status:"running",runId:run};
        }
        if (stopMode && count===stopAt) {
          if (++beats===2) {
            await page.clock.runFor(3500);
            const stop=button("Stop current run");
            await stop.click({timeout:5000});
            await button("Keep running").press("Escape");
            assert.ok(await stop.evaluate(el=>el===document.activeElement));
            assert.equal(await button("Confirm stop").count(),0);
            await stop.click();
            await button("Confirm stop").click();
            await page.getByText(/Stop requested/).first().waitFor({timeout:5000});
            if (scenario==="late-stop") return {runId:run,status:"completed",timedOut:false};
          }
          if (beats===3 && stopAt>1) throw Error("T3 wait offline");
          if (beats<=3) return {timedOut:true,runId:run,status:"running"};
          return {timedOut:false,runId:run,status:stopped ? "interrupted" : "completed"};
        }
        if (automatic && !unusable && !badEdit && count<=3) {
          // Simulate two long stages in the browser clock. The verification
          // update arrives over 90 minutes after the original request.
          await page.clock.runFor(3500);
          const progress=reverted && count>1 ? "Implementing step "+(count-1)+" of 2" :
            ["Planning","Implementing step 1 of 1","Verifying"][count-1];
          await page.getByRole("log",{name:"Latest question and reply"}).getByText(progress,{exact:true})
            .waitFor({timeout:5000});
          if (count<3) {
            const checked=page.waitForResponse(r=>r.url().endsWith("/api/build/owner-chat") &&
              r.request().postDataJSON().action==="read",{timeout:5000});
            await page.clock.fastForward(50*60_000);
            assert.equal((await checked).status(),200);
          }
        }
        return {runId:run,status:"completed",timedOut:false};
      default: throw Error(tool);
    }
  }
  let checkedAccessConflict = false;
  let reopenReplayRejected=false;
  const poll = () => runChatPoll(config,call,async (request, access) => {
    if (earlySettlement && request.action==="reopen-check") {
      const job=await relay(request);
      await relay(request,409);
      reopenReplayRejected=true;
      return job;
    }
    if (badEdit && request.action==="finish" && sent.length===2) {
      assert.ok(request.completion);
      const {result}=request.completion;
      assert.equal(result.ok,false);
      const changed={...result,why:"A different report"};
      await relay({...request,answer:reportText(changed),completion:{...request.completion,result:changed}},409,access);
      const accepted=await relay(request,access);
      await relay(request,access);
      await relay({...request,completion:{...request.completion,head:baseline}},409,access);
      return accepted;
    }
    if (scenario==="review" && request.action==="release" && sent.length===1) {
      assert.equal(access,"full-access");
      await relay(request,409,"approval-required");
      await relay(request,409);
      checkedAccessConflict = true;
    }
    return relay(request,access);
  },secret);
  assert.equal(await poll(),false);
  const { page } = await session(390);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await page.getByRole("textbox",{name:"Question",exact:true}).fill(question);
  if (autonomousRelease) await page.getByRole("combobox",{name:"Chat edition"}).selectOption("estio");
  await page.getByRole("combobox",{name:"Task mode"}).selectOption(automatic ? "auto" : "review");
  await page.getByText("Mac at last check · "+(full?"Full access":"Supervised"),{exact:true}).waitFor({timeout:5000});
  if (automatic) {
    const allow = page.getByRole("checkbox",{name:/Push the task branch/});
    assert.equal(await allow.isChecked(),false);
    await allow.check();
  }
  await button(automatic ? "Start autonomous task" : "Create plan").click();
  if (autonomousRelease) {
    const choice = page.getByRole("combobox", { name: "Product for this task" });
    await choice.waitFor({ timeout: 5000 });
    assert.equal(await db.buildChatTurn.count(), 0);
    assert.equal(await poll(), false);
    assert.equal(launches, 0);
    await choice.selectOption({label:"CRM · Companies"});
    assert.ok(await page.getByRole("checkbox",{name:/Push the task branch/}).isChecked());
    await button("Start autonomous task").click();
  }
  await page.getByText("Waiting for the Mac…").waitFor();
  const list = chatSnapshot.parse(await (await post({action:"list"}, autonomousRelease ? "v3" : undefined)).json());
  assert.equal(list.threads.length,1);
  const id: string = list.threads[0].id;
  branch = taskBranch(id);
  if (scenario==="interrupt") {
    // Drop the acknowledgement before the web handler sees it. A new
    // poll must deliver just the observation, even without the stop tool.
    await assert.rejects(runChatPoll(config,call,async (request,access)=>{
      if(request.action==="stop" && request.interrupted) throw Error("Confirmation offline");
      return relay(request, access);
    },secret),/Confirmation offline/);
    const replay:string[]=[];
    assert.equal(await runChatPoll({...config,interrupt:undefined},async()=>{throw Error("Unexpected T3 call");},
      async request=>{ replay.push(request.action);return relay(request); },secret),true);
    assert.deepEqual(replay,["resume","stop"]);
  } else assert.equal(await poll(),true);
  assert.ok(sent[0].message.includes(question));
  if (autonomousRelease) {
    assert.equal(list.threads[0].productId, "pilot-20261220-crm-companies");
    assert.equal(list.threads[0].productRevision, 1);
    assert.match(sent[0].message, /"name":"Companies"/);
  }
  if (runningQuestion) assert.equal(planningAnswers,1);
  assert.match(sent[0].message,/<table at line 1/);
  assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
  if (unusable) {
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await page.getByText("DearBuild could not verify the plan.",{exact:true}).waitFor({timeout:5000});
    assert.equal(await button("Approve plan and models").count(),0);
    await button("Request a new plan").press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Approve plan and models").waitFor({timeout:5000});
    assert.equal(sent.length,2);
    assert.equal(launches,1);
    assert.match(sent[1].message,/Plan my original request again/);
    assert.doesNotMatch(sent[1].message,/private-unusable-reply/);
    const records=await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
    assert.equal(records.length,2);
    assert.deepEqual(records.map(row=>row.t3Thread),[threadId,threadId]);
    assert.doesNotMatch(JSON.stringify(records),/private-unusable-reply/);
    assert.doesNotMatch(await page.locator("body").innerText(),/private-unusable-reply|private-thread/);
    const fresh = records[1].workflow as {options:{mode:string;push:boolean}};
    assert.equal(fresh.options.mode,"review");
    assert.equal(fresh.options.push,false);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
    return;
  }
  if (stopMode) {
    if (stopAt>1) {
      if (stopAt===3) assert.equal(await poll(),true);
      await assert.rejects(poll(),/T3 wait offline/);
      assert.equal(stops.length,1);
      // Reopen the local checkpoint with no interrupt capability. Observe
      // the original run only. Existing commits and dirty edits must survive.
      const current=git("-C",tree,"rev-parse","HEAD");
      assert.notEqual(current,baseline);
      assert.equal(await runChatPoll({...config,interrupt:undefined},call,relay,secret),true);
      assert.equal(git("-C",tree,"rev-parse","HEAD"),current);
      if (stopAt===2) assert.match(readFileSync(tree+"/"+file,"utf8"),/unsaved local edits/);
    }
    await page.clock.runFor(3500);
    const [turn]=await db.buildChatTurn.findMany({orderBy:{ordinal:"desc"}});
    assert.deepEqual(stops,stopped ? [[threadId,"test-run-"+stopAt,turn.id]] : []);
    assert.equal(turn.status,stopped ? "uncertain" : "answered");
    const state=turn.workflow as {paused:boolean;interrupt:string};
    assert.equal(state.paused,true);
    assert.equal(state.interrupt,stopped ? "stopped" : "finished");
    const treeBefore=git("-C",tree,"status","--short");
    const headBefore=git("-C",tree,"rev-parse","HEAD");
    assert.deepEqual(settlements,[]);
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,stopped?[threadId]:[],"Only the exact interrupted run is eligible");
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,stopped?[threadId]:[],"Idle polls must not repeat settlement");
    assert.equal(git("-C",tree,"rev-parse","HEAD"),headBefore);
    assert.equal(git("-C",tree,"status","--short"),treeBefore);
    if (stopAt===2) assert.match(readFileSync(tree+"/"+file,"utf8"),/unsaved local edits/);
    assert.equal(await db.buildChatTurn.count(),stopAt);
    assert.equal(sent.length,stopAt);
    const copy=stopped ? /T3 stopped this run/ : /finished before|finished despite|completed before/;
    await page.getByText(copy).first().waitFor({timeout:5000});
    assert.equal(await button("Stop current run").count(),0);
    if (stopped) {
      assert.equal(await button("Refresh task").count(),0);
      await button("Continue in Chats").click();
      await page.getByText(copy).first().waitFor({timeout:5000});
      assert.equal(await button("Stop current run").count(),0);
      assert.equal(await button("Refresh task").count(),0);
    }
    assert.doesNotMatch(await page.locator("body").innerText(),/private-thread|test-run-1/);
    return;
  }
  if (!automatic) {
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await page.getByText("One shared table needs a wrapper.").waitFor();
    const evidence=page.getByText(lostReply ? "Requested model only" : "T3 reported the requested model",{exact:true});
    await evidence.focus();
    await evidence.press("Enter");
    await page.getByText(/The reasoning level shows the requested setting/).waitFor();
    await button("Continue in Chats").click();
    await page.getByText("This task · "+(full?"Full access":"Supervised"),{exact:true}).waitFor({timeout:5000});
    if (scenario==="review") {
      assert.equal(sent.length,1);
      assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
      const old = await (await post({action:"read",threadId:id},"v3")).json();
      assert.equal(old.newTaskAccess,undefined);
      assert.equal(old.thread.taskAccess,undefined);
      assert.equal(old.thread.turns[0].taskAccess,undefined);
      const record = await db.buildChatTurn.findFirstOrThrow({where:{threadId:id}});
      assert.equal(record.taskAccess,"full-access");
    }
    if (recovery) {
      // A Mac upgrade changes the default for new tasks only.
      config.fullAccess = true;
      assert.equal(await poll(),false);
      assert.equal((await db.buildChatRelay.findFirstOrThrow()).taskAccess,"full-access");
      const revise = async (label: string, instruction: string, head: string) => {
        await button(label).click();
        await page.getByLabel("What should change?").fill(instruction);
        await button("Revise plan").click();
        await page.getByText("Waiting for the Mac…").waitFor();
        assert.equal(await poll(),true);
        assert.equal(await poll(),false);
        assert.ok(sent.at(-1)!.message.includes(instruction));
        assert.equal(git("-C",tree,"rev-parse","HEAD"),head);
        await page.clock.runFor(3500);
        await button("Approve plan and models").waitFor();
        await page.getByText("This task · Supervised",{exact:true}).waitFor({timeout:5000});
      };
      await revise("Request changes",correction,baseline);
      await button("Approve plan and models").click();
      await page.getByText("Waiting for the Mac…").waitFor();
      await interruptPoll(config,call,relay,secret,"before-turn");
      assert.equal(sent.length,3);
      assert.equal(await poll(),true, "The relay must resume the accepted implementation after process exit");
      assert.equal(sent.length,3);
      await interruptPoll(config,call,relay,secret,"after-turn");
      assert.equal(sent.length,4);
      assert.equal(await poll(),true,"The relay must resume verification after the receipt rename");
      assert.equal(sent.length,4);
      assert.equal(await poll(),false);
      await page.clock.runFor(3500);
      await button("Explain and replan").waitFor();
      const comparison = page.locator("details").filter({has:page.getByText("Compare with planned checks",{exact:true})});
      await comparison.locator("summary").press("Enter");
      await comparison.getByText(results[1].checks,{exact:true}).waitFor();
      assert.ok(!(await comparison.innerText()).includes(results[0].checks));
      assert.equal(await button("Push task branch").count(),0);
      assert.equal(await button("Request deployment").count(),0);
      const rejected = git("-C",tree,"rev-parse","HEAD");
      assert.notEqual(rejected,baseline);
      await revise("Explain and replan",repair,rejected);
      assert.equal(sent.length,5);
    }
    if (selectModels) {
      const control = page.getByText("Change models for this plan",{exact:true});
      await control.press("Enter");
      const step = page.getByRole("combobox",{name:/^Step 1 ·/});
      const verify = page.getByRole("combobox",{name:"Verification model",exact:true});
      assert.equal(await step.inputValue(),"astra-low");
      assert.equal(await verify.inputValue(),"sol-high");
      await step.selectOption("sol-medium");
      await button("Restore proposed models").click();
      assert.equal(await step.inputValue(),"astra-low");
      await step.selectOption("sol-medium");
      await verify.selectOption("astra-high");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      await control.press("Enter");
      const summary=page.getByRole("list",{name:"Model changes"});
      assert.match(await summary.innerText(),/Step 1 · Sol 6.2 · medium/);
      assert.match(await summary.innerText(),/Verification · Astra 6.3 · high/);
      assert.equal(sent.length,1);
      assert.equal(await db.buildChatTurn.count(),1);
      await button("Approve plan with selected models").click();
    } else await button("Approve plan and models").click();
    await page.getByText("Waiting for the Mac…").waitFor();
  }
  if (lostClaim) {
    // Drop the reply after the server commits the reservation. The Mac never
    // sees the claim, so it cannot tell the server to stop that assignment.
    await assert.rejects(runChatPoll(config,call,async (request, access) => {
      assert.equal(request.action,"poll");
      const assignment=await relay(request, access);
      assert.equal(assignment.workflow.stage,"implement");
      throw Error("Lost reservation");
    },secret),/Lost reservation/);
    const reserved=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:2}});
    assert.equal(reserved.status,"sending");
    assert.ok(reserved.claim);
    assert.equal(await poll(),false);
    assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:reserved.id}}),reserved);
    await db.$executeRaw`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '121 seconds'
      WHERE id=${reserved.id}::uuid`;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "BuildChatTurn" WHERE id=${reserved.id}::uuid FOR UPDATE`;
      assert.equal(await poll(),false);
      assert.equal((await tx.buildChatTurn.findUniqueOrThrow({where:{id:reserved.id}})).status,"sending");
    });
    assert.equal(await poll(),false);
    const retired=await db.buildChatTurn.findUniqueOrThrow({where:{id:reserved.id}});
    assert.equal(retired.status,"blocked");
    assert.equal(retired.claim,reserved.claim);
    const ticket={id:reserved.id,claim:reserved.claim,thread:threadId};
    await relay({...ticket,action:"release"},409,"full-access");
    assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:reserved.id}}),retired);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
  }
  if (scenario === "model-setup") {
    let releases = 0, checks = 0;
    await assert.rejects(runChatPoll(config, async (tool,args) => {
      const result = await call(tool,args);
      if (tool==="t3_thread_configure" && args.modelSelection) throw Error("Lost model reply");
      return result;
    }, async (request, access) => {
      if (request.action==="release") releases++;
      if (request.action==="check-model") {
        checks++;
        const before=await db.buildChatTurn.findUniqueOrThrow({where:{id:request.id}});
        await relay(request,409);
        await relay(request,409,"approval-required");
        await relay({...request,thread:"other"},409,access);
        await relay({...request,run:"other"},409,access);
        await relay({...request,model:models[0]},400,access);
        const result=await relay(request,access);
        assert.deepEqual(result,{route:"astra-low"});
        assert.deepEqual(await db.buildChatTurn.findUniqueOrThrow({where:{id:request.id}}),before);
        return result;
      }
      return relay(request, access);
    },secret),/Lost model reply/);
    assert.equal(releases,0);
    assert.equal(checks,1);
    assert.equal(selection.model,"gpt-6.3-astra");
  }
  if (lostClaim || scenario === "model-setup") {
    const last=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id},orderBy:{ordinal:"desc"}});
    assert.equal(last.status,"blocked");
    assert.equal(last.t3Thread,null);
    assert.equal(last.t3Run,null);
    assert.equal(await poll(),false);
    assert.equal(sent.length,1);
    await page.clock.runFor(3500);
    assert.equal(await button("Approve plan and models").count(),0);
    await page.getByText("T3 did not receive this step. You can request a new plan in this chat.").waitFor({timeout:5000});
    await button("Request a new plan").press("Enter",{timeout:5000});
    await page.getByText("Waiting for the Mac…").waitFor();
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(launches,1);
    assert.equal(sent.length,2);
    assert.ok(sent[1].message.includes("plan the remaining steps for my original request"));
    assert.equal(sent[1].model,models[1]);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),baseline);
    await page.clock.runFor(3500);
    await button("Approve plan and models").click({timeout:5000});
    await page.getByText("Waiting for the Mac…").waitFor();
    assert.equal(await poll(),true);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Push task branch").waitFor({timeout:5000});
    assert.equal(launches,1);
    assert.deepEqual(sent.map(s=>s.model),[models[1],models[1],models[1],models[0]]);
    return;
  }
  assert.equal(await poll(),true);
  if (badEdit) {
    const held=git("-C",tree,"rev-parse","HEAD");
    assert.notEqual(held,baseline);
    assert.equal(await poll(),false);
    assert.equal(sent.length,2);
    const turn=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:2}});
    assert.partialDeepStrictEqual(turn,{status:"answered",workflow:{head:held,base:baseline,result:{ok:false}}});
    const attempt={action:"send",threadId:id,turnId:randomUUID(),previous:turn.id,app:"estio",
      model:models[0],product:null,question:turn.question};
    for (const task of [{stage:"push",head:held},{stage:"verify",route:"sol-high",head:held}])
      assert.equal((await post({...attempt,task},"v3")).status,409);
    await page.clock.runFor(3500);
    await page.getByText("A local commit needs review.",{exact:true}).waitFor({timeout:5000});
    assert.equal(await button("Push task branch").count(),0);
    await button("Request a new plan").waitFor({timeout:5000});
    await button("Continue in Chats").click({timeout:5000});
    await page.getByRole("button",{name:"Request a new plan",exact:true,disabled:false}).press("Enter",{timeout:5000});
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),held);
    await page.clock.runFor(3500);
    assert.match(sent[2].message,/Inspect the full local diff first/);
    await button("Approve plan and models").click({timeout:5000});
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    assert.equal(await poll(),true);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Push task branch").waitFor({timeout:5000});
    const summary=page.getByRole("region",{name:"Push review"});
    await summary.getByText("Earlier edits in this task (1)").press("Enter");
    await summary.getByText(held.slice(0,12)).waitFor({timeout:5000});
    const records=await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
    assert.equal(launches,1);
    assert.equal(records.length,5);
    assert.equal(sent.length,5);
    assert.ok(records.every(row=>row.t3Thread===threadId && row.status==="answered"));
    assert.partialDeepStrictEqual(records[2].workflow,{stage:"plan",head:held,options:{mode:"review",push:false}});
    assert.partialDeepStrictEqual(records[4].workflow,{stage:"verify",base:baseline,result:{ok:true}});
    assert.doesNotMatch(JSON.stringify({records,sent}),/private-unusable-reply/);
    assert.doesNotMatch(await page.locator("body").innerText(),/private-unusable-reply|private-thread/);
    return;
  }
  if (scenario==="verify-setup" || earlySettlement) {
    const head=git("-C",tree,"rev-parse","HEAD");
    assert.notEqual(head,baseline);
    if(earlySettlement) {
      settlements.push(threadId);
      assert.equal(await runChatPoll(config,call,relay,secret),true);
    } else await assert.rejects(runChatPoll(config,async (tool,args)=>{
      const result=await call(tool,args);
      if(tool==="t3_thread_configure" && args.modelSelection) throw Error("Lost verification setup");
      return result;
    },relay,secret),/Lost verification setup/);
    const blocked=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:3}});
    assert.partialDeepStrictEqual(blocked,{status:"blocked",answer:null,t3Thread:null,t3Run:null,
      workflow:{stage:"verify",options:{push:true}}});
    assert.equal(await poll(),false);
    assert.equal(sent.length,2);
    await page.clock.runFor(3500);
    if(earlySettlement) {
      await page.getByText(/T3 marked this thread as settled/).waitFor({timeout:5000});
      const old=await (await legacySettlement(id)).json();
      assert.equal(old.thread.reopen,undefined);
      assert.equal((await post({action:"reopen-thread",threadId:id,turnId:blocked.id},"v3")).status,409);
      assert.equal((await reopenRequest(id,randomUUID())).status,409);
      assert.deepEqual(reopened,[]);
      assert.equal(await relay({action:"settle-next",allowReopen:true}),null);
      await button("Reopen in T3").press("Enter");
      const checkStatus=button("Check thread status");
      await checkStatus.waitFor({timeout:5000});
      assert.equal(await button("Run planned checks").isDisabled(),true);
      assert.equal(await relay({action:"settle-next"}),null);
      assert.equal((await reopenRequest(id,blocked.id)).status,409,"Another tab cannot reopen twice");
      assert.equal((await post({action:"send",threadId:id,turnId:randomUUID(),previous:blocked.id,app:"estio",
        model:models[0],product:null,question:blocked.question,task:{stage:"verify",route:"sol-high",head,recheck:true}},"v3")).status,409);
      if(scenario==="reopen-revoked") {
        const job=await relay({action:"settle-next",allowReopen:true});
        assert.equal(job.reopen,true);
        const ticket={id:job.id,conversation:id,claim:job.claim};
        assert.equal(await relay({action:"settle-next",allowReopen:true}),null);
        await relay({action:"settle-check",...ticket},409);
        await relay({action:"reopen-check",...ticket,claim:randomUUID()},409);
        await relay({action:"reopen-result",...ticket,claim:randomUUID(),open:true},409);
        await relay({action:"reopen-result",...ticket,open:true},409);
        sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
        await relay({action:"reopen-check",...ticket},409);
        await relay({action:"reopen-result",...ticket,open:true},409);
        assert.equal((await reopenRequest(id,blocked.id)).status,403);
        assert.deepEqual(reopened,[]);
        assert.deepEqual(settlements,[threadId]);
        assert.equal(sent.length,2);
        return;
      }
      assert.equal(await poll(),false);
      assert.deepEqual(reopened,[threadId]);
      assert.equal(reopenReplayRejected,true);
      assert.equal(await poll(),false);
      assert.deepEqual(reopened,[threadId]);
      assert.equal(sent.length,2);
      assert.equal(await db.buildChatTurn.count(),3);
      await page.clock.runFor(6500);
      await page.getByText(/Mac confirmed the original T3 thread is open/).waitFor({timeout:5000});
      assert.equal((await reopenRequest(id,blocked.id)).status,409);
    }
    const resume=button("Run planned checks");
    await resume.waitFor({timeout:5000});
    assert.equal(await button("Push task branch").count(),0);
    const attempt={action:"send",threadId:id,turnId:randomUUID(),previous:blocked.id,app:"estio",
      model:models[0],product:null,question:blocked.question};
    const check={stage:"verify",route:"sol-high",head,recheck:true};
    for (const task of [{...check,head:baseline},{...check,route:"sol-low"},{stage:"push",head}])
      assert.equal((await post({...attempt,task},"v3")).status,409);
    // A held browser tab must never override a later delivery record.
    sql("-c",`UPDATE "BuildChatTurn" SET status='uncertain' WHERE id='${blocked.id}'`);
    assert.equal((await post({...attempt,task:check},"v3")).status,409);
    sql("-c",`UPDATE "BuildChatTurn" SET status='blocked' WHERE id='${blocked.id}'`);
    assert.equal(await db.buildChatTurn.count(),3);
    const request=page.waitForRequest(r=>r.url().endsWith("/api/build/owner-chat") &&
      r.postDataJSON()?.task?.recheck===true,{timeout:5000});
    await resume.press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    const body=(await request).postDataJSON();
    assert.deepEqual(body.task,{stage:"verify",route:"sol-high",head,recheck:true});
    assert.equal((await post(body,"v3")).status,200);
    assert.equal((await post({...body,turnId:randomUUID()},"v3")).status,409);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(launches,1);
    assert.equal(sent.length,3);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),head);
    assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:blocked.id}}),blocked);
    await page.clock.runFor(3500);
    await button("Continue in Chats").click({timeout:5000});
    const review=page.getByRole("region",{name:"Push review"});
    await review.getByText(results[2].checks,{exact:true}).waitFor({timeout:5000});
    assert.equal(await review.getByText(/Earlier edits in this task|Earlier failed checks/).count(),0);
    assert.equal(await button("Push task branch").count(),1);
    const snapshot=chatSnapshot.parse(await (await post({action:"list"},"v2")).json());
    assert.deepEqual(snapshot.changes!.find(c=>c.thread===id)?.verification,{outcome:"passed",checks:results[2].checks});
    assert.equal(await db.buildChatTurn.count(),4);
    return;
  }
  if (reverted) {
    assert.equal(await poll(),true);
    const head=git("-C",tree,"rev-parse","HEAD");
    assert.notEqual(head,baseline);
    assert.equal(git("-C",tree,"diff","--name-only",baseline,head),"");
    assert.equal(await poll(),true);
    const records=await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
    assert.deepEqual(records.map(row=>row.status),["answered","answered","answered","answered"]);
    assert.partialDeepStrictEqual(records[3].workflow,{stage:"verify",head,base:baseline,options:{push:true},result:{ok:false}});
    assert.equal(await poll(),false);
    assert.equal(sent.length,4);
    assert.equal(launches,1);
    await page.clock.runFor(3500);
    await page.getByText("The final files match the start of this task.",{exact:true}).waitFor({timeout:5000});
    await button("Continue in Chats").click({timeout:5000});
    await button("Explain and replan").waitFor({timeout:5000});
    for (const label of ["Push task branch","Verify again","Request deployment"])
      assert.equal(await button(label).count(),0);
    const snapshot=chatSnapshot.parse(await (await post({action:"list"},"v2")).json());
    assert.equal(snapshot.changes!.find(c=>c.thread===id)?.verification?.outcome,"failed");
    results.push({...results[0],what:"Keep the phone layout through both steps"});
    stages.splice(4,0,"plan");
    await button("Explain and replan").press("Enter");
    await page.getByLabel("What should change?").fill("Keep the phone layout in the final commit.");
    await button("Revise plan").click();
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Approve plan and models").waitFor({timeout:5000});
    assert.equal(launches,1);
    assert.equal(sent.length,5);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),head);
    const revision=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id},orderBy:{ordinal:"desc"}});
    assert.partialDeepStrictEqual(revision,{status:"answered",t3Thread:threadId,
      workflow:{stage:"plan",head,base:baseline,options:{mode:"review",push:false}}});
    return;
  }
  if (badVerification && !recheck) {
    const head=git("-C",tree,"rev-parse","HEAD");
    assert.notEqual(head,baseline);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(sent.length,3);
    await page.clock.runFor(3500);
    await page.getByText("DearBuild could not read the verification report.",{exact:true}).waitFor({timeout:5000});
    assert.equal(await button("Push task branch").count(),0);
    assert.equal(await button("Request deployment").count(),0);
    await button("Continue in Chats").click({timeout:5000});
    const comparison=page.locator("details").filter({has:page.getByText("Compare with planned checks",{exact:true})});
    await comparison.locator("summary").press("Enter",{timeout:5000});
    await comparison.getByText(results[0].checks,{exact:true}).waitFor({timeout:5000});
    await button("Explain and replan").press("Enter");
    await page.getByLabel("What should change?").fill("Add a regression test and verify again.");
    await button("Revise plan").click();
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Approve plan and models").waitFor({timeout:5000});
    const records=await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
    assert.equal(records.length,4);
    assert.equal(launches,1);
    assert.equal(sent.length,4);
    assert.ok(records.every(row=>row.t3Thread===threadId && row.status==="answered"));
    assert.partialDeepStrictEqual(records[2].workflow,{stage:"verify",head,options:{push:true},result:{ok:false}});
    assert.partialDeepStrictEqual(records[3].workflow,{stage:"plan",head,options:{mode:"review",push:false}});
    assert.doesNotMatch(JSON.stringify({records,sent}),/private-unusable-reply/);
    assert.doesNotMatch(await page.locator("body").innerText(),/private-unusable-reply|private-thread/);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),head);
    return;
  }
  if (lateRead) {
    await interruptPoll(config,call,relay,secret);
    const turn=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:3}});
    assert.equal(turn.status,"sending");
    sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp()-interval '16 minutes' WHERE id='${turn.id}'`);
    await page.clock.runFor(3500);
    await page.getByText("The Mac could not confirm delivery.").waitFor({timeout:5000});
    const ticket={id:turn.id,claim:turn.claim};
    const resume={action:"resume",...ticket,thread:threadId,run:"test-run-3"};
    const denied={ok:false};
    const allowed={ok:false,completedOnly:{id:turn.id,thread:threadId,run:resume.run}};
    assert.deepEqual(await relay({...resume,run:undefined}),denied);
    assert.deepEqual(await relay({...resume,thread:"other-thread"}),denied);
    assert.deepEqual(await relay({...resume,claim:randomUUID()}),denied);
    await relay({action:"heartbeat",...ticket},409);
    const stale=await db.buildChatTurn.findUniqueOrThrow({where:{id:turn.id}});
    assert.deepEqual(await relay(resume),allowed);
    assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:turn.id}}),stale);
    if (scenario==="late-revoked") {
      sql("-c",`UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
      assert.deepEqual(await relay(resume),denied);
      let reads=0;
      await assert.rejects(runChatPoll(config,async()=>{reads++; throw Error("Unexpected read");},relay,secret),
        /no longer authorized/);
      assert.equal(reads,0);
      assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:turn.id}}),stale);
      return;
    }
    if (scenario==="late-waiting") {
      // A heartbeat before the disconnect can also bind the server to the run.
      sql("-c",`UPDATE "BuildChatTurn" SET "t3Run"='test-run-3',created=clock_timestamp()-interval '91 minutes' WHERE id='${turn.id}'`);
      assert.deepEqual(await relay(resume),denied);
      sql("-c",`UPDATE "BuildChatTurn" SET created=clock_timestamp()-interval '20 minutes' WHERE id='${turn.id}'`);
      assert.deepEqual(await relay({...resume,run:"other-run"}),denied);
      assert.deepEqual(await relay(resume),allowed);
    }
    const seen:string[]=[];
    let waits=0;
    async function readResult() {
      return runChatPoll(config,async(tool,args)=>{
        if(tool==="t3_thread_wait"){
          waits++;
          assert.equal(args.runId,resume.run);
          assert.equal(args.threadId,threadId);
          assert.equal(args.untilDelegatedWorkSettled,true);
          return {runId:resume.run,status:scenario==="late-waiting"?"waiting":"completed",timedOut:false};
        }
        assert.ok(["t3_project_list","orchestrator_capabilities","t3_thread_list","t3_thread_read","t3_thread_configure"].includes(tool),tool);
        if(tool==="t3_thread_configure") assert.deepEqual(args,{threadId});
        return call(tool,args);
      },async (request, access)=>{
        seen.push(request.action);
        if(request.action==="finish") assert.equal(request.receiptOnly,true);
        return relay(request, access);
      },secret);
    }
    if (scenario==="late-waiting") {
      await assert.rejects(readResult(),/Unverified DearBuild connection or result/);
      assert.deepEqual(seen,["resume","stop"]);
      assert.equal(waits,1);
      assert.equal((await db.buildChatTurn.findUniqueOrThrow({where:{id:turn.id}})).status,"uncertain");
      assert.deepEqual(await relay(resume),denied);
      assert.equal(await db.buildChatTurn.count(),3);
      assert.equal(sent.length,3);
      return;
    }
    // A restart and a server clock correction cannot lift the pause.
    await assert.rejects(runChatPoll(config,async tool=>{
      assert.equal(tool,"t3_project_list");
      throw Error("Provider offline");
    },relay,secret),/Provider offline/);
    sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp() WHERE id='${turn.id}'`);
    assert.equal(await readResult(),true);
    assert.deepEqual(seen,["resume","finish"]);
    assert.equal(waits,1);
    const answered=await db.buildChatTurn.findUniqueOrThrow({where:{id:turn.id}});
    assert.equal(answered.status,"answered");
    assert.partialDeepStrictEqual(answered.workflow,{stage:"verify",paused:true,options:{push:true},result:{ok:true}});
    assert.equal(await db.buildChatTurn.count(),3);
    assert.equal(sent.length,3);
    assert.equal(launches,1);
    await button("Refresh task").click({timeout:5000});
    await page.getByText("Verified the wrapper",{exact:true}).waitFor({timeout:5000});
    await page.getByText(/Paused. Request a revised plan/).waitFor({timeout:5000});
    assert.equal(await button("Push task branch").count(),0);
    return;
  }
  if (scenario==="late-result") {
    const attempts:unknown[]=[];
    await assert.rejects(runChatPoll(config,call,async (request, access)=>{
      if (request.action==="finish") {
        attempts.push(request);
        throw Error("Verification upload offline");
      }
      return relay(request, access);
    },secret),/Verification upload offline/);
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0],attempts[1]);
    const file=directory+"/pending-chat-finish.json";
    const receipt=privateRecord(file,projectId,secret,"DearBuild chat finish v1");
    const saved=receipt.read() as {at:number;finish:object};
    assert.deepEqual(saved.finish,JSON.parse(JSON.stringify(attempts[0])));
    receipt.save({...saved,at:Date.now()-16*60_000});
    const turn=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:3}});
    assert.equal(turn.status,"sending");
    assert.equal(turn.answer,null);
    sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp()-interval '16 minutes' WHERE id='${turn.id}'`);
    await page.clock.runFor(3500);
    await page.getByText("The Mac could not confirm delivery.").waitFor({timeout:5000});
    const noT3=async()=>{ throw Error("Unexpected T3 call during recovery"); };
    const seen:string[]=[];
    async function recover(drop:boolean) {
      return runChatPoll(config,noT3,async request=>{
        seen.push(request.action);
        if (request.action==="check-finish") {
          assert.deepEqual(request,{action:"check-finish",id:turn.id,claim:turn.claim,thread:threadId,run:"test-run-3"});
          if(!drop) assert.deepEqual(await relay({...request,run:"wrong-run"}),{receipt:"denied"});
          const permission=await relay(request);
          // Simulate a clock correction after authorization. Recovery must still pause.
          if(drop) sql("-c",`UPDATE "BuildChatTurn" SET updated=clock_timestamp() WHERE id='${turn.id}'`);
          return permission;
        }
        assert.deepEqual(request,{...saved.finish,receiptOnly:true});
        const response=await relay(request);
        if(drop) throw Error("Lost recovery reply");
        return response;
      },secret);
    }
    await assert.rejects(recover(true),/Lost recovery reply/);
    assert.equal(await db.buildChatTurn.count(),3);
    const answered=await db.buildChatTurn.findUniqueOrThrow({where:{id:turn.id}});
    assert.equal(answered.status,"answered");
    assert.partialDeepStrictEqual(answered.workflow,{stage:"verify",paused:true,options:{push:true},result:{ok:true}});
    assert.equal(await recover(false),true);
    assert.deepEqual(seen,["check-finish","finish","check-finish","finish"]);
    assert.equal(receipt.read(),undefined);
    assert.deepEqual(await db.buildChatTurn.findUnique({where:{id:turn.id}}),answered);
    assert.equal(await poll(),false);
    assert.equal(await db.buildChatTurn.count(),3);
    assert.equal(sent.length,3);
    assert.equal(launches,1);
    await button("Refresh task").click({timeout:5000});
    await page.getByText("Verified the wrapper",{exact:true}).waitFor({timeout:5000});
    await page.getByText(/Paused. Request a revised plan/).waitFor({timeout:5000});
    assert.equal(await button("Push task branch").count(),0);
    return;
  }
  assert.equal(await poll(),true);
  if (scenario==="review") assert.ok(checkedAccessConflict);
  if (recheck) {
    assert.equal(await poll(),false);
    assert.equal(sent.length,3);
    await page.clock.runFor(3500);
    const head=git("-C",tree,"rev-parse","HEAD");
    await button("Verify again").waitFor({timeout:5000});
    await page.setViewportSize({width:1440,height:900});
    await button("Verify again").focus();
    assert.ok(await button("Verify again").evaluate(node=>document.activeElement===node &&
      node.getBoundingClientRect().right<=innerWidth && document.documentElement.scrollWidth<=innerWidth));
    await page.setViewportSize({width:390,height:844});
    assert.equal(await button("Push task branch").count(),0);
    const previous=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:3}});
    assert.partialDeepStrictEqual(previous.workflow,{stage:"verify",head,result:{ok:false}});
    assert.doesNotMatch(JSON.stringify(previous),/private-unusable-reply/);
    for (const task of [
      {stage:"verify",route:"sol-low",head,recheck:true},
      {stage:"verify",route:"sol-high",head:baseline,recheck:true},
      {stage:"verify",route:"sol-high",head},
      {stage:"push",head},
    ]) {
      const response=await post({action:"send",threadId:id,turnId:randomUUID(),previous:previous.id,
        app:"estio",model:models[0],product:null,task,question:previous.question},"v3");
      assert.equal(response.status,409);
    }
    assert.equal(await db.buildChatTurn.count(),3);
    const request=page.waitForRequest(r=>r.url().endsWith("/api/build/owner-chat") &&
      r.postDataJSON()?.task?.recheck===true,{timeout:5000});
    await button("Verify again").press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    const body=(await request).postDataJSON();
    assert.deepEqual(body.task,{stage:"verify",route:"sol-high",head,recheck:true});
    assert.equal((await post(body,"v3")).status,200);
    assert.equal((await post({...body,turnId:randomUUID()},"v3")).status,409);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(sent.length,4);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),head);
    assert.doesNotMatch(sent[3].message,/private-unusable-reply/);
    await page.clock.runFor(3500);
    await button("Continue in Chats").click({timeout:5000});
    const review=page.getByRole("region",{name:"Push review"});
    await review.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
    await review.getByText("Earlier failed checks on this commit (1)").press("Enter");
    await review.getByText(/DearBuild could not read the verification report/).waitFor();
    assert.equal(await review.getByText(/Earlier edits in this task/).count(),0);
    assert.equal(await button("Verify again").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
  if (!automatic) {
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    await button("Push task branch").waitFor();
    await button("Jump to latest step").press("Enter");
    const latest=page.getByRole("article",{name:"Latest task step"});
    assert.ok(await latest.evaluate(node=>document.activeElement===node && node.getBoundingClientRect().top<innerHeight));
    assert.equal(await button("Push task branch").isEnabled(),true);
  }
  assert.equal(launches,1);
  assert.deepEqual(sent.map(s=>[s.model,s.effort]), stages.slice(0,-2).map(stage=>
    stage==="plan" ? [models[1],"high"] :
      selectModels ? (stage==="verify" ? [models[1],"high"] : [models[0],"medium"]) :
      stage==="verify" ? [models[0],"high"] : [models[1],"low"]));
  const result = chatSnapshot.parse(await (await post({action:"read", threadId:id})).json());
  const allTurns = result.thread!.turns;
  const detailed = chatSnapshot.parse(await (await post({action:"read", threadId:id},"v2")).json());
  assert.deepEqual(detailed.thread!.turns.map(turn=>turn.workflow?.modelReported),
    allTurns.map((turn,i)=>turn.status!=="answered" || (lostReply && i===0) ? undefined : true));
  assert.ok(allTurns.every(turn=>!turn.workflow?.modelReported));
  if (recovery) {
    assert.equal(allTurns[3].workflow?.result?.ok,false);
    assert.equal(allTurns[4].workflow?.revising,true);
    assert.equal(allTurns[4].workflow?.base,baseline);
    assert.equal(allTurns[4].workflow?.head,allTurns[2].workflow?.head);
    assert.notEqual(allTurns[4].workflow?.head,allTurns[5].workflow?.head);
    const summary=page.getByRole("region",{name:"Push review"});
    await summary.getByText(results[4].checks,{exact:true}).waitFor();
    assert.ok(!(await summary.innerText()).includes(results[1].checks));
    await summary.getByText("Earlier edits in this task (1)").press("Enter");
    await summary.getByText(allTurns[2].workflow!.head!.slice(0,12),{exact:true}).waitFor();
    assert.ok((await summary.innerText()).includes(allTurns[5].workflow!.head!.slice(0,12)));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
  if (selectModels) {
    assert.equal(allTurns[0].workflow?.modelPlan?.steps[0].route,"astra-low");
    assert.equal(allTurns[0].workflow?.modelPlan?.verify.route,"sol-high");
    assert.match(allTurns[1].question,/Step 1 · Sol 6.2 · medium.*Verification · Astra 6.3 · high/);
    assert.deepEqual(allTurns[1].workflow?.options,allTurns[0].workflow?.options);
    assert.equal(allTurns[2].workflow?.route,"astra-high");
  }
  const turns = recovery ? allTurns.slice(4) : allTurns;
  assert.deepEqual(turns.map(turn=>[turn.status,turn.workflow?.stage]),
    [["answered","plan"],["answered","implement"],["answered","verify"],...(recheck ? [["answered","verify"]] : automatic ? [["queued","push"]] : [])]);
  assert.equal(turns[0].workflow?.base,baseline);
  if (!recovery) assert.equal(turns[0].workflow?.head,baseline);
  const changed = git("-C",tree,"rev-parse","HEAD");
  assert.notEqual(changed,baseline);
  assert.equal(turns[1].workflow?.head,changed);
  assert.equal(turns[2].workflow?.head,changed);
  assert.equal(git("-C",root,"rev-parse","HEAD"),baseline);
  // An idle poll cannot grant a push. Model responses never run Git push,
  // merge, or any release script. The task repository stays on the same head.
  if (!automatic || recheck) assert.equal(await poll(),false);
  if (throughVerification) {
    assert.equal(turns[2].workflow?.result?.ok,true);
    assert.equal(await db.buildChatTurn.count(),3);
    return;
  }
  if (secondReview) {
    await page.getByText("Get a second opinion before push",{exact:true}).press("Enter");
    await page.getByRole("combobox",{name:"Second reviewer"}).selectOption("astra-high");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await db.buildChatTurn.count(),3);
    const original = turns[2];
    const task = {stage:"verify",route:"astra-high",head:changed,secondReview:true};
    const input = {action:"send",threadId:id,turnId:randomUUID(),previous:original.id,
      app:"estio",model:models[1],product:null,task,question:original.question};
    assert.equal((await post(input,"v3")).status,409);
    assert.equal(await db.buildChatTurn.count(),3);
    results.push({...results[2],ok:!finding,what:"Fresh review complete",
      checks:finding ? "The keyboard cannot reach the end of the table." : "Independently checked the responsive layout."});
    stages.splice(3,0,"verify");
    const request = page.waitForRequest(r=>r.url().endsWith("/api/build/owner-chat") &&
      r.postDataJSON()?.task?.secondReview===true,{timeout:5000});
    await button("Request second review").press("Enter");
    await page.getByText("Waiting for the Mac…").waitFor({timeout:5000});
    const body = (await request).postDataJSON();
    assert.deepEqual(body.task,task);
    assert.equal((await post(body,"v3")).status,200);
    assert.equal((await post({...body,turnId:randomUUID()},"v3")).status,409);
    assert.equal(await button("Push task branch").count(),0);
    assert.equal(await poll(),true);
    assert.equal(await poll(),false);
    assert.equal(sent.length,4);
    assert.equal(sent[3].model,models[1]);
    assert.equal(sent[3].effort,"high");
    assert.match(sent[3].message,/Use a fresh review subagent/);
    assert.doesNotMatch(sent[3].message,/Inspected the committed component/);
    assert.equal(git("-C",tree,"rev-parse","HEAD"),changed);
    assert.equal(launches,1);
    const checked = chatSnapshot.parse(await (await post({action:"read", threadId:id},"v2")).json());
    const latest = checked.thread!.turns.at(-1)!;
    assert.equal(latest.workflow?.delegation,"confirmed");
    assert.equal(latest.workflow?.options.push,false);
    assert.equal(latest.workflow?.head,changed);
    assert.equal(await db.buildChatTurn.count(),4);
    const snapshot=chatSnapshot.parse(await (await post({action:"list"},"v2")).json());
    assert.deepEqual(snapshot.changes!.find(c=>c.thread===id)?.verification,
      {outcome:finding?"failed":"passed",checks:results[3].checks});
    await page.clock.runFor(3500);
    if (finding) {
      await button("Verify again").waitFor({timeout:5000});
      await page.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
      assert.equal(await button("Push task branch").count(),0);
      assert.equal(await button("Request deployment").count(),0);
      for (const previous of [original.id,latest.id]) {
        const push = {...input,previous,task:{stage:"push",head:changed},question:"Push branch · "+changed.slice(0,9)};
        assert.equal((await post(push,"v3")).status,409);
      }
      assert.equal(await db.buildChatTurn.count(),4);
      assert.equal(await poll(),false);
      return;
    }
    const review = page.getByRole("region",{name:"Push review"});
    await review.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
    await review.getByText("Earlier passing checks on this commit (1)").press("Enter");
    await review.getByText(/Inspected the committed component/).waitFor({timeout:5000});
    if (closeReview) {
      assert.deepEqual(settlements,[],"A passing check alone cannot close either thread");
      await button("Finish locally").press("Enter");
      await button("Confirm finish").press("Enter");
      await page.getByText("Finished locally. No push was requested.",{exact:true}).waitFor({timeout:5000});
      const receipt=async()=> (await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:1}})).t3Settlement;
      await button("Check status").waitFor({timeout:5000});
      assert.equal(await poll(),false);
      assert.deepEqual(settlements,[],"A pin visible only in the project list protects both threads");
      assert.deepEqual(await receipt(),{state:"review",hold:"pinned"});
      await button("Check status").press("Enter");
      await page.getByText(/The Mac found a pinned T3 thread.*unpin it in T3 first/).waitFor({timeout:5000});
      assert.equal(await page.getByText(/T3 settlement unconfirmed/).count(),0);
      await button("Chats").click();
      if (await button("Back to chats").isVisible()) await button("Back to chats").click();
      await button("T3 follow-up").press("Enter",{timeout:3500});
      const held = page.locator('[data-chat-id="' + id + '"]');
      await held.getByText(/Finished locally.*Pinned in T3/).waitFor({timeout:5000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      await held.press("Enter");
      await page.getByText(/The Mac found a pinned T3 thread/).waitFor({timeout:5000});
      assert.deepEqual(await receipt(),{state:"review",hold:"pinned"});
      reviewerPinned=false;
      assert.equal(await poll(),false);
      assert.deepEqual(settlements,[],"Removing a pin cannot itself authorize a retry");
      await button("Check and settle in T3").press("Enter");
      await button("Check status").waitFor({timeout:5000});
      assert.equal(await poll(),false);
      assert.deepEqual(settlements,["reviewer",threadId],"Read the lost child result before settling the parent");
      assert.deepEqual(await receipt(),{state:"settled"});
      await button("Check status").press("Enter");
      await page.getByText(/T3 thread settled/).waitFor({timeout:5000});
      await button("Back to chats").press("Enter");
      await page.getByText("No closed tasks need T3 follow-up.").waitFor({timeout:5000});
      assert.equal(await held.count(),0);
      await button("All chats").press("Enter");
      await held.waitFor({timeout:5000});
      assert.equal(await button("Push task branch").count(),0);
      assert.equal(await poll(),false);
      assert.deepEqual(settlements,["reviewer",threadId]);
      assert.equal(sent.length,4);
      assert.equal(launches,1);
      assert.equal(await db.buildChatTurn.count(),4);
      assert.equal(await db.buildJob.count(),0);
      assert.equal(git("-C",tree,"rev-parse","HEAD"),changed);
      return;
    }
  }
  origin=offlineTaskRef(t,directory,branch);
  results.push({...base,what:"Recorded branch",checks:"Check the exact ref.",steps:[]});
  if (!automatic || recheck) {
    await button("Push task branch").click();
    await page.getByText("Waiting for the Mac…").waitFor();
    if (scenario==="review") {
      const stale={action:"finish-local",threadId:id,turnId:turns[2].id,head:changed};
      assert.equal((await post(stale,"v3")).status,409);
    }
  }
  if (automatic && !recheck) {
    // Drop the final result read after T3 accepted the push. The next poll
    // must verify that same run without issuing another instruction.
    await assert.rejects(runChatPoll(config,async (tool,args) => {
      if(tool==="t3_thread_read" && args.maxCharsPerItem===20000 && sent.length===4)
        throw Error("Lost push result read");
      return call(tool,args);
    },relay,secret),/Lost push result read/);
    assert.equal(sent.length,4);
    assert.equal((await db.buildChatTurn.findFirstOrThrow({where:{ordinal:4}})).status,"sending");
    assert.deepEqual(origin.reads(),[]);
  }
  const published={revision:"7".repeat(40),buildId:"published",fingerprint:"a".repeat(64),slot:"blue",
    at:"2026-12-21T11:00:00+00:00"} as const;
  const previous={...published,revision:baseline,buildId:"earlier",slot:"green",at:"2026-12-21T10:00:00+00:00"} as const;
  const parents=git("-C",tree,"rev-list","--parents","--topo-order",changed);
  const archive=JSON.stringify({head:published.revision,buildId:published.buildId,fingerprint:published.fingerprint,
    parents:published.revision+" "+baseline+" "+changed+"\n"+parents});
  const publish = async () => {
    await web.publish(published,previous);
    writeFileSync(web.artifact("dearbuild-parents.json"),archive);
  };
  const rollback = async () => {
    await web.publish({...previous,at:"2026-12-21T12:00:00+00:00"},published);
    await web.archivePreviousGraph(archive);
    writeFileSync(web.artifact("dearbuild-parents.json"),JSON.stringify({
      head:baseline,buildId:previous.buildId,fingerprint:previous.fingerprint,
      parents:git("-C",root,"rev-list","--parents","--topo-order",baseline)}));
  };
  if (checkBranch) {
    const status = async () => (await db.buildChatTurn.findFirstOrThrow({where:{ordinal:4}})).status;
    origin.unavailable();
    const failures = scenario==="branch-mismatch" ? 1 : 2;
    for (let i=1;i<=failures;i++) {
      await assert.rejects(poll());
      assert.equal(await status(),"sending");
      assert.deepEqual(origin.reads(),Array(i).fill("refs/heads/"+branch));
      assert.equal(sent.length,4);
    }
    if (scenario==="branch-recovered") {
      origin.record(changed);
      assert.equal(await poll(),true);
      assert.equal(await status(),"answered");
    } else {
      if (scenario==="branch-mismatch") origin.record(baseline);
      await assert.rejects(poll());
      assert.equal(await status(),"uncertain");
    }
    assert.equal(await poll(),false);
    await page.clock.runFor(3500);
    if (scenario==="branch-recovered") await button("Request deployment").waitFor();
    else {
      assert.equal(await button("Request deployment").count(),0);
      assert.equal(await button("Finish after push").count(),0);
    }
    assert.equal(await button("Push task branch").count(),0);
    assert.deepEqual(origin.reads(),Array(failures+1).fill("refs/heads/"+branch));
    assert.equal(sent.length,4);
    if (scenario==="branch-outage") {
      const saved = await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
      const read = async (enabled=true) => chatSnapshot.parse(await (await post(
        {action:"read", threadId:id},"v3",undefined,"v1",undefined,undefined,enabled)).json());
      const initial=await read();
      assert.equal(initial.thread?.publication,undefined);
      assert.equal(initial.threads[0].task?.label,"Push unconfirmed · Check release history");
      const push=initial.thread!.turns.at(-1)!;
      const rejectAnotherSend=async () => {
        for (const stage of ["push","ship"] as const) {
          const response=await post({action:"send", threadId:id, turnId:randomUUID(), previous:push.id,
            app:initial.threads[0].app,model:initial.threads[0].model,product:null,
            task:{stage,head:changed},question:taskText({...push.workflow!,stage})},"v3");
          assert.equal(response.status,409);
        }
      };
      await rejectAnotherSend();
      await publish();
      const current=await read();
      assert.equal(current.thread?.publication?.head,changed);
      assert.equal(current.thread?.publication?.included,"yes");
      assert.equal(current.thread?.turns.at(-1)?.status,"uncertain");
      assert.equal(current.changes?.find(row=>row.revision===changed)?.state,"published");
      assert.equal((await read(false)).thread?.publication,undefined);
      const detail=current.thread!;
      const valid = (turns:typeof detail.turns) => chatSnapshot.safeParse({...current,thread:{...detail,turns}}).success;
      assert.equal(valid(detail.turns.filter(t=>t.workflow?.stage!=="verify")),false);
      assert.equal(valid(detail.turns.map(t=>t.workflow?.stage==="push" ?
        {...t,workflow:{...t.workflow,head:baseline}} : t)),false);
      assert.equal(valid(detail.turns.map(t=>t.workflow?.stage==="push" ?
        {...t,workflow:{...t.workflow,base:changed}} : t)),false);
      assert.equal(chatSnapshot.safeParse({...current,thread:{...detail,
        publication:{...detail.publication,head:baseline}}}).success,false);
      const panel=page.getByRole("region",{name:"Release status"});
      await panel.getByText("Push unconfirmed",{exact:true}).waitFor({timeout:5000});
      await panel.getByText("No matching publication is visible yet.").waitFor();
      await button("Refresh task").press("Enter");
      await panel.getByText("Published in 777777777777").waitFor({timeout:5000});
      await panel.getByText("This commit is in the current release history.").waitFor();
      await rollback();
      await button("Refresh task").click();
      await panel.getByText("Commit excluded in "+baseline.slice(0,12)).waitFor({timeout:5000});
      await panel.getByText("Push unconfirmed",{exact:true}).waitFor();
      const reopened=await session(390);
      const inbox=reopened.page.getByRole("region",{name:"Needs you",exact:true});
      await inbox.getByRole("button",{name:/Push unconfirmed.*platform overview/i}).press("Enter",{timeout:5000});
      const reopenedPanel=reopened.page.getByRole("region",{name:"Release status"});
      await reopenedPanel.getByText("This commit is outside the current release history.").waitFor({timeout:5000});
      await reopenedPanel.getByText(/This does not confirm the push/).waitFor();
      assert.equal(await reopened.page.getByRole("button",{name:/Push task branch|Request deployment/}).count(),0);
      await reopened.page.close();
      await rejectAnotherSend();
      assert.equal(await button("Push task branch").count(),0);
      assert.equal(await button("Request deployment").count(),0);
      assert.equal(await status(),"uncertain");
      assert.deepEqual(await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}}),saved);
      assert.equal(await poll(),false);
      assert.equal(sent.length,4);
      assert.equal(origin.reads().length,3);
    }
    return;
  }
  assert.equal(await poll(),true);
  assert.deepEqual(origin.reads(),["refs/heads/"+branch]);
  const pushed = chatSnapshot.parse(await (await post({action:"read", threadId:id},"v2")).json());
  assert.equal(pushed.thread!.turns.at(-1)?.workflow?.modelReported,true);
  assert.equal(await poll(),false);
  await page.clock.runFor(3500);
  const release = button("Request deployment");
  await release.waitFor();
  assert.ok(await release.isDisabled());
  if (secondReview) {
    const review = page.getByRole("region",{name:"Release review"});
    await review.getByText("Earlier passing checks on this commit (1)").waitFor({timeout:5000});
    await review.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
    assert.equal(sent.length,5);
    assert.equal(await poll(),false);
    return;
  }
  if (recheck) {
    const review=page.getByRole("region",{name:"Release review"});
    await review.getByText("Earlier failed checks on this commit (1)").waitFor({timeout:5000});
    await review.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
  }
  assert.equal(sent.length,stages.length-1);
  if (autonomousRelease || recheck) {
    const verification=results[recheck?3:2];
    await page.getByRole("region",{name:"Release review"}).getByText(verification.checks,{exact:true}).waitFor({timeout:5000});
    const snapshot = chatSnapshot.parse(await (await post({action:"list"},"v3")).json());
    assert.deepEqual(snapshot.changes!.find(change => change.thread === id)?.verification,
      {outcome:"passed",checks:verification.checks});
    const {page: work}=await session(390);
    await work.getByRole("button",{name:"Work",exact:true}).click();
    await work.getByRole("region",{name:"Active tasks"}).getByRole("button",{name:/platform overview/i}).click();
    const history=work.getByRole("region",{name:"Task history"});
    await history.getByText(/Pushed .*Publication unconfirmed/).waitFor({timeout:5000});
    assert.match(await history.innerText(),recheck?/Owner review · Started in Autonomous/:/Estio · Autonomous/);
    if(recheck){
      await history.getByText("2 verification attempts · Latest passed").waitFor({timeout:5000});
      await history.getByText("Verify · Failed").click();
      await history.getByText("Earlier attempt",{exact:true}).waitFor({timeout:5000});
      await history.getByText(/DearBuild could not read the verification report/).waitFor({timeout:5000});
    }
    assert.ok((await history.innerText()).includes(pushed.thread!.turns.at(-1)!.workflow!.head!.slice(0,12)));
    await history.getByText("Verify · Passed").click();
    await history.getByText(verification.checks,{exact:false}).waitFor({timeout:5000});
    assert.equal(await work.getByRole("button",{name:"Request deployment"}).count(),0);
    assert.ok(await work.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await work.close();
    assert.equal(sent.length,stages.length-1);
  }
  if (scenario==="external-auto") {
    assert.deepEqual(settlements,[]);
    await publish();
    // The pre-publication idle poll deferred its next evidence check by one minute.
    sql("-c",`UPDATE "BuildChatTurn" SET "t3Settlement"="t3Settlement"-'at'
      WHERE "threadId"='${id}' AND "t3Settlement"->>'state'='auto'`);
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,[threadId]);
    const current=chatSnapshot.parse(await (await post({action:"read",threadId:id},"v3")).json());
    assert.equal(current.threads[0].task?.label,"Finished after push");
    assert.deepEqual((await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:1}})).t3Settlement,{state:"settled"});
    assert.equal(sent.length,4);
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,[threadId]);
    return;
  }
  if (scenario === "external") {
    // An independent release can finish while this page still offers to ship.
    await publish();
    await page.getByRole("checkbox",{name:/I approve one guarded/}).check();
    const response=page.waitForResponse(r=>r.request().postDataJSON()?.task?.stage==="ship",{timeout:5000});
    await release.click();
    assert.equal((await response).status(),409);
    const status=page.getByRole("region",{name:"Release status"});
    await status.getByText("Published in 777777777777").waitFor();
    await status.getByText("This commit is in the current release history.").waitFor();
    await status.getByText(/published outside this task/i).waitFor();
    assert.equal(await release.count(),0);
    assert.equal(await poll(),false);
    const current=chatSnapshot.parse(await (await post({action:"read", threadId:id},"v2")).json());
    assert.equal(current.thread?.publication?.head,changed);
    assert.equal(current.threads[0].task?.label,"Review published change");
    assert.equal(chatSnapshot.safeParse({...current,thread:{...current.thread,
      publication:{...current.thread!.publication,head:baseline}}}).success,false);
    assert.equal(chatSnapshot.safeParse({...current,thread:{...current.thread,
      turns:current.thread!.turns.filter(turn=>turn.workflow?.stage!=="verify")}}).success,false);
    const legacy=chatSnapshot.parse(await (await post({action:"read",threadId:id},"v1")).json());
    assert.equal(legacy.thread?.publication,undefined);
    await rollback();
    await button("Refresh task").click();
    await status.getByText("This commit is outside the current release history.").waitFor();
    await status.getByText("Commit excluded in "+baseline.slice(0,12)).waitFor();
    assert.equal(await release.count(),0);
    // Old clients cannot see the new field. Replaying their original
    // approval must still fail after rollback.
    assert.equal((await post((await response).request().postDataJSON(),"v1")).status,409);
    await button("Finish after push").click();
    await button("Confirm closure").click();
    await page.getByText("Finished after push. This task did not request deployment.",{exact:true}).waitFor({timeout:5000});
    await status.getByText("Commit excluded in "+baseline.slice(0,12)).waitFor({timeout:5000});
    const closed=chatSnapshot.parse(await (await post({action:"read",threadId:id},"v3")).json());
    assert.equal(closed.thread?.publication?.head,changed);
    assert.deepEqual(closed.threads[0].task,{state:"done",label:"Finished after push"});
    assert.equal((await post((await response).request().postDataJSON(),"v3")).status,409);
    assert.equal(await poll(),false);
    assert.equal(await db.buildChatTurn.count(),4);
    assert.equal(sent.length,4);
    return;
  }
  results.push({...base,ok:!failed,what:failed ? "Could not request release" : "Requested release",
    checks:failed ? "The handoff failed." : "Await publication.",steps:[]});
  await page.getByRole("checkbox",{name:/I approve one guarded/}).check();
  await release.click();
  await page.getByText("Waiting for the Mac…").waitFor();
  if (scenario === "queued-publication") {
    // The branch was unpublished when the owner approved it. The release
    // acknowledgement is now visible before the Mac requests the prompt.
    await publish();
    await assert.rejects(runChatPoll(config,call,async (input,access)=>{
      if (input.action!=="release") return relay(input,access);
      await relay(input,409,access);
      throw new Error("Publication already observed");
    },secret),/Publication already observed/);
    await page.clock.runFor(3500);
    const status=page.getByRole("region",{name:"Release status"});
    await status.getByText("Published in 777777777777").waitFor();
    await status.getByText(/published outside this task/i).waitFor();
    assert.equal(await release.count(),0);
    const stopped=await db.buildChatTurn.findFirstOrThrow({where:{ordinal:5}});
    assert.equal(stopped.status,"blocked");
    assert.equal(stopped.t3Run,null);
    assert.equal(stopped.t3Thread,null);
    // An earlier settlement offer on the same blocked turn cannot supersede
    // publication by another task, even with an otherwise valid receipt.
    sql("-c",`UPDATE "BuildChatTurn" SET "t3Settlement"='{"state":"auto","reopen":{"turn":"${stopped.id}","phase":"available"}}'::jsonb
      WHERE "threadId"='${id}' AND ordinal=1`);
    assert.equal((await reopenRequest(id,stopped.id)).status,409);
    assert.equal(await poll(),false);
    assert.equal(sent.length,4);
    return;
  }
  if (lostReply) await assert.rejects(poll(), /Lost deployment reply/);
  else assert.equal(await poll(),true);
  assert.equal(await poll(),false);
  assert.equal(launches,1);
  assert.equal(sent.length,stages.length);
  assert.deepEqual(origin.reads(),Array(3).fill("refs/heads/"+branch));
  await page.clock.runFor(3500);
  const status=page.getByRole("region",{name:"Release status"});
  if (lostReply) {
    await page.getByText("The Mac could not confirm delivery.").waitFor();
    assert.equal(await release.count(), 0);
    await status.getByText("Release request unconfirmed",{exact:true}).waitFor({timeout:3000});
  } else if (failed) {
    await status.getByText("Release handoff failed",{exact:true}).waitFor({timeout:5000});
    assert.equal(await status.getByText("Release requested",{exact:true}).count(),0);
    assert.equal(await release.count(),0);
  } else await status.getByText("Release requested",{exact:true}).waitFor();
  await status.getByText(/Checking for publication every minute/).waitFor();
  const active=async (version="v3")=>chatSnapshot.parse(await (await post({
    action:"browse",kind:"active",app:"estio",before:null,
  },version)).json());
  const repeat=()=>post({action:"send",threadId:randomUUID(),turnId:randomUUID(),previous:null,
    question,app:"estio",model:models[1],
    product:autonomousRelease ? {id:list.threads[0].productId,revision:list.threads[0].productRevision} : null,
    task:{stage:"plan",planner:true,options:allTurns[0].workflow!.options}},"v2");
  if (scenario==="review" || autonomousRelease) {
    assert.deepEqual(settlements,[]);
    const prior=await db.buildChatTurn.findFirstOrThrow({where:{threadId:id,ordinal:1}});
    assert.equal((prior.t3Settlement as {state:string}).state,"auto");
    assert.ok((prior.t3Settlement as {at:number}).at>0,"Release requests stay open until publication");
    assert.deepEqual(chatSnapshot.parse(await (await settlementPage()).json()).threads,[]);
    // Only the browser clock advances above. Expire the one-minute server check interval.
    sql("-c",`UPDATE "BuildChatTurn" SET "t3Settlement"="t3Settlement"-'at'
      WHERE "threadId"='${id}'::uuid AND ordinal=1`);
    const duplicate=await repeat();
    assert.equal(duplicate.status,409,"Another window cannot start the same task while publication is pending");
    assert.equal((await duplicate.json()).threadId,id);
    const pending=await active();
    assert.equal(pending.threads[0]?.id,id);
    assert.equal(pending.threads[0]?.task?.state,"running");
    assert.equal(pending.threads[0]?.task?.awaitingPublication,true);
    assert.equal(pending.busy,undefined);
    assert.equal((await active("v2")).threads.length,0);
    const reopened=await session(390);
    const list=reopened.page.getByRole("region",{name:"Active tasks"});
    await list.getByText("Awaiting publication",{exact:true}).waitFor({timeout:5000});
    await list.getByRole("button",{name:/platform overview/i}).press("Enter");
    await reopened.page.getByRole("region",{name:"Release status"}).getByText("Release requested",{exact:true}).waitFor();
    await reopened.page.close();
  }
  await publish();
  await page.clock.runFor(61_000);
  await status.getByText("Published in 777777777777").waitFor();
  if (scenario==="review" || autonomousRelease) {
    const before=sent.length;
    const closed = chatSnapshot.parse(await (await settlementPage()).json()).threads;
    assert.deepEqual(closed.map(row=>[row.id,row.task?.label,row.t3Status]),[[id,"Published","pending"]]);
    await page.getByText("Waiting for the Mac to settle this T3 thread.").waitFor({timeout:5000});
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,[threadId]);
    if (autonomousRelease) await page.clock.runFor(6500);
    else await button("Check status").press("Enter");
    await page.getByText(/T3 thread settled/).waitFor({timeout:5000});
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,[threadId]);
    assert.deepEqual(chatSnapshot.parse(await (await settlementPage()).json()).threads,[]);
    assert.equal(sent.length,before);
  }
  await status.getByText("This commit is in the current release history.").waitFor();
  await rollback();
  await button("Refresh task").click();
  await status.getByText("This commit is outside the current release history.").waitFor();
  await status.getByText("Commit excluded in "+baseline.slice(0,12)).waitFor();
  if (autonomousRelease) {
    // Rollback changes the release status, not the finished task or its receipt.
    const {page: fresh} = await session(390);
    fresh.setDefaultTimeout(7500);
    const press = (name:string) => fresh.getByRole("button",{name,exact:true}).press("Enter");
    await press("Chats");
    await press("T3 follow-up");
    await fresh.getByText("No closed tasks need T3 follow-up.").waitFor();
    await press("All chats");
    const chats = fresh.getByRole("region",{name:"Chats",exact:true});
    await chats.getByRole("button",{name:/platform overview/i}).press("Enter");
    await fresh.getByText(/T3 thread settled/).waitFor();
    await fresh.getByText("This commit is outside the current release history.").waitFor();
    assert.equal(await fresh.getByRole("button",{name:/Request deployment|Push task branch|Settle in T3/i}).count(),0);
    await press("Work");
    const change = fresh.getByRole("region",{name:"Recent changes"}).locator("details").filter({hasText:"Wrapped the table"});
    await change.locator("summary").first().press("Enter");
    await change.getByText(results[2].checks,{exact:true}).waitFor();
    assert.ok(await fresh.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await poll(),false);
    assert.deepEqual(settlements,[threadId]);
    assert.equal(sent.length,stages.length);
    await fresh.close();
  }
  const updated=chatSnapshot.parse(await (await post({action:"read", threadId:id},"v3",undefined,"v1")).json());
  const publication=updated.thread!.publication!;
  assert.deepEqual(publication.inclusion,{kind:"excluded",previous:published.revision,revision:baseline,at:"2026-12-21T12:00:00.000Z"});
  if (!lostReply && !failed) assert.equal(updated.threads[0].task?.label,"Published · Outside current release");
  for (const included of ["unknown","yes"]) assert.equal(chatSnapshot.safeParse({...updated,thread:{...updated.thread,
    publication:{...publication,included}}}).success,false);
  const legacy=chatSnapshot.parse(await (await post({action:"read", threadId:id})).json());
  const final=chatSnapshot.parse(await (await post({action:"read", threadId:id}, failed ? "v3" : "v1")).json());
  assert.equal(final.thread?.publication?.inclusion,undefined);
  if (lostReply) {
    assert.equal(legacy.thread?.publication, undefined);
    const invalid = await post({action:"read", threadId:id}, "v1, v1");
    assert.equal(chatSnapshot.parse(await invalid.json()).thread?.publication, undefined);
    assert.deepEqual(final.thread?.turns, legacy.thread?.turns);
    assert.equal(final.threads[0].task?.state,"attention");
    assert.equal(final.threads[0].task?.label,"Commit published · Request unconfirmed");
    assert.equal(final.thread?.turns.at(-1)?.status, "uncertain");
    assert.equal(final.thread?.turns.at(-1)?.answer, null);
    await status.getByText(/does not confirm delivery/).waitFor();
    assert.equal(await release.count(), 0);
    assert.equal(chatSnapshot.safeParse({...final,thread:{...final.thread,
      publication:{...final.thread!.publication,head:baseline}}}).success,false);
    assert.equal(chatSnapshot.safeParse({...final,thread:{...final.thread,
      turns:final.thread!.turns.filter(turn=>turn.workflow?.stage!=="push")}}).success,false);
  } else if (failed) {
    assert.equal(legacy.thread?.publication,undefined);
    for (const version of ["v1","v2","v3, v3"]) {
      const old = await post({action:"read",threadId:id},version);
      assert.equal(chatSnapshot.parse(await old.json()).thread?.publication,undefined);
    }
    assert.equal(final.threads[0].task?.state,"attention");
    assert.equal(final.threads[0].task?.label,"Commit published · Handoff failed");
    assert.equal(final.thread?.turns.at(-1)?.workflow?.result?.ok,false);
    await status.getByText("Release handoff failed",{exact:true}).waitFor();
    assert.equal(await release.count(),0);
    assert.equal(chatSnapshot.safeParse({...final,thread:{...final.thread,
      publication:{...final.thread!.publication,head:baseline}}}).success,false);
    assert.equal(chatSnapshot.safeParse({...final,thread:{...final.thread,
      turns:final.thread!.turns.filter(turn=>turn.workflow?.stage!=="verify")}}).success,false);
  } else assert.deepEqual(final.thread, legacy.thread);
  assert.deepEqual(final.thread?.turns.map(turn=>turn.workflow?.stage),stages);
  assert.deepEqual(final.thread?.turns.map(turn=>turn.workflow?.automatic),
    recovery ? [false,false,false,true,false,false,true,false,false] : recheck ? [false,true,true,false,false,false] : [false,automatic,true,automatic,false]);
  assert.equal(final.thread?.publication?.head,changed);
  assert.equal(final.thread?.publication?.included,"no");
  if (recheck) {
    const full=chatSnapshot.parse(await (await post({action:"list"}, "v2")).json());
    const changes=full.changes!.filter(c=>c.thread===id);
    assert.equal(changes.length,1);
    assert.deepEqual(changes[0].verification,{outcome:"passed",checks:results[3].checks});
    await button("Work").click();
    const row=page.getByRole("region",{name:"Recent changes"}).locator("details").filter({hasText:"Wrapped the table"});
    await row.locator("summary").press("Enter",{timeout:5000});
    await row.getByText(results[3].checks,{exact:true}).waitFor({timeout:5000});
    assert.equal(await row.getByText(/Verification failed/).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  }
  if (recovery) {
    // Both commits are ancestors of the same release. Only the corrected
    // commit passed. A single green indicator for the release is misleading.
    assert.ok(final.changes?.every(c => !("verification" in c)));
    const mixed = await post({action:"list"}, "v2, v1");
    assert.ok(chatSnapshot.parse(await mixed.json()).changes?.every(c => !("verification" in c)));
    const full = chatSnapshot.parse(await (await post({action:"list"}, "v2")).json());
    const entries = full.changes!.filter(c => c.thread === id);
    assert.equal(entries.length,2);
    const failedHead = allTurns[2].workflow!.head;
    assert.ok(entries.every(c => c.state==="published" && c.serving===false));
    assert.deepEqual(entries.find(c=>c.revision===failedHead)?.verification,
      {outcome:"failed", checks:"The label check failed."});
    assert.deepEqual(entries.find(c=>c.revision===changed)?.verification,
      {outcome:"passed", checks:"The label and table checks passed."});
    const history = chatSnapshot.parse(await (await post({action:"changes",app:"estio",index:0,version:null},"v2")).json());
    assert.deepEqual(history.changes?.filter(c => c.thread===id),entries);
    await button("Work").click();
    const historyPanel = page.getByRole("region",{name:"Recent changes"});
    const filter=historyPanel.getByLabel("Filter changes by thread");
    await filter.selectOption(id);
    const fixed=historyPanel.locator("summary").filter({hasText:"Added phone labels"});
    await fixed.waitFor({timeout:5000});
    assert.match(await fixed.innerText(),/1 earlier/);
    assert.doesNotMatch(await fixed.innerText(),/Verification failed/);
    await fixed.press("Enter");
    await historyPanel.getByText("The label and table checks passed.",{exact:true}).waitFor();
    const previous=historyPanel.locator("summary").filter({hasText:"Added phone rows alongside the table"});
    await previous.press("Enter");
    await historyPanel.getByText(/Verification failed.*The label check failed/).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  }
  assert.equal(await poll(),false);
  assert.equal(sent.length,stages.length);
  assert.equal(git("-C",tree,"rev-parse","HEAD"),changed);
  assert.equal(git("-C",root,"rev-parse","HEAD"),baseline);
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);
  if (scenario==="review") {
    assert.equal((await active()).threads.length,0);
    // Hide an older, unpublished handoff behind more than a page of
    // published ones. Filtering after the page limit would lose it.
    sql("-c", `INSERT INTO "BuildChatTurn" (id,"threadId","projectId","userId","ownerVersion","accountVersion",
      ordinal,app,model,policy,question,evidence,updated,status,workflow,"t3Thread","t3Run",answer)
      SELECT gen_random_uuid(),gen_random_uuid(),"projectId","userId","ownerVersion","accountVersion",
        1,app,model,policy,'Handoff '||n,'',updated+n*interval '1 second',status,
        CASE WHEN n=1 THEN jsonb_set(workflow,'{head}',to_jsonb(repeat('9',40))) ELSE workflow END,
        'other-thread-'||n,'other-run-'||n,answer
      FROM "BuildChatTurn", generate_series(1,52) n
      WHERE "threadId"='${id}'::uuid AND workflow->>'stage'='ship'`);
    const pageOfTasks = await active();
    assert.deepEqual(pageOfTasks.threads.map(t=>t.title),["Handoff 1"]);
    assert.equal(pageOfTasks.page?.more,false);
    assert.equal((await repeat()).status,200,"A verified publication ends the duplicate hold");
  }
  if (lostReply) {
    sql("-c", `UPDATE "BuildProjectMember" SET "revokedAt"=now()`);
    assert.equal((await post({action:"read", threadId:id}, "v1")).status,403);
    await button("Refresh task").click();
    await page.getByRole("alert").getByText("DearBuild access denied").waitFor();
    assert.equal(await status.count(),0);
    assert.equal(sent.length,stages.length);
  }
}
