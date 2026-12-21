import test from "node:test";
import assert from "node:assert/strict";
import { completedText } from "./chat-result";

const thread = "thread", run = "run";
const answer = {
  sourceThreadId:thread,runId:run,itemId:"answer",type:"proposed_plan",position:4,
  updatedAt:"2026-12-22T00:00:00.000Z",status:"completed",visibility:"local",
  textTruncated:true,text:"A".repeat(20000),nextTextOffset:20000,
};
const tail = {...answer,text:"Part two",nextTextOffset:null,textTruncated:false};
const progress = {...tail,position:3,type:"assistant_message",itemId:"progress",text:"Checking."};
const never = async ():Promise<unknown[]> => { throw Error("Unexpected read"); };

test("Only the newest completed local item supplies the answer",async()=>{
  const text = await completedText(thread,run,[progress,answer,
    {...tail,position:5,sourceThreadId:"another"},{...tail,position:6,runId:"previous"},
    {...tail,position:7,visibility:"inherited"}],async cursor=>{
    assert.deepEqual(cursor,{itemId:answer.itemId,textOffset:20000});
    return [tail];
  });
  assert.equal(text,answer.text+tail.text);
  assert.equal(await completedText(thread,run,[progress],never),progress.text);
  for (const invalid of [{status:"pending"},{text:null},{text:""},{itemId:undefined},
    {updatedAt:undefined},{nextTextOffset:null},{nextTextOffset:19999},{nextTextOffset:20001}]) {
    let calls=0;
    await assert.rejects(completedText(thread,run,[progress,{...answer,...invalid}],async()=>{ calls++;return [tail]; }));
    assert.equal(calls,0);
  }
  await assert.rejects(completedText(thread,run,[answer,tail],never));
});

test("Changed, incomplete or unrelated slices never fall back to earlier progress",async()=>{
  for (const invalid of [{type:"assistant_message"},{itemId:"wrong"},{position:2},{updatedAt:"later"},
    {status:"interrupted"},{visibility:"synthetic"},{sourceThreadId:"unrelated"},{runId:"other"},
    {text:""},{text:null},{nextTextOffset:20008},{textTruncated:true,nextTextOffset:1}]) {
    await assert.rejects(completedText(thread,run,[answer,progress],async()=>[{...tail,...invalid}]));
  }
  for (const pages of [[],[tail,tail]]) {
    await assert.rejects(completedText(thread,run,[answer],async()=>pages));
  }
});

test("Limit the result to 32,000 UTF-16 units and at most four reads",async()=>{
  const result = await completedText(thread,run,[answer],async()=>[{...tail,text:"📱".repeat(6000)}]);
  assert.equal(result.length,32000);
  await assert.rejects(completedText(thread,run,[answer],async()=>[{...tail,text:"x".repeat(12001)}]));
  let reads=1;
  await assert.rejects(completedText(thread,run,[answer],async ({textOffset})=>{
    reads++;
    return [{...answer,text:"x",nextTextOffset:textOffset+1}];
  }));
  assert.equal(reads,4);
});
