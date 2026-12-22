import test from "node:test";
import assert from "node:assert/strict";
import { defaults, type Workflow } from "@/lib/build/chat-task";
import { ownerOverview } from "@/lib/build/product-overview-api";
import type { ChatSummary, ChatTurn } from "./owner-chat-session";
import { compareRules, planRules, type PlanRules } from "./plan-rule-comparison";

const before: PlanRules = {
  product:{id:"library",name:"Import video",app:"both",kind:"feature",primaryArea:"Studio",revision:1},
  app:"estio",match:"explicit",rules:[{
    kind:"decision",text:"Reuse the source.",app:"estio",decision:{recordId:"source",revision:2},
    feedback:{recordId:"request",revision:1},
  }],
};
function approved(revision=2,app:"estio"|"both"="estio") {
  return {
    kind:"decision",text:"Reuse the source.",reason:"Keep notes.",
    citation:{app,subjectId:"library",recordId:"source",revision},
    feedbackCitation:{app,subjectId:"library",recordId:"request",revision:1},
  };
}
function read(local=[approved()],shared: ReturnType<typeof approved>[]=[],omitted=0) {
  return ownerOverview.parse({
    subject:{id:"library",name:"Import video",app:"estio",revision:1,kind:"feature",scope:"both"},
    scopes:[{app:"estio",accepted:local,omitted},{app:"both",accepted:shared,omitted:0}],
    release:{status:"unknown"},openWork:{status:"unknown",proposals:[],tasks:[]},
    ...(omitted ? {status:"review",reason:"omissions"} : local.length && shared.length ?
      {status:"review",reason:"shared-overlap"} : local.length || shared.length ? {status:"found"} :
        {status:"unknown",reason:"no-accepted-memory"}),
  });
}

test("An unchanged rule, a new approval and a revised reason have distinct results", () => {
  assert.deepEqual(compareRules(before,read()),{differences:[],overlap:false});
  assert.deepEqual(compareRules({...before,rules:[]},read())?.differences,[{before:undefined,now:approved()}]);
  const revised = {...approved(4),reason:"Retain human changes."};
  assert.deepEqual(compareRules(before,read([revised]))?.differences,[{before:before.rules[0],now:revised}]);
});

test("The same ID in a shared journal never replaces a local decision", () => {
  const shared=approved(4,"both");
  assert.deepEqual(compareRules(before,read([approved()],[shared])),{
    differences:[{before:undefined,now:shared}],overlap:true,
  });
  assert.equal(compareRules(before,read([],[shared])),undefined);
});

test("A partial or contradictory journal never implies a removal or an unchanged rule", () => {
  const rule=approved();
  for (const current of [read([],[]),read([rule],[],1),read([rule,rule]),read([approved(1)]),
    read([{...rule,text:"Create a copy."}]),read([{...rule,kind:"goal"}]),
    read([{...rule,feedbackCitation:{...rule.feedbackCitation,recordId:"another"}}])]) {
    assert.equal(compareRules(before,current),undefined);
  }
  assert.equal(compareRules({...before,rules:[...before.rules,...before.rules]},read()),undefined);
});

test("A changed product, revision, kind, name or edition invalidates the comparison", () => {
  const current=read();
  for (const replacement of [{id:"other"},{revision:2},{kind:"process" as const},{name:"Renamed"},
    {scope:"estio" as const},{app:"substo" as const}]) {
    assert.equal(compareRules(before,{...current,subject:{...current.subject,...replacement}}),undefined);
  }
});

const chat:ChatSummary={id:"thread",title:"Import",app:"estio",productId:"library",productRevision:1,
  model:"sol",updated:new Date().toISOString()};
const saved={version:"a".repeat(64),label:"Import video",match:"explicit" as const,count:1,review:false};
const workflow:Workflow={stage:"plan",options:{models:defaults,execution:"adaptive",mode:"review",push:false},
  route:defaults.plan,index:0,steps:[],automatic:false,guidance:saved,
  result:{ok:true,what:"Import",why:"Keep notes",how:"Reuse",checks:"Check duplicates",steps:[{title:"Reuse",difficulty:"easy"}]}};
const plan:ChatTurn={id:"first",question:"Import",answer:"Plan",status:"answered",created:chat.updated,
  workflow,guidance:{id:"library",revision:1,name:"Import video",app:"estio",match:"explicit",rules:before.rules}};
const verify:ChatTurn={...plan,id:"last",guidance:undefined,
  workflow:{...workflow,stage:"verify",guidanceChanged:true}};

test("A later step can compare only its own complete planning context", () => {
  const baseline=(...turns:ChatTurn[])=>planRules(chat,turns,[before.product]);
  assert.deepEqual(baseline(plan,verify),before);
  assert.equal(baseline(plan),undefined);
  assert.equal(baseline(verify),undefined);
  assert.equal(baseline(plan,{...plan, guidance:undefined},verify),undefined);
  for (const change of [{review:true},{count:0},{version:"b".repeat(64)},{label:"Other"},{match:"advisory" as const}]) {
    assert.equal(baseline(plan,{...verify,workflow:{...verify.workflow!,guidance:{...saved,...change}}}),undefined);
  }
  assert.equal(planRules({...chat,productRevision:2},[plan,verify],[before.product]),undefined);
  assert.equal(planRules({...chat,app:"substo"},[plan,verify],[before.product]),undefined);
});

test("Only a confirmed explicit product can establish an empty original rule set without a source", () => {
  const first:ChatTurn={...plan,guidance:undefined,workflow:{...workflow,guidanceChanged:true,guidance:{...saved,count:0}}};
  assert.deepEqual(planRules(chat,[first],[before.product]),{...before,rules:[]});
  assert.equal(planRules({...chat,productId:null,productRevision:undefined},[first],[before.product]),undefined);
});
