import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {checkProduct} from "./thread-product";
import {recallSources,outcomeIdentity} from "./thread-recall";
import {trackingList} from "./tracked-threads";

const environment=randomUUID();
const threadId="mcp:launch:"+"a".repeat(64);
const now="2026-12-29T11:24:00.000Z";
const item={featureId:null,area:"Work",feature:"Membership",topic:"Duplicates",edition:"estio",status:"implemented",
  summary:"Match by phone.",position:3,pages:[],value:"phone",replaces:[]};
const brief={intent:{position:0,text:"Find people."},decisions:[],stages:[],partial:false,analyzed:now,updated:now,
  messageDates:[{position:3,at:now}],outcomes:[item]};
const original={...brief,threadId,environment,app:"estio",title:"Membership"};
const [work]=trackingList.parse([{threadId,app:"estio",outcome:"open",note:"",revision:randomUUID(),requested:null,checked:now,
  snapshot:{title:original.title,environment,model:"test",branch:null,status:"completed",snoozed:false,settled:false,runs:1,pending:0,updated:now},
  knowledge:{...brief,runs:1,messages:2,ownerMessages:1,open:[],model:"gpt-6.2-sol"}}]);
const next={...original,threadId:randomUUID(),messageDates:[{position:3,at:"2026-12-30T11:24:00.000Z"}],
  outcomes:[{...item,value:"name",replaces:["phone"],summary:"Match by name."}]};

test("a report reaches Product only in its exact analysis and owner scope",()=>{
  const read=(raw:unknown[])=>checkProduct(work,"estio",false,recallSources.parse(raw));
  assert.equal(read([original]).state,"verified");
  assert.equal(read([original]).rows[0].label,"Current");
  for(const stale of [{analyzed:"2026-12-29T11:23:00.000Z"},{app:"project"},{environment:randomUUID()},
    {threadId:randomUUID()},{outcomes:[{...item,summary:"Previous summary."}]}]){
    const result=read([{...original,...stale}]);
    assert.equal(result.state,"review");
    assert.equal(result.rows[0].topicKey,undefined);
  }
  assert.equal(read([]).state,"review");
  const sources=recallSources.parse([original]);
  assert.equal(checkProduct(work,undefined,true,sources).state,"pending");
  assert.equal(checkProduct(work,undefined,false,undefined,true).state,"unavailable");
  assert.equal(checkProduct(work,undefined,false,undefined).state,"checking");
  assert.equal(checkProduct({...work,progress:work.knowledge},undefined,false,sources).state,"pending");
  assert.equal(checkProduct({...work,knowledge:{...work.knowledge!,outcomes:[]}},undefined,false,sources).state,"empty");
});

test("one message supplies many topics, with separate replacements and conflicts across threads",()=>{
  const topic=outcomeIdentity(work.knowledge!.outcomes![0],work)!;
  const read=(raw:unknown[])=>checkProduct(work,"estio",false,recallSources.parse(raw));
  assert.equal(read([original,next]).rows[0].label,"In history");
  assert.equal(read([{...next,outcomes:[item]},original]).rows[0].label,"Combined");
  const pending=read([original,{...next,pendingTopics:[topic.key]}]);
  assert.equal(pending.rows[0].label,"Pending");
  assert.equal(pending.rows[0].accounted,true);
  assert.equal(pending.rows[0].retry,true);
  assert.equal(pending.label,"1 of 1 in Product · 1 awaiting an update");
  assert.equal(pending.state,"review");
  assert.equal(pending.rows[0].topicKey,topic.key);
  const conflict=read([original,{...next,outcomes:[{...next.outcomes[0],replaces:[]}]}]);
  assert.equal(conflict.rows[0].label,"Needs review");
  assert.equal(conflict.rows[0].accounted,true);
  assert.equal(conflict.label,"1 of 1 in Product · 1 needs review");
  assert.equal(conflict.state,"review");
  const outcomes=Array.from({length:38},(_,i)=>({...item,topic:"Topic "+i,edition:i===26?"substo":"estio"}));
  const sources=recallSources.parse([{...original,outcomes}]);
  const [record]=trackingList.parse([{...work,knowledge:{...work.knowledge,outcomes}}]);
  const checked=checkProduct(record,undefined,false,sources);
  assert.equal(checked.rows.length,38);
  assert.equal(checked.label,"37 of 38 accounted for");
  assert.equal(checked.rows[26].label,"Work only");
  assert.equal(checked.rows[26].topicKey,undefined);
  assert.equal(new Set(checked.rows.map(r=>r.topicKey)).size,38);
});

test("Product receipt counts the exact reports in history and under review without verifying them",()=>{
  const outcomes=Array.from({length:14},(_,i)=>({...item,topic:"Topic "+i,status:i===11?"uncertain":"implemented"}));
  const [record]=trackingList.parse([{...work,knowledge:{...work.knowledge,outcomes}}]);
  const last=outcomeIdentity(record.knowledge!.outcomes![13],record)!;
  const sources=recallSources.parse([{...original,outcomes,pendingTopics:[last.key]},
    {...next,outcomes:[{...next.outcomes[0],topic:"Topic 12",replaces:[]}]}]);
  const result=checkProduct(record,"estio",false,sources);
  assert.equal(result.state,"review");
  assert.equal(result.label,"14 of 14 in Product · 2 need review · 1 awaiting an update");
  assert.ok(result.rows.every(row=>row.accounted && row.topicKey));
  assert.deepEqual(result.rows.slice(11).map(row=>row.label),["Needs review","Needs review","Pending"]);
  const stale=checkProduct(record,"estio",false,[{...sources[0],analyzed:"2026-12-29T11:23:00.000Z"},sources[1]]);
  assert.equal(stale.label,"0 of 14 accounted for");
  assert.ok(stale.rows.every(row=>!row.accounted && !row.topicKey));
});

test("an older revision does not satisfy an unbound report or a report outside the selected edition",()=>{
  const sources=recallSources.parse([{...original,outcomes:[{...item,binding:null,featureId:"pilot-20261220-old-feature"}],
    prior:[{area:item.area,feature:item.feature,topic:item.topic,featureId:null,edition:item.edition,summary:item.summary,position:item.position}]},next]);
  const [record]=trackingList.parse([{...work,knowledge:{...work.knowledge,outcomes:[{...item,featureId:"pilot-20261220-old-feature"}]}}]);
  assert.equal(checkProduct(record,"estio",false,sources).rows[0].label,"Work only");
  assert.equal(checkProduct({...work,app:"project"},"substo",false,undefined).rows[0].destination,"estio");
});
