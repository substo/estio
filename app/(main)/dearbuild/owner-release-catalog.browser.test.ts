import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
// Public revision and build pairs from the deployment records. All other
// fields, the local release sequence, authorization and the relay are fixtures.
const releases = [
  ["474cb9ad6e299b77740b18e98c84e028f4240e36", "wuHy3c215nH39btZ2BYEj", "Work explains earlier releases"],
  ["c74fc44e751d0df1627a540a2444013880bf2534", "XOKV8KUWlRzmgIm7dZoOQ", "Keep typing in App architecture search"],
  ["98a65624b8dd66886f81794cc6aaf9889b471200", "b8mFas6bvYkDZNawoi7WW", "Reopen a T3 thread from its task"],
  ["8403676ea8db9e504c4f7e6af5c431d4e872823e", "OXVZLzjMtJpQWt6bly8BV", "Find closed tasks that need T3 follow-up"],
  ["cb677e73f11d7bbc453a17338f9d0be5f3edfaeb", "3sL2GRcQsuV8q93CXGe1U", "Find API routes and tables from a feature"],
  ["a789cf09d97eca9fb5065ae92e9b40db57ea0bca", "kG5CkUOVUa5bAGMhwYc0P", "Trace database calls and check T3 follow-up"],
] as const;

test("Work explains the architecture and T3 releases in order and withholds descriptions for other builds",
  {skip:!bin,timeout:90000}, async t=>{
    const {session,post,relay,poll,db,web}=await taskWorkspace(t,bin!);
    assert.equal(await relay(poll),null);
    const earlier={revision:"a".repeat(40),buildId:"previous",slot:"blue" as const,
      at:"2026-12-23T12:00:00+00:00",fingerprint:"a".repeat(64)};
    await web.publish(earlier,{...earlier,slot:"green",revision:"b".repeat(40),at:"2026-12-23T11:00:00+00:00"});
    let graph=earlier.revision;
    await writeFile(web.artifact("dearbuild-parents.json"),JSON.stringify({
      head:earlier.revision,buildId:earlier.buildId,fingerprint:earlier.fingerprint,parents:graph,
    }));
    let previous=earlier.revision;
    for (const [i,[revision,buildId]] of releases.entries()) {
      graph=revision+" "+previous+"\n"+graph;
      await web.publishAfter({revision,buildId,slot:i%2?"blue":"green",fingerprint:String(i+1).repeat(64),
        at:"2026-12-23T"+(13+i)+":00:00+00:00"},graph);
      previous=revision;
    }
    const history=async(app:string|null)=>{
      const response=await post({action:"changes",app,index:0,version:null},"v3",undefined,"v1");
      assert.equal(response.status,200);
      const raw=await response.text();
      for (const [,buildId] of releases) assert.ok(!raw.includes(buildId));
      return chatSnapshot.parse(JSON.parse(raw)).changes!;
    };
    const expected=[...releases].reverse().map(([, ,title])=>title);
    const estio=await history("estio");
    const notes=estio.slice(0,releases.length);
    assert.deepEqual(notes.map(row=>row.what),expected);
    assert.deepEqual((await history(null)).slice(0,releases.length),notes);
    const substo=await history("substo");
    assert.ok(substo.some(row=>row.app==="both"),"Earlier shared history stays available");
    assert.ok(!substo.some(row=>releases.some(([revision])=>row.revision===revision)));
    assert.ok(notes.every(row=>row.thread===null && row.state==="published" && row.app==="estio" && !row.product));
    assert.deepEqual(notes.filter(row=>row.serving).map(row=>row.revision),[previous]);
    for (const width of [390,1440]) {
      const {page}=await session(width);
      await page.getByRole("button",{name:"Work",exact:true}).press("Enter");
      const region=page.getByRole("region",{name:"Recent changes"});
      const edition=page.getByRole("combobox",{name:"Edition",exact:true});
      await edition.selectOption("estio");
      const summaries=region.locator("summary");
      await summaries.filter({hasText:expected[0]}).waitFor({timeout:5000});
      assert.equal(await summaries.count(),3);
      await region.getByRole("button",{name:/Show all .* on this page/}).click();
      assert.deepEqual((await summaries.allInnerTexts()).slice(0,releases.length).map(s=>s.split("\n")[0]),expected);
      for(const note of notes) {
        const row=summaries.filter({hasText:note.what});
        await row.press("Enter");
        for (const value of [note.why,note.how,note.checks])
          await region.getByText(value,{exact:true}).waitFor({timeout:5000});
        assert.equal(await region.getByRole("button",{name:"Open task"}).count(),0);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await row.press("Enter");
      }
      await edition.selectOption("substo");
      for(const title of expected)
        await summaries.filter({hasText:title}).waitFor({state:"detached",timeout:5000});
      await page.close();
    }
    // A rebuild can reuse the commit. Keep its occurrence separate and
    // attribute neither the original explanation nor its checks to it.
    await web.publishAfter({...earlier,slot:"green",revision:previous,buildId:"other",at:"2026-12-23T19:00:00+00:00"},graph);
    const repeated=await history(null);
    assert.match(repeated[0].what,/^Published again · Platform release/);
    assert.notEqual(repeated[0].checks,notes[0].checks);
    assert.equal(repeated.filter(row=>row.what===notes[0].what).length,1);
    assert.equal(await db.buildChatTurn.count(),0);
    assert.equal(await relay(poll),null);
  });
