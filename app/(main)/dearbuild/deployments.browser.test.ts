import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deploymentHeaders, queueClear } from "../../../scripts/build/deployment-queue";
import { deploymentHeader } from "@/lib/build/deployment-queue";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("one ordered release queue reaches owner Work through the authenticated relay", {skip:!bin,timeout:90000}, async t=>{
  const {session,sql,poll,secret} = await taskWorkspace(t,bin!);
  sql("-f","prisma/migrations/20270101110000_dearbuild_deployment_queue/migration.sql");
  const {POST} = await import("../../api/build/chat-relay/route");
  const root = mkdtempSync(join(tmpdir(),"queue-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const send = async (headers: Record<string,string>, key=secret) => POST(new Request("https://estio.co/api/build/chat-relay",{
    method:"POST",headers:{host:"estio.co",authorization:"Bearer "+key,"content-type":"application/json",...headers},
    body:JSON.stringify(poll)
  }));
  const db = (code:string)=>execFileSync("python3",["-B","-c",`
import os,sys
sys.path.insert(0,"scripts")
import dearbuild_ship_queue as q
os.umask(0o077)
db=q.connect(q.Path(sys.argv[1]))
def add(n):
    return q.mutate(db,"enqueue",branch="task"+str(n),sha=str(n)*40,area="Studio",
        requester="private session"+str(n),summary="private change",approval="private reference",
        path="/private",cleanup="held",smoke=["/studio"])
${code}`,root]);
  assert.deepEqual(deploymentHeaders(root),{});
  db("add(1);add(2)");
  assert.equal(queueClear("private session1",root),false);
  assert.equal(queueClear("other",root),true);
  const initial = deploymentHeaders(root);
  assert.ok(initial[deploymentHeader]);
  assert.doesNotMatch(Buffer.from(initial[deploymentHeader],"base64url").toString(),/private/);
  assert.equal((await send(initial,"wrong")).status,404);
  const {page} = await session(390,false,true);
  const work=()=>page.getByRole("button",{name:"Work",exact:true}).click();
  const refresh=()=>page.getByRole("button",{name:"Refresh Build",exact:true}).click();
  await work();
  await page.getByText("Deployment queue unavailable.").waitFor();
  assert.equal((await send(initial)).status,200);
  await refresh();
  const queue=page.getByRole("region",{name:"Deployment queue"});
  await queue.getByText("Keeper notification unconfirmed.").waitFor();
  const rows=queue.getByRole("list",{name:"Release order"}).getByRole("listitem");
  assert.deepEqual(await rows.locator("code").allTextContents(),["1111111111","2222222222"]);
  db(`claim=q.mutate(db,"claim",wake=q.mutate(db,"wake")["wake"])["claim"]
q.mutate(db,"start",id=1,claim=claim,revision="c"*40)
q.mutate(db,"verifying",id=1,claim=claim,revision="c"*40,build="green")`);
  assert.equal((await send(deploymentHeaders(root))).status,200);
  assert.equal((await send(initial)).status,200);
  assert.equal((await send({[deploymentHeader]:"malformed"})).status,200);
  await refresh();
  assert.equal(queueClear("private session1",root),false);
  await queue.getByText("Checking release").waitFor();
  assert.equal(await rows.count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  db(`claim=q.first(db)["claim"]
q.mutate(db,"finish",id=1,claim=claim,outcome="accepted",revision="c"*40,build="green")`);
  assert.equal((await send(deploymentHeaders(root))).status,200);
  assert.equal(queueClear("private session1",root),true);
  assert.equal(queueClear("private session2",root),false);
  sql("-c",`UPDATE "BuildChatRelay" SET "deploymentQueue"=jsonb_set("deploymentQueue",'{observed}','1')`);
  const desktop=(await session(1240)).page;
  await desktop.getByRole("button",{name:"Work",exact:true}).click();
  await desktop.getByText("Last known order. No recent Mac update.").waitFor();
  await desktop.getByText(/Recent results · #1 Accepted/).press("Enter");
  await desktop.getByText("Release cccccccccc").waitFor();
});
