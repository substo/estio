import test from "node:test";
import assert from "node:assert/strict";
import {knowledgeBrief, recallSources, reportedFeature} from "./thread-recall";

// Fixed synthetic sources only. A deployment can run this without a DB or model.
test("corrected-choice-v1",()=>{
  const binding={id:"page-feature-estio-invoices",area:"CRM",name:"Invoices",app:"estio"};
  const sources=recallSources.parse(["XLSX","CSV"].map((value,index)=>{
    const at=index?"2026-01-03T00:00:00Z":"2026-02-02T00:00:00Z";
    const analyzed=index?"2026-03-01T00:00:00Z":at;
    return {
      threadId:"00000000-0000-4000-8000-00000000000"+index,
      environment:"00000000-0000-4000-8000-000000000002",
      title:"Invoice exports",app:"estio",updated:analyzed,analyzed,partial:false,
      intent:{text:"Download invoices",position:0},decisions:[],stages:[],messageDates:[{position:1,at}],
      outcomes:[{binding,featureId:null,area:"CRM",feature:"Invoices",topic:"Format",edition:"estio",
        status:"implemented",summary:"Invoices use "+value+".",position:1,value,replaces:index?[]:["CSV"],pages:[]}]
    };
  }));
  for (const rows of [sources,[...sources].reverse()]) {
    const brief=knowledgeBrief(rows,"estio","CSV","",null,3200);
    assert.match(brief,/Invoices use XLSX/);
    assert.doesNotMatch(brief,/Invoices use CSV/);
    assert.equal(reportedFeature(rows,"estio","CSV"),binding.id);
    assert.equal(knowledgeBrief(rows,"substo","CSV","",null,3200),"");
    assert.equal(reportedFeature(rows,"substo","CSV"),undefined);
  }
});
