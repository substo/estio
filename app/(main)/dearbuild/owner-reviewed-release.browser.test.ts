import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { chatSnapshot } from "@/lib/build/owner-chat-api";
import { taskWorkspace } from "./owner-task.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Work shows reviewed external edits on publication, separates editions and preserves their checks on rollback",
  { skip: !bin, timeout: 90000 }, async t => {
    const { session, post, relay, poll, db, web } = await taskWorkspace(t, bin!);
    await relay(poll);
    const revision = "541b77910f1cb2c9e885fa9332d065fc2d192cec";
    const title = "Request a replacement plan in the original chat";
    const earlier = { revision: "a".repeat(40), buildId: "previous-build", fingerprint: "1".repeat(64),
      slot: "blue" as const, at: "2026-12-22T13:00:00+00:00" };
    const release = { revision: "b".repeat(40), buildId: "next-build", fingerprint: "2".repeat(64),
      slot: "green" as const, at: "2026-12-22T14:00:00+00:00" };
    const history = async (app: string | null, product?: {id:string;revision:number}) => {
      // Earlier dashboards negotiate task inclusion without reviewed edits.
      const response = await post({ action:"changes", app, product, index:0, version:null },"v3",undefined,"v1");
      assert.equal(response.status, 200);
      const raw = await response.text();
      assert.doesNotMatch(raw, /previous-build|next-build|fingerprint|token/);
      return chatSnapshot.parse(JSON.parse(raw)).changes!;
    };
    await web.publish(earlier, { ...release, revision:"c".repeat(40), at:"2026-12-21T12:00:00+00:00" });
    await writeFile(web.artifact("dearbuild-parents.json"), JSON.stringify({
      head: earlier.revision, buildId: earlier.buildId, fingerprint: earlier.fingerprint, parents: earlier.revision,
    }));
    assert.ok(!(await history(null)).some(row => row.what === title));
    const graph = [release.revision+" "+revision, revision+" "+earlier.revision, earlier.revision].join("\n");
    await web.publishAfter(release, graph);
    const current = (await history(null))[0];
    assert.equal(current.what, title);
    assert.equal(current.publishedIn, release.revision);
    assert.equal(current.thread, null);
    assert.equal(current.serving, true);
    assert.deepEqual((await history("estio"))[0], current);
    assert.ok(!(await history("substo")).some(row => row.what === title));
    assert.deepEqual(await history("estio", {id:"pilot-20261220-studio-source-import", revision:1}), []);

    const views = [];
    for (const width of [390, 1440]) {
      const { page } = await session(width);
      const button = (name:string) => page.getByRole("button", { name, exact:true });
      const edition = page.getByRole("combobox", { name:"Edition", exact:true });
      const region = page.getByRole("region", { name:"Recent changes" });
      const row = region.locator("summary").filter({ hasText:title });
      await button("Work").press("Enter");
      await row.waitFor();
      await edition.selectOption("substo");
      await row.waitFor({state:"detached"});
      await edition.selectOption("estio");
      await row.press("Enter");
      assert.match(await row.innerText(), /In current release/);
      await region.getByText("Edit checks", {exact:true}).waitFor();
      await region.getByText(release.revision.slice(0,12), {exact:true}).waitFor();
      await region.getByText(current.checks, {exact:true}).waitFor();
      assert.equal(await button("Open task").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      views.push({button, row, region, page});
    }

    await web.publishAfter({...earlier, at:"2026-12-22T15:00:00+00:00"}, earlier.revision);
    for (const {button, row, region} of views) {
      await button("Refresh changes").press("Enter");
      await row.filter({hasText:"Outside current release"}).waitFor();
      assert.match(await row.innerText(), /Commit excluded/);
      assert.equal(await row.count(), 1);
      await row.press("Enter");
      await region.getByText(`Release ${release.revision.slice(0,12)} → ${earlier.revision.slice(0,12)}`,{exact:true}).waitFor();
      await region.getByText(current.checks,{exact:true}).waitFor();
    }
    await web.publishAfter({...release, at:"2026-12-22T16:00:00+00:00"}, graph);
    const restored = await history(null);
    assert.match(restored[0].what, /Published again/);
    assert.deepEqual(restored.filter(row => row.what === title), [current]);
    for (const {button, row, region, page} of views) {
      await button("Refresh changes").press("Enter");
      await row.filter({hasText:"Commit restored"}).waitFor();
      assert.match(await row.innerText(), /In current release/);
      await row.press("Enter");
      await region.getByText(`Release ${earlier.revision.slice(0,12)} → ${release.revision.slice(0,12)}`,{exact:true}).waitFor();
      await region.getByText("First seen in "+release.revision.slice(0,12)).waitFor();
      await region.getByText(current.checks,{exact:true}).waitFor();
      assert.equal(await button("Open task").count(),0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    // Two changes can arrive together. Keep each explanation distinct and
    // withhold both when the owner switches to the other edition.
    const later={...earlier,revision:"d".repeat(40),buildId:"combined",at:"2026-12-23T16:00:00+00:00"};
    const planner="a44c2510bc7692b26ca05ba4365536c52a88d60b";
    const verify="89d7ee07d999e208f0c0f76875ec62a7ce3085d8";
    await web.publishAfter(later,[later.revision+" "+planner,planner+" "+verify,verify+" "+release.revision,graph].join("\n"));
    const notes=(await history("estio")).filter(c=>c.publishedIn===later.revision);
    assert.deepEqual(notes.map(c=>c.revision),[planner,verify]);
    assert.ok(!(await history("substo")).some(c=>c.publishedIn===later.revision));
    for (const {button,region,page} of views) {
      await button("Refresh changes").press("Enter");
      for (const note of notes) {
        const detail=region.locator("details").filter({hasText:note.what});
        await detail.locator("summary").press("Enter");
        for(const text of [note.why,note.how,note.checks]) await detail.getByText(text,{exact:true}).waitFor();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      assert.equal(await button("Open task").count(),0);
      await page.getByRole("combobox",{name:"Edition",exact:true}).selectOption("substo");
      for(const note of notes) await region.getByText(note.checks,{exact:true}).waitFor({state:"detached"});
    }
    assert.equal(await db.buildChatTurn.count(), 0);
    assert.equal(await relay(poll), null);
  });
