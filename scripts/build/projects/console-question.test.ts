import assert from "node:assert/strict";
import test from "node:test";
import { finalAnswer } from "./console-question";

function message(text:string, threadId="here", turnId="selected", phase:string|null="final_answer") {
  return {method:"item/completed",params:{threadId,turnId,item:{type:"agentMessage",phase,text}}};
}
function done(status="completed", threadId="here", id="selected", error:unknown=null) {
  return {method:"turn/completed",params:{threadId,turn:{status,id,error}}};
}
async function* stream(...rows:unknown[]) { yield* rows; }

test("the console shows only the final message from its completed question",async()=>{
  const rows=stream(message("other question","here","earlier"), done("completed","here","earlier"),
    message("other thread","elsewhere"), done("completed","elsewhere"),
    message("progress","here","selected","commentary"),
    {method:"item/completed",params:{threadId:"here",turnId:"selected",item:{type:"commandExecution",text:"private"}}},
    message("owner answer"),done());
  assert.equal(await finalAnswer(rows,"here","selected"),"owner answer");
});

test("partial, failed, ambiguous or oversized replies never supply an answer",async()=>{
  for(const rows of [
    [done()], [message("early")], [message("a"),message("b"),done()],
    [message("reply"),done("failed")], [message("reply"),done("interrupted")],
    [message("reply"),done("completed","here","selected",{message:"private"})],
    [message("reply","here","selected","unrecognized"),done()],
    [message("x".repeat(32001)),done()], [message("   "),done()],
  ]) await assert.rejects(finalAnswer(stream(...rows),"here","selected"));
});
