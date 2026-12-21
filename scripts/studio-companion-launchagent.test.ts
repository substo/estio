import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("additional LaunchAgent uses an isolated label, config and logs across install, restart and removal", t => {
  const home = mkdtempSync(join(tmpdir(),"studio-launch-"));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  // Never run the system launchctl. A shell function takes priority over PATH.
  const call = (...args:string[]) => execFileSync("/bin/bash", ["-c",`
    launchctl() { echo "$*" >>"$HOME/calls"; }
    uname() { echo Darwin; }
    plutil() { grep -q '<key>ProgramArguments</key>' "$2"; }
    source scripts/studio-companion-launchagent.sh "$@"
  `,"scripts/studio-companion-launchagent.sh",...args],{env:{HOME:home,NODE_ENV:"test",PATH:process.env.PATH},stdio:"pipe"});
  const id = "00000000-0000-4000-8000-000000000001";
  const config = join(home,"Library/Application Support/Estio/StudioCompanion");
  const plist = join(home,"Library/LaunchAgents/co.estio.studio-companion");
  mkdirSync(join(config,"profiles",id),{recursive:true});
  writeFileSync(join(config,"config.json"),"{}");
  writeFileSync(join(config,"profiles",id,"config.json"),"{}");
  call("install");
  const primary = readFileSync(plist+".plist","utf8");
  assert.doesNotMatch(primary,/--profile/);
  writeFileSync(join(home,"calls"),"");
  for (const args of [["--profile"],["--profile","../bad"],["--wrong",id]]) assert.throws(()=>call("uninstall",...args));
  assert.equal(readFileSync(join(home,"calls"),"utf8"),"");
  call("install","--profile",id);
  const secondary = plist+"."+id+".plist";
  const spec = readFileSync(secondary,"utf8");
  assert.ok(spec.includes("<string>--profile</string><string>"+id+"</string>"));
  assert.ok(spec.includes("studio-companion."+id+".log"));
  call("restart","--profile",id);
  call("uninstall","--profile",id);
  assert.ok(!existsSync(secondary));
  assert.equal(readFileSync(plist+".plist","utf8"),primary);
  assert.ok(readFileSync(join(home,"calls"),"utf8").trim().split("\n").every(line => line.includes(id)));
});
