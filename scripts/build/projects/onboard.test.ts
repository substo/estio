import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import test, {type TestContext} from "node:test";
import {previewProject} from "./onboard";

function source(t:TestContext) {
  const root=mkdtempSync(join(tmpdir(),"project-pages-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const repository="github.com/example/shop";
  const git=(...args:string[])=>execFileSync("git",["-c","core.hooksPath=/dev/null",...args],
    {cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init");
  git("remote","add","origin","https://"+repository+".git");
  const add=(name:string)=>{
    mkdirSync(dirname(join(root,name)),{recursive:true});
    writeFileSync(join(root,name),'throw Error("do not run or show this source")');
  };
  const commit=(...names:string[])=>{
    names.forEach(add);
    git("add",".");
    git("-c","user.name=fixture","-c","user.email=test@example.invalid","-c","commit.gpgsign=false",
      "commit","--allow-empty","-m","Pages");
    const revision=git("rev-parse","HEAD");
    return ()=>previewProject(root,{repository,revision,
      brief:{name:"Shop",audience:"Visitors",outcome:"Find products",success:"View a result"}});
  };
  return {root,add,commit};
}

test("a second app can combine Pages and App Router screens without listing internal code or slots",t=>{
  const {root,add,commit}=source(t);
  add("src/app/(shop)/catalog/page.tsx");
  symlinkSync("./catalog/page.tsx",join(root,"src/app/(shop)/page.tsx"));
  const preview=commit("src/app/(shop)/catalog/@dialog/page.tsx","src/app/_draft/page.tsx",
    "src/app/(shop)/catalog/(.)details/page.tsx","src/app/account/page.js","src/app/help/[[...parts]]/page.jsx",
    "src/pages/index.js","src/pages/orders/index.ts","src/pages/orders/[id].tsx","src/pages/docs/[...path].jsx",
    "src/pages/api/export.ts","src/pages/_app.tsx","src/pages/_document.tsx","src/pages/_error.tsx",
    "src/pages/models.d.ts","src/pages/404.tsx","src/pages/500.tsx","next.config.js");
  add("src/pages/uncommitted.tsx");
  const draft=preview();
  assert.deepEqual(draft.gaps,[]);
  assert.deepEqual(draft.pages.map(p=>p.route).sort(),["/","/account","/catalog","/docs/[...path]",
    "/help/[[...parts]]","/orders","/orders/[id]"]);
  assert.equal(draft.pages.find(p=>p.route==="/")?.name,"Home");
  assert.doesNotMatch(JSON.stringify(draft),/do not run|_draft|uncommitted|@dialog/);
});

test("root directories take priority independently and duplicate URLs stay out of proposed pages",t=>{
  const {commit}=source(t);
  const draft=commit("app/contacts/page.tsx","app/(group)/contacts/page.js","app/tasks/page.ts",
    "src/app/shadow/page.tsx","src/pages/tasks/index.jsx","src/pages/docs/[slug].js","src/pages/docs/[id].tsx",
    "src/pages/blog.tsx","src/pages/blog/index.tsx","src/pages/home/index.js")();
  assert.deepEqual(draft.pages,[{name:"Home",route:"/home"}]);
  assert.deepEqual(draft.gaps.sort(),["/blog","/contacts","/docs/[id]","/docs/[slug]","/tasks"]);
});

test("distinguish an empty repository from files without recognized pages and refuse a stale preview",t=>{
  const {commit}=source(t);
  const empty=commit();
  assert.equal(empty().coverage,"empty");
  const unknown=commit("README.md","app/api/message/route.ts","public/index.html");
  assert.throws(empty,/revision changed/);
  assert.equal(unknown().coverage,"unrecognized");
  const draft=commit("pages/index.jsx","src/pages/shadow.js","app/unsupported name/page.tsx")();
  assert.equal(draft.coverage,"partial");
  assert.deepEqual(draft.pages,[{name:"Home",route:"/"}]);
  assert.doesNotMatch(JSON.stringify(draft),/unsupported name|shadow/);
});

test("conflicting dynamic routes stay out of the preview in either directory order",t=>{
  const {commit}=source(t);
  const draft=commit(
    "app/help/page.tsx","pages/help/[[...parts]].tsx",
    "app/[[...home]]/page.tsx","pages/index.tsx",
    "app/files/[...path]/page.tsx","pages/files/[[...slug]].ts",
    "app/(shop)/org/[team]/members/page.tsx","pages/org/[org]/profile.tsx","pages/org/[team]/billing.tsx",
    "app/orders/[id]/[id]/page.tsx","pages/items/[item-id]/[itemid].tsx",
    "pages/users/[...rest]/details.tsx","pages/writers/[[...name]]/more.ts",
    "app/blog/page.tsx","pages/blog/[...path].js","pages/blog/[slug].tsx",
    "pages/team/[id]/a.tsx","app/team/[id]/b/page.tsx","pages/team/new.tsx"
  )();
  assert.equal(draft.issues["/help"],"parentOverlap");
  assert.equal(draft.issues["/files/[...path]"],"restConflict");
  assert.equal(draft.issues["/users/[...rest]/details"],"restPosition");
  assert.equal(draft.issues["/org/[team]/members"],"parameterConflict");
  assert.equal(draft.issues["/orders/[id]/[id]"],"repeatedParameter");
  assert.deepEqual(draft.pages.map(p=>p.route).sort(),[
    "/blog","/blog/[...path]","/blog/[slug]","/team/[id]/a","/team/[id]/b","/team/new"
  ]);
  assert.deepEqual(draft.gaps.sort(),[
    "/","/[[...home]]","/files/[...path]","/files/[[...slug]]","/help","/help/[[...parts]]",
    "/items/[item-id]/[itemid]","/orders/[id]/[id]","/org/[org]/profile","/org/[team]/billing",
    "/org/[team]/members","/users/[...rest]/details","/writers/[[...name]]/more"
  ].sort());
});
