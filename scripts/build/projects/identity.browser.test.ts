import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { independentDatabase } from "./isolated.test.fixture";
import { authenticatedConsole } from "./host";
import { desktopConsole } from "./desktop";
import { administer } from "./connector";
import { previewProject, registerProject } from "./onboard";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("members can tell identical project and feature names apart before opening a decision", {skip:!bin}, async t=>{
  const {db,dir,sql,token}=await independentDatabase(t,bin!);
  sql("-c","INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice'),('bob','Bob')");
  const brief={name:"Shop",audience:"Visitors",outcome:"Find products",success:"View a result"};
  async function create(folder:string) {
    const checkout=dir+"/"+folder, repository="github.com/example/"+folder;
    for(const route of ["catalog","offers"]) {
      mkdirSync(checkout+"/app/"+route,{recursive:true});
      writeFileSync(checkout+"/app/"+route+"/page.tsx","not public");
    }
    const git=(...args:string[])=>execFileSync("git",args,{cwd:checkout,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    git("init");
    git("remote","add","origin","https://"+repository);
    git("add",".");
    git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","pages");
    const revision=git("rev-parse","HEAD");
    const project=await registerProject(db,"alice",checkout,previewProject(checkout,{repository,revision,brief}));
    await administer(db,project,"alice",{action:"reviewer",subject:"bob",enabled:true});
    const links=new Map<string,string>();
    for(const route of ["/catalog","/offers",null]) {
      const feature=(await administer(db,project,"alice",{
        action:"feature",name:"Search",purpose:"Find an item",route,previous:null
      })).featureId!;
      await administer(db,project,"alice",{action:"decision",feature,version:1,previous:0,
        rule:"Show "+(route??"general")+" results",reason:"Keep scope",source:"Owner"});
      links.set(route??"No page","#"+project+"/feature/"+feature);
    }
    return {project,repository,links};
  }
  const first=await create("store");
  const other=await create("second-"+"x".repeat(75));
  const before=()=>sql("-Atc","SELECT jsonb_agg(d ORDER BY feature) FROM build_connection.decision d").toString();
  const original=before();
  for(const user of ["alice","bob"]) await t.test(user==="alice"?"phone owner":"desktop reviewer",async sub=>{
    const owner=user==="alice";
    const login=token(user);
    const client=await authenticatedConsole(db,login);
    const list=await client({action:"list"});
    if(!owner) for(const entry of [first,other]) assert.ok(!JSON.stringify(list).includes(entry.repository));
    const window=await desktopConsole(db,login,{headless:true,width:owner?390:1440});
    sub.after(()=>window.close());
    const {page}=window;
    page.setDefaultTimeout(5000);
    const projects=page.getByRole("button",{name:/^Shop ·/});
    await projects.first().waitFor();
    assert.equal(await projects.count(),2);
    const labels=await projects.allInnerTexts();
    assert.equal(new Set(labels).size,2,"Two indistinguishable project buttons");
    const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
    assert.ok(await fits());
    for(const entry of [first,other]) {
      const hint=owner?entry.repository:entry.project.slice(8,16);
      const project=projects.filter({hasText:hint});
      assert.equal(await project.count(),1);
      if(!owner) assert.match(await project.innerText(),/Visitors/);
      await project.press("Enter");
      const links=page.getByRole("link",{name:/^Search · Find an item/});
      await links.first().waitFor();
      await page.getByText(owner?hint:"Project "+hint,{exact:true}).waitFor();
      assert.equal(new Set(await links.allInnerTexts()).size,3,"Two indistinguishable feature links");
      const search=page.getByLabel("Find a feature or page");
      await search.fill("GENERAL results");
      assert.equal(await links.count(),1,"Find a feature by the rule without knowing its name");
      assert.equal(await links.getAttribute("href"),entry.links.get("No page"));
      await page.getByText("Decision · Show general results",{exact:true}).waitFor();
      await search.fill("/offers");
      assert.equal(await links.count(),1);
      assert.equal(await links.getAttribute("href"),entry.links.get("/offers"));
      assert.match(await links.innerText(),/\/offers/);
      await search.fill("");
      for(const [route,href] of entry.links) {
        const link=links.filter({hasText:route});
        assert.equal(await link.getAttribute("href"),href);
        await link.press("Enter");
        const decision=page.getByRole("region",{name:"Feature decision"});
        await decision.getByText("Feature revision 1 · "+route,{exact:true}).waitFor();
        await decision.getByText("Show "+(route==="No page"?"general":route)+" results",{exact:true}).waitFor();
        assert.equal(new URL(page.url()).hash,href);
        assert.ok(await fits());
        if(!owner) assert.doesNotMatch(await page.content(),/github\.com\/example|Device setup/);
      }
      await page.getByRole("button",{name:"All projects"}).press("Enter");
      await projects.first().waitFor();
    }
    if(!owner) {
      await administer(db,other.project,"alice",{action:"reviewer",subject:user,enabled:false});
      await window.check();
      assert.ok(page.isClosed());
      const remaining=await client({action:"list"});
      assert.ok(remaining.kind==="list");
      assert.deepEqual(remaining.projects.map(item=>item.project),[first.project]);
      await assert.rejects(client({action:"open",project:other.project}));
    }
  });
  assert.equal(before(),original);
  await t.test("only the latest current decision is searchable within its project",async sub=>{
    const change=async(route:string,rule:string|null)=>{
      const feature=first.links.get(route)!.split("/").at(-1)!;
      await administer(db,first.project,"alice",{action:"decision",feature,version:1,previous:1,
        rule,reason:"Prevent duplicate suggestions",source:"Owner"});
    };
    await change("/offers","Rank exact matches first");
    await change("/catalog",null);
    await administer(db,first.project,"alice",{action:"feature",name:"New search",purpose:"Find an item",route:null,
      previous:{id:first.links.get("No page")!.split("/").at(-1)!,version:1}});
    const login=token("bob");
    const reader=await authenticatedConsole(db,login);
    const result=await reader({action:"open",project:first.project});
    assert.ok(result.kind==="detail");
    assert.deepEqual(result.detail.searchRules,[{feature:first.links.get("/offers")!.split("/").at(-1),
      rule:"Rank exact matches first",reason:"Prevent duplicate suggestions"}]);
    await assert.rejects(reader({action:"open",project:other.project}));
    const window=await desktopConsole(db,login,{headless:true,width:390});
    sub.after(()=>window.close());
    const {page}=window;
    page.setDefaultTimeout(5000);
    await page.getByRole("button",{name:/^Shop · REVIEWER/}).press("Enter");
    const search=page.getByLabel("Find a feature or page");
    await search.fill("Show");
    await page.getByText("No matching features.",{exact:true}).waitFor();
    await search.fill("duplicate suggestions");
    const hit=page.getByRole("link",{name:/^Search · Find an item/});
    assert.equal(await hit.count(),1);
    assert.equal(await hit.getAttribute("href"),first.links.get("/offers"));
    await page.getByText("Reason · Prevent duplicate suggestions",{exact:true}).waitFor();
    await hit.press("Enter");
    await page.getByRole("region",{name:"Feature decision"}).getByText("Rank exact matches first",{exact:true}).waitFor();
    assert.equal(await page.getByText("Change or withdraw decision").count(),0);
  });
});
