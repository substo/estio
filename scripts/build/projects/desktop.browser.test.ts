import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync,writeFileSync } from "node:fs";
import { independentDatabase } from "./isolated.test.fixture";
import { authenticatedConsole } from "./host";
import { desktopConsole } from "./desktop";
import { administer } from "./connector";

const bin=process.env.DEARBUILD_TEST_PG_BIN;
test("idle project windows track the records on screen", {skip:!bin},async t=>{
  const {db,dir,sql,token}=await independentDatabase(t,bin!);
  const checkout=dir+"/shop", repository="github.com/example/shop";
  mkdirSync(checkout+"/app/cart",{recursive:true});
  writeFileSync(checkout+"/app/cart/page.tsx","private implementation");
  const git=(...args:string[])=>execFileSync("git",args,{cwd:checkout,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init");
  git("remote","add","origin","https://"+repository);
  git("add",".");
  git("-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","cart");
  const revision=git("rev-parse","HEAD");
  sql("-c",`INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice'),('bob','Bob');
    INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','${repository}','${checkout}','${revision}')`);
  const login=token("alice");
  const owner=await authenticatedConsole(db,login);
  const brief={name:"Shop",audience:"Visitors",outcome:"Find products",success:"View a result"};
  const draft=await owner({action:"preview",source:repository,brief});
  assert.ok(draft.kind==="preview");
  const saved=await owner({action:"confirm",token:draft.token});
  assert.ok(saved.kind==="registered");
  const reviewer=(enabled:boolean)=>administer(db,saved.project,"alice",{action:"reviewer",subject:"bob",enabled});
  await reviewer(true);
  await t.test("a renewed membership cannot keep an earlier list visible",async sub=>{
    const window=await desktopConsole(db,token("bob"),{headless:true,width:390});
    sub.after(()=>window.close());
    await window.page.getByRole("button",{name:"Shop · REVIEWER"}).waitFor({timeout:5000});
    await window.check();
    assert.equal(window.page.isClosed(),false);
    await reviewer(false);
    await reviewer(true);
    await window.check();
    assert.equal(window.page.isClosed(),true);
  });
  for(const preview of [false,true]) await t.test("withdraw a repository during "+(preview?"preview":"listing"),async sub=>{
    const window=await desktopConsole(db,login,{headless:true,width:390});
    sub.after(()=>window.close());
    const {page}=window;
    page.setDefaultTimeout(5000);
    await page.getByLabel("Approved repository").waitFor();
    await page.getByLabel("Project name").fill(brief.name);
    sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','github.com/example/new','${checkout}','${revision}')`);
    await window.check();
    assert.equal(await page.getByLabel("Project name").inputValue(),brief.name);
    sql("-c","DELETE FROM build_directory.source WHERE repository='github.com/example/new'");
    if(preview) {
      for(const [name,value] of Object.entries(brief)) await page.locator('input[name="'+name+'"]').fill(value);
      await page.getByRole("button",{name:"Preview pages"}).press("Enter");
      await page.getByText("Cart · /cart").waitFor();
    }
    await window.check();
    assert.equal(page.isClosed(),false);
    sql("-c","DELETE FROM build_directory.source");
    await window.check();
    sql("-c",`INSERT INTO build_directory.source(account,repository,checkout,revision)
      VALUES ('alice','${repository}','${checkout}','${revision}')`);
    assert.equal(page.isClosed(),true);
  });
});
