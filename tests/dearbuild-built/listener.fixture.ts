import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import type { TestContext } from "node:test";

export function requireBuildArchive() {
  assert.match(process.cwd(), /^\/private\/tmp\/dearbuild-build\.[a-zA-Z0-9_]{8}\/src$/);
  for (const file of [".env",".env.local",".env.production",".env.production.local"]) {
    assert.equal(existsSync(file), false);
  }
  assert.ok(existsSync(".next/BUILD_ID"));
}

// Only the disposable PostgreSQL fixture can supply this socket. The Next
// listener never receives the test runner's environment or owner identity.
export async function builtListener(t:TestContext, url:string, secret:string, astraInput=false) {
  requireBuildArchive();
  assert.match(url, /^postgresql:\/\/fixture@127\.0\.0\.1:55439\/postgres\?host=%2Ftmp%2Fdearbuild-test-[a-zA-Z0-9]{6}$/);
  const child = spawn(process.execPath, ["--require","./tests/dearbuild-built/loopback.cjs","node_modules/next/dist/bin/next","start"], {
    stdio: ["ignore","pipe","pipe"],
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      NODE_ENV:"production", NEXT_TELEMETRY_DISABLED:"1", PROCESS_ROLE:"web", PORT:"0",
      DATABASE_URL:url, DIRECT_URL:url, REDIS_URL:"redis://127.0.0.1:1",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:"pk_test_" + Buffer.from("clerk.dearbuild.invalid$").toString("base64"),
      CLERK_SECRET_KEY:"sk_test_synthetic_no_access",
      DEARBUILD_OWNER_LOOKUP_ONLY:"1", DEARBUILD_OWNER_CHAT_ENABLED:"1", DEARBUILD_CHAT_TASKS_ENABLED:"1",
      DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED:"1",
      DEARBUILD_OWNER_PILOT_SETUP_ENABLED:"1", DEARBUILD_OWNER_PRODUCT_RULES_ENABLED:"1",
      DEARBUILD_CHAT_MODELS:"gpt-6.2-sol", DEARBUILD_CHAT_TASK_MODELS:"gpt-6.2-sol,gpt-6.3-astra",
      ...(astraInput ? {DEARBUILD_CHAT_ASTRA_INPUT:"1"} : {}),
      DEARBUILD_CHAT_RELAY_SECRET:secret,
    }
  });
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 7000);
    try { await exit; } finally { clearTimeout(force); }
  });
  child.stderr.resume();
  const port = await new Promise<number>((resolve,reject) => {
    let output = "";
    const deadline = setTimeout(() => reject(Error("Next did not start")), 30000);
    child.stdout.on("data", data => {
      output = (output + String(data)).slice(-4096);
      const match = output.match(/Fixture listener (\d+)/);
      if (match && output.includes("Ready in")) {
        clearTimeout(deadline);
        resolve(Number(match[1]));
      }
    });
    child.once("error", reject);
    child.once("exit", () => { clearTimeout(deadline); reject(Error("Next exited before readiness")); });
  });
  assert.ok(port > 0);
  // A fixed socket and an explicit Host exercise middleware without public DNS.
  function visit(path:string, host:string, body?:object, extra:Record<string,string> = {}) {
    return new Promise<{status:number; data:string; cache:string|undefined}>((resolve,reject) => {
      const req = request({hostname:"127.0.0.1", port, path, method:body ? "POST":"GET",
        headers:{host,"x-forwarded-host":host,"x-forwarded-proto":"https","x-forwarded-port":"443",
          ...(body ? {"content-type":"application/json"}:{accept:"text/html"}), ...extra},
        signal:AbortSignal.timeout(15000),agent:false}, res => {
        let data = "";
        res.on("data", chunk => data += chunk);
        res.on("error",reject);
        res.on("end", () => {
          if (res.headers["x-estio-review-ready"] !== undefined)
            return reject(Error("Unexpected private Review receipt through the public route"));
          resolve({status:res.statusCode!,data,cache:res.headers["cache-control"]});
        });
      });
      req.on("error",reject);
      req.end(body ? JSON.stringify(body):undefined);
    });
  }

  return visit;
}
