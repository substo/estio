import type { TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";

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

// Process-local transport for the isolated relay test. Serve one synthetic
// remote reference. All other Git calls run with network protocols disabled.
export function offlineTaskRef(t: TestContext, directory: string, branch: string) {
  if (!/^t3\/dearbuild-[a-f0-9-]{36}$/.test(branch)) throw Error("Invalid test branch");
  const bin = directory + "/bin";
  mkdirSync(bin,{mode:0o700});
  const oldPath = process.env.PATH!;
  const git = execFileSync("/bin/sh", ["-c","command -v git"],{encoding:"utf8"}).trim();
  if (!/^\/[A-Za-z0-9_./-]+$/.test(git)) throw Error("Expected an absolute local Git executable");
  writeFileSync(bin+"/git", `#!/bin/sh
set -eu
if [ "$1" = ls-remote ]; then
  [ "$#" = 4 ] && [ "$2" = --refs ] && [ "$3" = https://github.com/substo/estio.git ] &&
    [ "$4" = refs/heads/${branch} ] || exit 4
  cd "$(dirname "$0")"
  printf '%s\\n' "$4" >> reads
  [ ! -f offline ] || exit 128
  if [ -f response ]; then cat response; exit "$(cat status)"; fi
  printf '%s\\t%s\\n' "$(cat head)" "$4"
  exit 0
fi
export GIT_ALLOW_PROTOCOL=''
exec "${git}" "$@"
`, {mode:0o700,flag:"wx"});
  writeFileSync(bin+"/reads","");
  process.env.PATH = bin+":"+oldPath;
  t.after(()=>{process.env.PATH=oldPath;});
  return {
    unavailable:()=>writeFileSync(bin+"/offline",""),
    record(head:string) {
      if (!/^[a-f0-9]{40}$/.test(head)) throw Error("Expected one test commit");
      writeFileSync(bin+"/head",head);
      rmSync(bin+"/offline",{force:true});
    },
    reads:()=>readFileSync(bin+"/reads","utf8").split("\n").filter(Boolean),
  };
}
