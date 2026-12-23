import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { defaults } from "../../lib/build/chat-task";
import test from "node:test";
import { phoneRelease } from "../../app/(main)/dearbuild/owner-task-relay.test.fixture";
import { taskWorkspace } from "../../app/(main)/dearbuild/owner-task.test.fixture";
import { taskAccessHeader } from "../../lib/build/owner-chat-api";
import { builtListener, requireBuildArchive } from "./listener.fixture";

test("Compiled relay checks the Mac model and access on a phone task through verification", async t => {
  requireBuildArchive();
  const bin = "/opt/homebrew/opt/postgresql@17/bin";
  const workspace = await taskWorkspace(t,bin);
  const { db, url, secret } = workspace;
  const visit = await builtListener(t,url,secret);
  // Chrome uses the owner handlers in the test process with simulated Clerk.
  // All Mac requests, including refused releases, cross the real Next listener.
  const trace:string[] = [];
  const relay:typeof workspace.relay = async (input,statusOrMode=200,reported) => {
    const expected = typeof statusOrMode==="number" ? statusOrMode : 200;
    const access = typeof statusOrMode==="string" ? statusOrMode : reported;
    assert.ok(input && typeof input === "object" && "action" in input);
    const response = await visit("/api/build/chat-relay","estio.co",input,{
      authorization:"Bearer "+secret, ...(access ? {[taskAccessHeader]:access} : {}),
    });
    assert.equal(response.status,expected,"HTTP response for "+input.action);
    assert.match(response.cache ?? "",/no-store/);
    if (input.action!=="poll" && input.action!=="heartbeat")
      trace.push(input.action+" "+response.status);
    return JSON.parse(response.data);
  };
  await phoneRelease(t,bin,"review",{...workspace,relay});
  assert.deepEqual(trace,[
    "release 200","finish 200",
    "check-model 200","release 409","release 409","release 200","finish 200",
    "check-model 200","release 200","finish 200",
  ]);
  const turns = await db.buildChatTurn.findMany({orderBy:{ordinal:"asc"}});
  assert.deepEqual(turns.map(turn=>[turn.t3Thread,turn.t3Run,turn.taskAccess,turn.status]),
    [1,2,3].map(n=>["private-thread","test-run-"+n,"full-access","answered"]));
  assert.equal(await db.buildJob.count(),0);
  assert.equal(await db.buildTalk.count(),0);

  // Unlike the owner fixture, the compiled listener must supply the actual
  // graph. Confirm that only the authorized release contains this trail.
  await relay(workspace.poll);
  const task = { action:"send", threadId:randomUUID(), turnId:randomUUID(), previous:null,
    model:workspace.plannerModel, app:"estio", question:"Review the import form.",
    product:{id:"pilot-20261220-studio-source-import",revision:1},
    task:{stage:"plan",planner:true,options:{models:defaults,execution:"adaptive",mode:"review",push:false}} };
  assert.equal((await workspace.post(task,"v3")).status,200);
  const claim = await relay(workspace.poll);
  assert.equal(claim.id,task.turnId);
  assert.doesNotMatch(JSON.stringify(claim),/source-graph|library-import-form/);
  const ticket = {action:"release", id:claim.id, claim:claim.claim, thread:"compiled-feature"};
  const { prompt } = await relay(ticket);
  assert.ok(prompt.includes("node scripts/build/source-graph.cjs " + task.product.id));
  assert.match(prompt,/library-import-form\.tsx.*fetch.*app\/api\/studio\/library\/import\/route\.ts.*lib\/studio\/library-import\.ts.*sql.*studio\/studio_records/);
  assert.ok(prompt.endsWith(task.question));
  await relay(ticket,409);
});
