import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("Work checks each publication, preserves old guidance, groups edits and rechecks after rollback",
  {skip:!bin,timeout:60000},async t=>{
  const {web,sql,post,session,relay,poll}=await taskWorkspace(t,bin!);
  trackingTables(sql);
  const old={revision:"7".repeat(40),buildId:"green",slot:"green",fingerprint:"a".repeat(64),at:"2026-12-21T11:00:00+00:00"} as const;
  const live={...old,revision:"8".repeat(40),buildId:"blue",slot:"blue",at:"2026-12-21T12:00:00+00:00"} as const;
  const edit="9".repeat(40),ambiguous="9".repeat(9)+"a".repeat(31);
  await web.publish(live,old);
  await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({head:live.revision,buildId:live.buildId,
    fingerprint:live.fingerprint,parents:[live.revision+" "+edit,edit+" "+ambiguous,ambiguous+" "+old.revision,old.revision].join("\n")}));
  await relay(poll);
  assert.equal((await post({action:"threads",command:{kind:"scan"}})).status,200);
  const id="mcp:launch:"+"d".repeat(64),environment=randomUUID(),updated="2026-12-30T12:00:00Z",revision=randomUUID();
  const title="Check a published edit";
  const snapshot={environment,title,updated,model:"gpt-6.3-astra",branch:"work/project",status:"completed",runs:3,pending:0,settled:false,snoozed:false};
  const knowledge={updated,analyzed:updated,runs:3,messages:2,ownerMessages:1,partial:false,model:"gpt-6.2-sol",
    intent:{position:0,text:"Check this work"},decisions:[],stages:[],open:[],outcomes:[],
    coverage:{source:2,owner:1,assistant:1,agent:0,system:0,excluded:0,included:2,shortened:0,
      section:1,sections:1,fingerprint:"b".repeat(64),unmatched:[],limited:false,releases:[1],
      commits:[live.revision.slice(0,9),edit.slice(0,9),"f".repeat(40)]}};
  const links={commit:old.revision,rules:[{subjectId:"earlier-rule",recordId:"replaced",revision:2}]};
  const archive={generation:randomUUID(),cursor:-1,environment,updated,runs:3,state:"complete"};
  const messages={messages:[{position:1,role:"assistant",text:"Private archive only",at:updated}],next:null,omitted:0};
  sql("-c",`INSERT INTO "BuildTrackedThread" ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app,requested,
      revision,snapshot,knowledge,"workLinks","archiveRequest")
    SELECT "projectId","userId","ownerVersion","accountVersion",gen_random_uuid(),'${id}','estio',NULL,
      '${revision}','${JSON.stringify(snapshot)}','${JSON.stringify(knowledge)}','${JSON.stringify(links)}','${JSON.stringify(archive)}'
    FROM "BuildThreadSync";
    INSERT INTO "BuildThreadPage" ("projectId","userId","ownerVersion","accountVersion","threadId",generation,cursor,payload)
    SELECT "projectId","userId","ownerVersion","accountVersion","threadId",'${archive.generation}',-1,'${JSON.stringify(messages)}'
    FROM "BuildTrackedThread"`);
  const {page}=await session(390);
  page.setDefaultTimeout(7500);
  const command=(command:Record<string,unknown>)=>page.evaluate(async command=>{
    const response=await fetch("/api/build/owner-chat",{method:"POST",headers:{"Content-Type":"application/json","x-dearbuild-roots":"v1"},
      body:JSON.stringify({action:"tracked",command})});
    return {status:response.status,data:await response.json()};
  },command);
  const evidence=async()=> (await command({kind:"detail",threadId:id,cursor:-1,summaryOnly:true})).data;
  await page.getByRole("link",{name:new RegExp(title)}).click();
  const area=page.getByRole("region",{name:"Thread evidence"});
  const summary=area.getByRole("button",{name:/^Release history ·/});
  const dialog=page.getByRole("dialog",{name:"Release history"});
  await summary.waitFor();
  const before=await evidence();
  assert.equal(before.page,null);
  assert.equal(before.count,1);
  assert.equal(before.links.missing,1);
  assert.equal(before.releases.unmatched,2);
  assert.deepEqual(before.releases.suggestions.map((r:{commit:string})=>r.commit),[live.revision]);
  const link={kind:"link",threadId:id,revision,app:"estio",links:{commit:edit,rules:[]}};
  assert.equal((await command({...link,app:"substo"})).status,409);
  assert.equal((await command({...link,links:{...link.links,additional:[live.revision]}})).status,400);
  assert.equal((await command({...link,links:{...link.links,commit:"f".repeat(40)}})).status,409);
  await area.getByText("The current version includes all linked changes.").waitFor();
  assert.equal(await area.locator("details").count(),0);
  assert.equal(await page.getByLabel("Full commit ID").count(),0);
  assert.equal(await page.getByText("Private archive only").count(),0);
  await summary.press("Enter");
  await dialog.getByRole("button",{name:/Review 888888888/}).click();
  const submit=dialog.getByRole("button",{name:"Verify and link release"});
  const field=dialog.getByLabel("Full commit ID");
  assert.equal(await field.inputValue(),live.revision);
  await submit.click();
  await dialog.getByText("Release linked.").waitFor();
  await page.keyboard.press("Escape");
  await area.getByText(/2 linked releases/).waitFor();
  const proof=page.getByText(/Linked change published/);
  await proof.waitFor();
  assert.equal((await command(link)).status,409);
  await page.reload();
  await area.getByText(/2 linked releases/).click();
  await field.fill(edit);
  await submit.click();
  await dialog.getByText(/Commit 999999999/).waitFor();
  await proof.waitFor();
  assert.equal(await dialog.getByText(/Published in 888888888/).count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const after=await evidence();
  assert.equal(after.links.commit,old.revision);
  assert.equal(after.links.missing,1);
  assert.deepEqual(after.releases.linked.map((r:{commit:string})=>r.commit),[old.revision,live.revision,edit]);
  const latest=(await command({kind:"list"})).data[0];
  assert.equal((await command({...link,revision:latest.revision})).status,200);
  assert.equal((await evidence()).releases.linked.length,3);
  assert.doesNotMatch(JSON.stringify(latest),/Private archive only/);
  // A failed refresh must withdraw the prior success label. Reconnect
  // without rewriting associations or importing the conversation.
  let unavailable=true;
  await page.route("**/api/build/owner-chat",route=>{
    if(unavailable && route.request().postDataJSON()?.command?.kind==="detail"){
      unavailable=false;
      return route.fulfill({status:503,json:{}});
    }
    return route.fallback();
  });
  await dialog.getByRole("button",{name:"Recheck release history"}).click();
  await area.getByText(/Could not verify thread evidence/).waitFor();
  await proof.waitFor({state:"hidden"});
  await area.getByRole("button",{name:"Reload evidence"}).click();
  await proof.waitFor();
  await area.getByText(/2 linked releases/).click();
  await web.publishAfter({...old,at:"2026-12-21T13:00:00+00:00",buildId:"rollback"},old.revision);
  await dialog.getByRole("button",{name:"Recheck release history"}).click();
  await dialog.getByText(/Outside current release/).first().waitFor();
  await page.keyboard.press("Escape");
  await area.getByText(/Check current release/).waitFor();
  await proof.waitFor({state:"hidden"});
  await page.reload();
  await area.getByText(/Check current release/).waitFor();
  await summary.press("Enter");
  await dialog.waitFor();
  assert.equal(await dialog.getByText(/Outside current release/).count(),2);
  assert.equal(await dialog.getByText(/In current release/).count(),1);
  await page.keyboard.press("Escape");
  await area.getByText(/Message history · Imported/).click();
  await page.getByRole("dialog",{name:"Private message history"}).getByText("Private archive only").waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("Private archive only").waitFor({state:"detached"});
});
