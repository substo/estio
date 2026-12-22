import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { auditBasis, auditCommand, auditResponseFor } from "./routing-audit-api";
import { routingStatusFor } from "./routing-owner-status-api";

const eventId=randomUUID();
const current={revision:3,disposition:"undecided",target:null} as const;
const delivery={state:"confirmed",sequence:2,classificationRevision:1,relation:"superseded"} as const;
const basis=auditBasis({current,delivery})!;
const report={...basis,reportedAdvice:"delivery",assessment:"duplicate"};
const input=auditCommand.parse({...report,action:"record-routing-feedback",eventId,expectedRevision:0,changeId:randomUUID()});
const receipt={...report,revision:1,recordedAt:new Date().toISOString(),serverAdvice:null,previewedAt:null};
const response={eventId,history:[receipt],receipt};

test("A removed filing preserves the earlier attempt. Missing or inconsistent evidence has no action.",()=>{
  assert.deepEqual(basis,{classificationRevision:3,comparison:"removed",delivery:"confirmed",sequence:2,attemptFiling:1});
  assert.equal(auditBasis({current:null,delivery}),undefined);
  assert.equal(auditBasis({current,delivery:{state:"unknown",reason:"inconsistent"}}),undefined);
  const schema=routingStatusFor(eventId);
  const value={eventId,current,delivery,routingFeedback:true};
  assert.deepEqual(schema.parse(value),value);
  for(const patch of [{routingFeedback:false},{routingFeedback:"1"},{delivery:{state:"unknown",reason:"inconsistent"}},
    {current:null,delivery:{state:"unknown",reason:"no-evidence"}}])
    assert.equal(schema.safeParse({...value,...patch}).success,false);
});

test("Feedback cannot report its own server observation, private text or a new destination",()=>{
  for(const patch of [{attemptFiling:4},{attemptFiling:0},{sequence:0},{delivery:"held"},{serverAdvice:"suggest"},
    {threadId:"private"},{comment:"private"},{purpose:"private"},{approved:true},{reportedAdvice:"unfiled"},
    {previewedAt:new Date().toISOString()},{assessment:"send"}])
    assert.equal(auditCommand.safeParse({...input,...patch}).success,false);
});

test("The browser distinguishes the original receipt from the newest feedback and rejects inconsistent evidence",()=>{
  const schema=auditResponseFor(input);
  const observed={...receipt,serverAdvice:"delivery",previewedAt:receipt.recordedAt};
  assert.deepEqual(schema.parse(response),response);
  assert.ok(schema.parse({...response,history:[{...observed,revision:2,assessment:"wrong"},receipt]}));
  for (const patch of [{receipt:observed},{eventId:randomUUID()},{receipt:null},{history:[]},
    {history:[{...receipt,assessment:"wrong"}]}, {history:[{...observed,revision:3},receipt]},
    {history:[{...receipt,serverAdvice:"suggest"}]}, {history:[{...receipt,approved:true}]}])
    assert.equal(schema.safeParse({...response,...patch}).success,false);
  const read=auditResponseFor({eventId,action:"read-routing-feedback"});
  assert.equal(read.safeParse(response).success,false);
  assert.equal(read.safeParse({eventId,history:[observed]}).success,true);
});
