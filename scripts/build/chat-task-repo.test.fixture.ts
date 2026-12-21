import type { TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";

// This repository has a synthetic origin for identity checks. No transport
// can use it. Commit and inspect only the local test files.
export function taskRepo(t: TestContext) {
  const directory = realpathSync(mkdtempSync("/tmp/task-bridge-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const root = directory + "/root", checkout = directory + "/legacy", tree = directory + "/task";
  const git = (...args: string[]) => execFileSync("git",args,{cwd:directory,env:{...process.env,GIT_ALLOW_PROTOCOL:""},encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
  const commit = (dir:string)=>git("-C",dir,"-c","user.name=fixture","-c","user.email=test@example.invalid","commit","-m","fixture");
  git("init",root);
  git("-C",root,"remote","add","origin","https://github.com/substo/estio.git");
  mkdirSync(root+"/scripts");
  writeFileSync(root+"/scripts/worktree-budget.py","import sys\nassert sys.argv[1:] == ['1']\n");
  git("-C",root,"add",".");
  commit(root);
  git("-C",root,"update-ref","refs/remotes/origin/release/studio-go-live","HEAD");
  git("-C",root,"worktree","add","-b","build/ask-test",checkout);

  return { root, checkout, tree, directory, git, commit };
}
