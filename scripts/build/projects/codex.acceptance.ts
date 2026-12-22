// Explicit, offline macOS acceptance. No user profile, provider turn or live project.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import test from "node:test";
import { z } from "zod";
import { administer } from "./connector";
import { independentDatabase } from "./isolated.test.fixture";
import { listenProjects } from "./listener";
import { previewProject, registerProject } from "./onboard";

test("an isolated Codex app server reads the current project rule and loses access on revocation", async t => {
  const bin = process.env.DEARBUILD_TEST_PG_BIN, cli = process.env.DEARBUILD_TEST_CODEX_BIN;
  assert.ok(bin && cli && cli.startsWith("/") && process.platform === "darwin" && process.env.NODE_ENV === "test");
  const { db, device: connector, dir, sql } = await independentDatabase(t, bin);
  const root = realpathSync(dir);
  const home = root + "/home", repo = root + "/repo", keys = root + "/device", socket = root + "/connector.sock";
  for (const path of [home, repo, keys]) mkdirSync(path, { mode: 0o700 });
  const listener = await listenProjects(connector, socket);
  t.after(() => listener.close());
  const env = { NODE_ENV: "test" as const, HOME: home, CODEX_HOME: home, PATH: "/usr/bin:/bin", TMPDIR: home };
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, {
    cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const repository = "github.com/example/independent";
  git("init");
  git("remote", "add", "origin", "https://" + repository + ".git");
  git("-c", "user.name=fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "example");
  const revision = git("rev-parse", "HEAD");
  const brief = { name: "Independent", audience: "Editors", outcome: "Keep one import", success: "One source" };
  sql("-c", "INSERT INTO build_directory.account(id,label) VALUES ('alice','Alice')");
  const project = await registerProject(db, "alice", repo, previewProject(repo, { repository, revision, brief }));
  const feature = (await administer(db, project, "alice", { action: "feature", name: "Import",
    purpose: "Save a source", route: null, previous: null })).featureId!;
  const decision = { rule: "Reuse the source", reason: "Keep notes", source: "Owner interview" };
  await administer(db, project, "alice", { action: "decision", feature, version: 1, previous: 0, ...decision });
  const entry = ["--import", "tsx", "scripts/build/projects/device.ts"];
  const variables = { DEARBUILD_DEVICE_DIR: keys, DEARBUILD_DEVICE_SOCKET: socket,
    DEARBUILD_CONNECTOR_UID: String(process.getuid!()) };
  const publicKey = execFileSync(process.execPath, [...entry, "init"], {
    encoding: "utf8", env: { ...env, ...variables }, timeout: 5000,
  }).trim();
  const pair = { harness: "external" as const, publicKey, capabilities: ["read-context", "read-guidance"] as ("read-context" | "read-guidance")[] };
  const device = (await administer(db, project, "alice", { action: "pair", device: pair })).device!;
  const { generation } = await administer(db, project, "alice", { action: "policy", paused: false, dailyLimit: 15, retentionDays: 3 });
  writeFileSync(keys + "/profile.json", JSON.stringify({ ...pair, version: 1, device, generation, project, repository }), { mode: 0o600 });

  // Codex communicates with the device over stdio. Its only permitted network
  // destination is this test's connector socket, including in child processes.
  writeFileSync(home + "/config.toml", [
    "[analytics]", "enabled = false", "[mcp_servers.dearbuild]",
    "command = " + JSON.stringify(process.execPath), "args = " + JSON.stringify([...entry, "mcp"]),
    "cwd = " + JSON.stringify(process.cwd()), "[mcp_servers.dearbuild.env]",
    ...Object.entries(variables).map(([key, value]) => key + " = " + JSON.stringify(value)),
  ].join("\n"), { mode: 0o600 });
  const policy = '(version 1)(allow default)(deny network*)(allow network-outbound (remote unix-socket (path "' + socket + '")))';
  const child = spawn("/usr/bin/sandbox-exec", ["-p", policy, realpathSync(cli), "app-server"], {
    env, cwd: repo, stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method: string, params: object) {
    const expected = ++id;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: expected, method, params }) + "\n");
    for (;;) {
      const row = await lines.next();
      if (row.done) throw Error("No response for " + method);
      const message = JSON.parse(row.value);
      if (message.id === undefined) continue;
      assert.equal(message.id, expected);
      assert.ok(!message.error, method + " failed " + message.error?.code);
      return message.result as unknown;
    }
  }
  const timer = setTimeout(() => child.kill(), 30000);
  try {
    await rpc("initialize", { clientInfo: { name: "dearbuild_offline", version: "1" }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"jsonrpc":"2.0","method":"initialized"}\n');
    async function openThread() {
      const start = await rpc("thread/start", { cwd: repo, ephemeral: true, sandbox: "read-only" });
      return z.object({ thread: z.object({ id: z.string() }) }).parse(start).thread.id;
    }
    const threadId = await openThread();
    const listed = await rpc("mcpServerStatus/list", { threadId, serverName: "dearbuild" });
    const catalog = z.object({ data: z.array(z.object({ tools: z.record(z.unknown()) })).length(1) }).parse(listed);
    assert.deepEqual(Object.keys(catalog.data[0].tools).sort(), ["dearbuild_read_context", "dearbuild_read_guidance"]);
    const call = (tool: string, args: object, id = threadId) =>
      rpc("mcpServer/tool/call", { server: "dearbuild", threadId: id, tool, arguments: args });
    const read = z.object({ structuredContent: z.record(z.unknown()) });
    const context = read.parse(await call("dearbuild_read_context", { event: randomUUID() })).structuredContent;
    assert.deepEqual(context.brief, brief);
    assert.equal(context.revision, revision);
    const selected = z.array(z.object({ id: z.string(), version: z.number() })).length(1).parse(context.features)[0];
    assert.equal(selected.id, feature);
    const args = { event: randomUUID(), feature: selected.id, version: selected.version };
    const first = await call("dearbuild_read_guidance", args);
    assert.deepEqual(read.parse(first).structuredContent.guidance, { feature, version: 1, number: 1, status: "current", decision });
    assert.deepEqual(await call("dearbuild_read_guidance", args), first);
    const corrected = { ...decision, rule: "Reuse the source and preserve all human notes", source: "Owner correction" };
    await administer(db, project, "alice", { action: "decision", feature, version: 1, previous: 1, ...corrected });
    const refused = z.object({ isError: z.literal(true) });
    refused.parse(await call("dearbuild_read_guidance", args));
    const second = await openThread();
    assert.notEqual(second, threadId);
    const fresh = read.parse(await call("dearbuild_read_context", { event: randomUUID() }, second)).structuredContent;
    assert.deepEqual(fresh.features, context.features);
    const refreshed = { ...args, event: randomUUID() };
    const next = await call("dearbuild_read_guidance", refreshed, second);
    assert.deepEqual(read.parse(next).structuredContent.guidance, { feature, version: 1, number: 2, status: "current", decision: corrected });
    await administer(db, project, "alice", { action: "revoke", id: device });
    for (const [id, event] of [[second, refreshed.event], [threadId, randomUUID()]]) {
      const denied = await call("dearbuild_read_guidance", { ...args, event }, id);
      refused.parse(denied);
      assert.ok(!JSON.stringify(denied).includes(decision.rule));
    }
    const count = (where: string) => sql("-Atc", "SELECT count(*) FROM build_connection.entry WHERE " + where).toString().trim();
    assert.equal(count("operation='read-guidance'"), "2");
    assert.equal(count("operation NOT IN ('negotiate','read-context','read-guidance')"), "0");
  } finally {
    child.stdin.end();
    child.kill();
    await closed;
    clearTimeout(timer);
  }
});
