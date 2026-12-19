import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, issues, project, report, service } from "../../lib/platform-health/report";
import { crmConcurrency, crmConsumer } from "../../lib/queue/crm-runtime";
import { classify, changes, slotPhase } from "./services";
import { sample, now } from "./fixture";
import { summarize, withBrief } from "./brief";

test("production enqueue paths cannot start consumers and concurrency is bounded", () => {
  for (const role of ["web", "scrape-worker", "all", "studio-worker", ""]) assert.equal(crmConsumer(role, true), false);
  assert.equal(crmConsumer("crm-worker", true), true);
  assert.equal(crmConsumer("all", false), true);
  assert.equal(crmConcurrency("50", 2), 2);
  assert.equal(crmConcurrency("1.2", 2), 1);
  assert.equal(crmConcurrency("unexpected", 1), 1);
});

test("separate output streams keep the correct peak process, GC time and bounded workload names", () => {
  const values = classify([
    "[process] pid=22 uptimeS=60 rssMb=900 heapMb=650/709 loopLagP99Ms=14 limitMb=2000 at=1797623823000 gc=4/21 work=api:2:0:671",
    "[process] pid=11 uptimeS=700 rssMb=1820 heapMb=1716/1730 loopLagP99Ms=80 limitMb=1792 at=1797623530000 gc=6/840 work=customer:1:0:1200,api:3:1:1716",
    "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory",
  ].join("\n"));
  assert.equal(values.peak, 1716);
  assert.equal(values.heap, 650);
  assert.equal(values.pid, 22);
  assert.equal(values.peakPid, 11);
  assert.equal(values.limit, 1792);
  assert.equal(values.gcCount, 10);
  assert.equal(values.gcMs, 861);
  assert.equal(values.exhausted, 1);
  assert.deepEqual(values.work, [{name:"api", started:5, active:0, peak:1716}]);
  assert(!JSON.stringify(values).includes("customer"));
});

test("draining blue can crash independently of the serving heap and release", () => {
  const s = sample();
  const blue = s.services![0], green = s.services![1];
  green.heap = 1286;
  Object.assign(blue, {online:true, peak:1716, exhausted:1, processRevision:"deadbeef",
    phase:slotPhase("blue",true,s.release,s.release!.revision)}, changes(blue, now, 1, now));
  assert.equal(blue.phase, "draining");
  assert.equal(slotPhase("blue",true,s.release), "candidate");
  assert.equal(slotPhase("green",true,s.release), "serving");
  assert.equal(slotPhase("blue",true,null), "unknown");
  assert.equal(slotPhase("blue",false,s.release), "inactive");
  assert.deepEqual(issues(s,null,false,false), ["crash","heap"]);
  assert.equal(project(s).heap, 1286);
  assert.equal(project(s).errors, 1);
  const r = report.parse(advance(null,s,["crash","heap"]));
  assert.equal(r.activity[0].revision,"deadbeef");
  assert.equal(summarize(r).activity![0].phase,"draining");
  assert("health" in withBrief({},r,now,[]));
  assert.equal(service.parse({...blue,phase:undefined}).phase,undefined);
});

test("only the correct CRM worker satisfies readiness and all seven services fit", () => {
  const s = sample();
  const serving = s.services!.find(v=>v.role==="crm-green")!;
  const old = s.services!.find(v=>v.role==="crm-blue")!;
  old.online = true;
  old.queueState = "active";
  serving.queueState = "paused";
  assert(issues(s,null,false,false).includes("crm"));
  old.queueState = "paused";
  serving.queueState = "handover";
  assert(issues(s,null,false,false).includes("crm"));
  Object.assign(s.services![0], {online:true, phase:"draining"});
  assert.deepEqual(issues(s,null,false,false),[]);
  serving.queueState = "active";
  s.services!.forEach(p => p.exhausted = 1);
  assert.equal(summarize(advance(null,s,["heap"])).services.length,7);
});

test("the real sampler records request groups and GC without recording private request data", async () => {
  const { spawnSync } = await import("node:child_process");
  const child = spawnSync(process.execPath, ["--import","tsx","--expose-gc","-e",`
    const { installProcessDiagnostics } = require("./lib/ops/process-diagnostics.ts");
    installProcessDiagnostics(50);
    installProcessDiagnostics(50);
    const channel = require("node:diagnostics_channel").channel("http.server.request.start");
    const response = new (require("node:events").EventEmitter)();
    channel.publish({request:{url:"/api/cron/private?token=redacted"}, response});
    response.emit("close");
    global.gc();
    setTimeout(()=>process.exit(0),200);
  `], { env: { NODE_ENV: "test", PATH: process.env.PATH, PROCESS_ROLE: "web" }, timeout:5000, encoding:"utf8" });
  assert.equal(child.status,0,child.stderr);
  assert.doesNotMatch(child.stdout,/private|token|redacted/);
  const observed = classify(child.stdout);
  assert(observed.heap !== null);
  assert.equal(observed.work?.[0].name,"cron");
  assert.equal(observed.work?.[0].started,1);
  assert.equal(observed.work?.[0].active,0);
  assert((observed.gcCount ?? 0)>0);
  assert((observed.limit ?? 0)>0);
});
