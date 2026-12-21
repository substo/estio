import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildTestDatabase } from "../lib/build/test-postgres";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("canonical rollout closes before worker changes and checks before migration and cutover",()=>{
  const shell=readFileSync("deploy-local-build.sh","utf8");
  const order=["ssh() { python3 scripts/deploy-ssh.py","review_admission close","<<'WORKER_PREFLIGHT'",
    "review_admission check","migrate deploy","review_admission check","Switching live","deploy-guard.py publish"];
  let position=-1;
  for(const entry of order) {
    position=shell.indexOf(entry,position+1);
    assert.ok(position>=0,entry);
  }
  assert.doesNotMatch(shell,/open_gate/);
  execFileSync("bash",["-n","deploy-local-build.sh"]);
});

test("rollout waits for writes, consumes no open permission and refuses incomplete private restores", {skip:!bin},async t=>{
  const {sql,dir,db}=await buildTestDatabase(t,bin!,"admission");
  const run=(statement:string)=>sql("-Atc",statement).toString().trim();
  assert.equal(run("SHOW listen_addresses"),"");
  const args=(action:string)=>["-B","-c",`
import runpy,subprocess,sys
gate=runpy.run_path("scripts/deploy-review-admission.py")
def query(role,sql):
    user="fixture" if role==gate["OWNER"] else role
    return subprocess.check_output([sys.argv[1],"-XwqAt","-v","ON_ERROR_STOP=1","-h",sys.argv[2],"-p","55439","-U",user,"-d","postgres","-c",sql],text=True).strip()
print(gate["enforce"](sys.argv[3],query))
`,bin+"/psql",dir,action];
  const verify=(action:string)=>execFileSync("python3",args(action),{stdio:"pipe",encoding:"utf8"}).trim();
  assert.match(verify("close"),/no runtime grants/);
  assert.throws(()=>verify("open"));
  run("GRANT USAGE ON SCHEMA review_admission TO estio_review_operator");
  assert.throws(()=>verify("close"));
  run("GRANT EXECUTE ON FUNCTION review_admission.close_gate(),review_admission.open_gate(uuid,text) TO estio_review_operator");
  assert.throws(()=>verify("close"),"a missing independent observer blocks rollout");
  run("GRANT USAGE ON SCHEMA review_admission TO estio_review_app; GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app");
  const before=run("SELECT challenge FROM review_admission.gate");
  assert.equal(verify("close"),"DearBuild admission is closed.");
  assert.notEqual(run("SELECT challenge FROM review_admission.gate"),before);
  assert.equal(verify("check"),"DearBuild admission is closed.");
  run("UPDATE review_admission.gate SET challenge=NULL,generation=gen_random_uuid(),serving='{}',changed=pg_current_xact_id()");
  assert.throws(()=>verify("check"));
  let closing:Promise<{stdout:string}>|undefined;
  await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT review_admission.sample(true)`;
    closing=promisify(execFile)("python3",args("close"),{encoding:"utf8"});
    for(let i=0;i<80;i++){
      if(run("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE usename='estio_review_operator' AND wait_event_type='Lock')")==="t") return;
      await new Promise(done=>setTimeout(done,20));
    }
    assert.fail("operator did not wait for an admitted writer");
  });
  assert.equal((await closing)?.stdout.trim(),"DearBuild admission is closed.");
  assert.equal(verify("check"),"DearBuild admission is closed.");
  run("ALTER SCHEMA review_admission RENAME TO missing");
  assert.throws(()=>verify("check"));
  assert.throws(()=>verify("close"));
});
