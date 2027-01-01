import assert from "node:assert/strict";
import test from "node:test";
import {defaults, type Workflow} from "@/lib/build/chat-task";
import {followUpReference,followUpSource} from "@/lib/build/thread-identity";
import {taskOverview} from "./work-task";

type Turn = Parameters<typeof taskOverview>[0][number];
function step(stage:Workflow["stage"], question:string, automatic=false):Turn {
  return {id:question, question, answer:"Reply", created:new Date().toISOString(), status:"answered",
    workflow:{stage,automatic,route:"sol-low",index:0,steps:[],
      options:{execution:"adaptive",mode:"review",push:false,models:defaults},
      result:{ok:true,what:"Previous success",why:"Reason",how:"Method",checks:"Checked",steps:[]}}};
}

test("only owner revisions count after the goal and a failed check supersedes earlier success",()=>{
  const failed=step("verify","Recheck");
  Object.assign(failed.workflow!.result!,{ok:false,what:"Mobile layout failed"});
  const view=taskOverview([step("plan","Goal"),step("implement","Approve"),step("verify","Check",true),
    step("plan","Change layout"),step("implement","Edit",true),failed],{state:"attention",label:"Review findings"});
  assert.deepEqual(view?.conversation.map(t=>t.question),["Goal","Change layout"]);
  assert.equal(view?.stage,"Verify");
  assert.equal(view?.result,"This step failed. Mobile layout failed\nReason");
  assert.match(view!.next,/Review findings/);
});

test("uncertain delivery never suggests resending or overrides a closed replacement",()=>{
  const turn=step("plan","Goal");
  turn.status="uncertain";
  turn.answer=null;
  delete turn.workflow!.result;
  assert.match(taskOverview([turn])!.result,/Do not resend/);
  assert.match(taskOverview([turn])!.next,/Check delivery/);
  assert.equal(taskOverview([turn],{state:"done",label:"Closed"})?.next,"Closed");
});

test("a source comes from one explicit ID in the original plan wording",()=>{
  const launch = "mcp:launch:"+"c".repeat(64);
  const uuid = "fad81054-d989-4be6-8296-d3a866f74cc1";
  for (const id of [launch,uuid]) {
    const reference = followUpReference(id);
    const question = "Review navigation\n\n"+reference;
    assert.equal(followUpSource(step("plan",question)),id);
    assert.equal(followUpSource(step("plan",question+"\nPrior AI summary for reference only.")),id);
    assert.equal(followUpSource(step("plan",question,true)),undefined);
    assert.equal(followUpSource(step("implement",question)),undefined);
    const answerOnly = {...step("plan","Review navigation"),answer:reference};
    assert.equal(followUpSource(answerOnly),undefined);
    assert.equal(followUpSource(step("plan","Review navigation "+id)),undefined);
    assert.equal(followUpSource(step("plan",question+"\n"+followUpReference(uuid))),undefined);
    assert.equal(followUpSource(step("plan",question.replace(id,id+"a"))),undefined);
  }
});
