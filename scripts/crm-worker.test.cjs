const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {spawn} = require("node:child_process");
const {setTimeout: delay} = require("node:timers/promises");
const {ownsQueues, reconcile} = require("./start-crm-worker.cjs");

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "estio-queues-")));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const state = path.join(dir, ".deploy-state");
  fs.mkdirSync(state);
  const link = path.join(dir,"estio-app");
  const release = (slot) => fs.writeFileSync(path.join(state,"current-release.json"),
    JSON.stringify({slot, buildId: slot + "-build"}));
  function point(root) {
    fs.rmSync(link,{force:true});
    fs.symlinkSync(root,link);
  }
  const slots = ["blue","green"].map(slot => {
    const root = path.join(dir, "estio-app-" + slot);
    fs.mkdirSync(path.join(root,".next/server"), {recursive:true});
    fs.writeFileSync(path.join(root,".next/BUILD_ID"),slot + "-build");
    return root;
  });
  fs.symlinkSync(path.resolve("node_modules"),path.join(dir,"node_modules"));
  point(slots[0]);
  release("blue");
  return {dir, state, point, release, blue:slots[0], green:slots[1]};
}

test("no double claims during soak, rollback, migration hold or legacy handoff", t => {
  const {blue, green, point, release, state} = fixture(t);
  const owners = () => [ownsQueues(blue,"blue-build"), ownsQueues(green,"green-build")];
  assert.deepEqual(owners(),[true,false]);
  point(green);
  assert.deepEqual(owners(),[false,false]);
  point(blue);
  assert.deepEqual(owners(),[true,false]);
  point(green);
  release("green");
  assert.deepEqual(owners(),[false,true]);
  assert.equal(ownsQueues(green,"stale-build"),false);
  for (const file of [path.join(state,"postgres-claims-held"),path.join(green,".next/legacy-crm")]) {
    fs.writeFileSync(file,"");
    assert.deepEqual(owners(),[false,false]);
    fs.unlinkSync(file);
  }
  fs.writeFileSync(path.join(state,"current-release.json"),"{");
  assert.deepEqual(owners(),[false,false]);
});

test("old worker acknowledges pause only after its last job finishes", async () => {
  let finish, done = false;
  const job = new Promise(resolve => {finish=resolve;});
  const waiting = reconcile([{pause:()=>job}],false).then(state=>{ done=true; return state; });
  await delay(10);
  assert.equal(done,false);
  finish();
  assert.equal(await waiting,"paused");
  await assert.rejects(reconcile([{isPaused:()=>false,isRunning:()=>false}],true),/stopped/);
});

test("bundled CRM entrypoint starts all five real factories paused and follows publication", async t => {
  const {dir, green, blue, point, release} = fixture(t);
  const stub = path.join(dir,"bull.cjs");
  fs.writeFileSync(stub, `
    const {EventEmitter}=require('node:events');
    class Worker extends EventEmitter {
      constructor(name,fn,opts) {
        super();
        if (opts.autorun || opts.concurrency > 2) throw Error('unbounded');
        require('node:fs').appendFileSync("workers", name+" "+opts.concurrency+"\\n");
      }
      async waitUntilReady(){}
      async pause(){this.paused=true}
      isPaused(){return this.paused}
      isRunning(){return !this.paused}
      resume(){this.paused=false;this.emit("resumed")}
      async close(){}
    }
    module.exports={Worker};
  `);
  const recovery = path.join(dir,"recovery.cjs");
  fs.writeFileSync(recovery, `
    module.exports={
      recoverStaleContactClassificationRuns:async()=>require("node:fs").appendFileSync("recoveries","1"),
      listActiveContactClassificationRunIds:async()=>[],
    };
  `);
  const preload = path.join(dir,"offline.cjs");
  fs.writeFileSync(preload, 'require("node:net").Socket.prototype.connect = () => { throw Error("offline test"); };');
  require("esbuild").buildSync({
    entryPoints:["instrumentation.ts"], platform:"node", format:"cjs", bundle:true, packages:"external",
    alias:{"bullmq":stub,"@/lib/ai/contact-classification/job":recovery, "server-only":require.resolve("next/dist/compiled/server-only/empty")},
    outfile:path.join(green,".next/server/instrumentation.js"),logLevel:"error",
  });
  const child = spawn(process.execPath, ["--require",preload,path.resolve("scripts/start-crm-worker.cjs")],
    {cwd:green,env:{NODE_ENV:"production",DATABASE_URL:"postgresql://test:test@127.0.0.1:1/test"},stdio:["ignore","pipe","pipe"]});
  let error="";
  child.stderr.on("data",chunk=>{error+=chunk;});
  const exit = new Promise(resolve=>child.once("exit",resolve));
  t.after(async()=>{if(child.exitCode===null) child.kill("SIGKILL");await exit;});
  async function expect(status) {
    const file=path.join(green,".next/crm-state");
    for(let i=0;i<100 && child.exitCode===null;i++){
      if(fs.existsSync(file) && fs.readFileSync(file,"utf8").trim()===child.pid+" "+status) return;
      await delay(100);
    }
    assert.fail(status+" "+error);
  }
  await expect("paused");
  assert(!fs.existsSync(path.join(green,"recoveries")));
  const names=fs.readFileSync(path.join(green,"workers"),"utf8").trim().split("\n");
  assert.equal(new Set(names).size,5);
  point(green);
  release("green");
  await expect("active");
  assert.equal(fs.readFileSync(path.join(green,"recoveries"),"utf8"),"1");
  point(blue);
  await expect("paused");
  child.kill("SIGTERM");
  assert.equal(await exit,0);
});

test("legacy queue drain rejects active jobs and unreadable counts", async () => {
  const {legacyIdle} = require("./start-crm-worker.cjs");
  const queue = count => ({keys:{active:"active"},client:{llen:async key=>{
    assert.equal(key,"active");
    return count;
  }}});
  assert.equal(await legacyIdle([queue(0),queue(2)]),false);
  assert.equal(await legacyIdle([queue(0),queue(0)]),true);
  assert.equal(await legacyIdle([queue(null)]),false);
  await assert.rejects(legacyIdle([{}]));
});

test("PM2 handoff requires a fresh receipt from the matching PID and a local pause before removal", t => {
  const {dir,green,blue} = fixture(t);
  const bin = path.join(dir,"bin");
  fs.mkdirSync(bin);
  for(const [name,body] of Object.entries({
    pm2: `case "$1" in
      pid) echo 42 ;;
      start) echo "${process.pid} paused" > .next/crm-state ;;
      delete) touch "$FIXTURE/deleted" ;;
    esac`,
    stat: 'echo "$FIXTURE_MTIME"',
    sleep:'exit 0',
  })) fs.writeFileSync(path.join(bin,name),"#!/bin/bash\n"+body+"\n",{mode:0o755});
  const run = (op,mtime=Math.floor(Date.now()/1000))=>require("node:child_process").spawnSync(
    "/bin/bash", ["scripts/crm-deploy.sh",op,green,blue],
    {env:{PATH:bin+":/bin:/usr/bin",FIXTURE:dir,FIXTURE_MTIME:String(mtime)},timeout:8000});
  assert.equal(run("stage").status,1);
  assert(fs.existsSync(path.join(green,".next/legacy-crm")));
  fs.writeFileSync(path.join(green,".next/crm-state"),"42 active\n");
  assert.equal(run("active").status,0);
  assert.equal(run("remove").status,1);
  assert(!fs.existsSync(path.join(dir,"deleted")));
  fs.writeFileSync(path.join(green,".next/crm-state"),"42 paused\n");
  assert.equal(run("remove",1).status,1);
  assert.equal(run("remove").status,0);
  assert(fs.existsSync(path.join(dir,"deleted")));
});

test("the guarded deployment stages consumers before the switch and confirms both pauses before publish",()=>{
  const text=fs.readFileSync("deploy-local-build.sh","utf8");
  const order=["web-slot.py memory 768","PROCESS_ROLE=web pm2 start","web-slot.py memory 384",
    'crm-deploy.sh" stage','studio-deploy-readiness.sh"','TRAFFIC_CHANGED=1','Post-switch soak checks passed',
    'crm-deploy.sh" paused','crm-deploy.sh" paused','deploy-guard.py publish','RELEASE_COMMITTED=1',
    'web-slot.py" drain','crm-deploy.sh" remove','crm-deploy.sh" active'];
  let at=-1;
  for(const needle of order) {
    at=text.indexOf(needle,at+1);
    assert.notEqual(at,-1,needle);
  }
  assert(text.includes('pm2 delete "estio-crm-'));
});
