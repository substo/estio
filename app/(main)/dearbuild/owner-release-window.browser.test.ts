import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Work explains the 128-release window across editions without inferring a failed release",
  {skip:!bin,timeout:90000}, async t => {
    const {session,post,web,db,sql} = await taskWorkspace(t,bin!);
    // Work also checks pending analysis when the relay has no heartbeat.
    for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
      "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
      sql("-f","prisma/migrations/"+name+"/migration.sql");
    const release = (i:number) => ({
      revision: i === 128 ? "65b51f7120fbed3795fe98c097e3e896cffbf19a" :
        i === 127 ? "0be6f4144290d2d7c711d60d47d3591f50d1b80f" : i.toString(16).padStart(40,"0"),
      buildId: i === 128 ? "vbw14fJa2_IvLC0omkt26" : i === 127 ? "Zro41UVjWv5xiHNJJq8hM" : "fixture-"+i,
      slot:i%2 ? "green" as const : "blue" as const,
      fingerprint:"1".repeat(64),
      at:new Date(Date.UTC(2026,11,22,12,i)).toISOString().replace(".000Z","+00:00"),
    });
    const first = release(1);
    await web.publish(first,release(0));
    let parents=first.revision;
    await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
      head:first.revision,buildId:first.buildId,fingerprint:first.fingerprint,parents,
    }));
    for (let i=2;i<=128;i++) {
      const current=release(i);
      parents=current.revision+" "+release(i-1).revision+"\n"+parents;
      await web.publishAfter(current,parents);
    }
    const request={action:"changes",app:null,index:0,version:null};
    const response=await post(request,"v3",undefined,undefined,undefined,"v1");
    assert.equal(response.status,200);
    const raw=await response.text();
    assert.doesNotMatch(raw,/\.deploy-state|vbw14fJa2|Zro41UVj|fixture-|fingerprint|token/);
    const result=chatSnapshot.parse(JSON.parse(raw));
    assert.equal(result.releaseHistoryPartial,true);
    assert.deepEqual(result.releaseGaps,{releases:"limit"});
    assert.equal(result.changes?.[0].what,"Open Ask AI reviews from Home");
    assert.equal(result.changes?.[1].what,"Show Mac command access for new DearBuild tasks");
    assert.equal(result.changes?.[0].serving,true);
    assert.equal(result.history?.more,true);
    const old=chatSnapshot.parse(await (await post(request,"v3")).json());
    assert.equal(old.releaseGaps,undefined);
    assert.deepEqual(old.changes,result.changes);
    for (const width of [390,1440]) {
      const {page}=await session(width);
      const region=page.getByRole("region",{name:"Recent changes"});
      const notice=region.getByText("History covers the latest 128 releases across all editions.",{exact:true});
      await page.getByRole("button",{name:"Work",exact:true}).press("Enter");
      await notice.waitFor();
      await region.locator("summary").filter({hasText:"Open Ask AI reviews from Home"}).press("Enter");
      await region.getByText(/Signed-in checks at 390 and 1280/).waitFor();
      await region.getByRole("button",{name:"Older changes"}).press("Enter");
      await region.getByText("Changes page 2").waitFor();
      await notice.waitFor();
      await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("estio");
      await region.locator("summary").filter({hasText:"Show Mac command access"}).waitFor();
      await notice.waitFor();
      assert.equal(await region.getByText(/Release history is incomplete/).count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    assert.equal(await db.buildChatTurn.count(),0);
  });
