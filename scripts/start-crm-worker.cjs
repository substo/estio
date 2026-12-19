"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// The link moves before publication. This stops old claims during soak and makes
// rollback resume the old consumers without a second PM2 start.
function ownsQueues(root, build) {
  try {
    const state = path.join(root, "../.deploy-state");
    const release = JSON.parse(fs.readFileSync(path.join(state, "current-release.json"), "utf8"));
    return release.buildId === build && path.basename(root) === "estio-app-" + release.slot &&
      fs.realpathSync(path.join(root, "../estio-app")) === root &&
      !fs.statSync(path.join(state, "postgres-claims-held"), {throwIfNoEntry: false}) &&
      !fs.statSync(path.join(root, ".next/legacy-crm"), {throwIfNoEntry: false});
  } catch {
    return false;
  }
}

async function reconcile(workers, active) {
  if (!active) {
    // Local pause waits for in-flight work. Never globally pause a Redis queue.
    await Promise.all(workers.map(w => w.pause()));
    return "paused";
  }
  for (const worker of workers) {
    if (worker.isPaused()) worker.resume();
    if (!worker.isRunning()) throw Error("CRM consumer stopped");
  }
  return "active";
}

async function legacyIdle(workers) {
  // The old build cannot acknowledge a local pause. Check aggregate counts
  // only. Never read a job or pause a shared Redis queue during migration.
  const counts = await Promise.all(workers.map(async worker =>
    (await worker.client).llen(worker.keys.active)));
  return counts.every(count => count === 0);
}

async function main() {
  const root = fs.realpathSync(process.cwd());
  const build = fs.readFileSync(".next/BUILD_ID", "utf8").trim();
  process.env.PROCESS_ROLE = "crm-worker";
  process.env.NEXT_RUNTIME = "nodejs";
  const bundle = require(path.join(root, ".next/server/instrumentation.js"));
  await (bundle.register ?? bundle.default.register)();
  const workers = globalThis[Symbol.for("estio.crmWorkers")];
  if (workers?.length !== 5) throw Error("CRM bootstrap incomplete");
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await Promise.all(workers.map(w => w.close()));
      process.exit(0);
    } catch { process.exit(1); }
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  // Start paused even on a restart. Readiness is per PID, never a PM2 status alone.
  await reconcile(workers, false);
  while (!stopping) {
    const state = await reconcile(workers, ownsQueues(root, build));
    if (stopping) return;
    if (state === "paused" && fs.existsSync(".next/legacy-crm")) {
      if (await legacyIdle(workers)) fs.writeFileSync(".next/legacy-idle", String(process.pid), {mode:0o600});
      else fs.rmSync(".next/legacy-idle", {force:true});
    }
    fs.writeFileSync(".next/crm-state.tmp", process.pid + " " + state + "\n", {mode: 0o600});
    fs.renameSync(".next/crm-state.tmp", ".next/crm-state");
    await delay(1000);
  }
}

module.exports = { ownsQueues, reconcile, legacyIdle };
if (require.main === module) main().catch(() => {
  console.error("Error: CRM startup or queue readiness failed");
  process.exit(1);
});
