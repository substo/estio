import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("Work shows source areas only for a complete forward range and keeps edition boundaries",
  {skip:!bin,timeout:65000},async t=>{
    const {session,relay,poll,db,web,sql}=await taskWorkspace(t,bin!);
    // Work also checks pending analysis when the relay has no heartbeat.
    for(const name of ["20261224090000_dearbuild_tracked_threads","20261224150000_dearbuild_thread_sync",
      "20261224170000_dearbuild_project_threads","20261224180000_dearbuild_thread_knowledge","20261226090000_dearbuild_history","20261231160000_dearbuild_launch_import","20261231170000_dearbuild_launch_outcomes","20261231190000_dearbuild_thread_review","20261231200000_dearbuild_background"])
      sql("-f","prisma/migrations/"+name+"/migration.sql");
    assert.equal(await relay(poll),null);
    const previous={revision:"c".repeat(40),buildId:"prior",slot:"green" as const,
      at:"2026-12-23T12:00:00+00:00",fingerprint:"a".repeat(64)};
    const current={revision:"d".repeat(40),buildId:"now",slot:"blue" as const,
      at:"2026-12-23T13:00:00+00:00",fingerprint:"b".repeat(64)};
    await web.publish(current,previous);
    const graph={head:current.revision,buildId:current.buildId,fingerprint:current.fingerprint,
      parents:current.revision+" "+previous.revision+"\n"+previous.revision};
    const write=async(data:object)=>writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({...graph,...data}));
    for(const width of [390,1440]){
      await write({recall:"corrected-choice-v1",areas:{[current.revision]:["threads","context"]}});
      const {page}=await session(width);
      page.setDefaultTimeout(7500);
      await page.getByRole("button",{name:"Work",exact:true}).click();
      const region=page.getByRole("region",{name:"Recent changes"});
      const title=region.getByText("Code changes · T3 thread tracking and T3 context",{exact:true});
      const row=region.locator("details").filter({hasText:"Code changes · T3 thread tracking and T3 context"});
      await row.locator("summary").press("Enter");
      await region.getByText(/Edits since ccccccccc/).waitFor();
      await row.getByText(/Isolated recall test passed.*Live behavior requires a separate check/).waitFor();
      assert.equal(await region.getByRole("button",{name:"Open task"}).count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const edition=page.getByRole("combobox",{name:"Edition",exact:true});
      for (const app of ["estio","substo"]) {
        await edition.selectOption(app);
        await title.waitFor({state:"detached"});
      }
      await write({recall:"unknown",areas:{[current.revision]:["sensitive"]}});
      await edition.selectOption({label:"All editions"});
      await region.getByRole("button",{name:"Refresh changes",exact:true}).click();
      await region.getByText("Platform release · ddddddddd").waitFor();
      assert.doesNotMatch(await region.innerText(),/sensitive|T3 thread tracking|Isolated recall test passed/);
      await page.close();
    }
    assert.equal(await db.buildChatTurn.count(),0);
    assert.equal(await relay(poll),null);
  });
