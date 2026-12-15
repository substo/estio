import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { knowledgeAgentToolsFor } from "../knowledge-agent/tools";
import { loadKnowledgeCliAdmission, probeKnowledgeCli } from "./knowledge-cli-admission";
import { runNativeProcess, type ProcessRunner } from "./process";

test("new CLI versions require their own passing probe and failed versions back off across restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cli-admission-test-"));
  try {
    let now = 100;
    const calls: string[] = [];
    const file = join(dir, "cache.json");
    const options = { file, now: () => now, probe: async (_provider: string, version: string) => {
      calls.push(version);
      if (version === "0.999.1") throw new Error("failed");
    } };
    const installed = { ready: true, installed: true, authenticated: true, models: [] };
    const status = { codex: { ...installed, version: "0.999.1" }, claude: { ...installed, version: "2.999.2" } };
    let admission = await loadKnowledgeCliAdmission(options);
    const check = () => admission.check(status, () => true, new AbortController().signal, () => {});
    assert.equal(admission.admitted("codex", status.codex.version), false);
    await check();
    assert.deepEqual(calls, ["0.999.1", "2.999.2"]);
    assert.equal(admission.admitted("codex", status.codex.version), false);
    assert.equal(admission.admitted("claude", status.claude.version), true);
    admission = await loadKnowledgeCliAdmission(options);
    await check();
    assert.equal(calls.length, 2);
    assert.equal(admission.admitted("claude", "2.999.3"), false);
    now += 60 * 60_000;
    await check();
    assert.deepEqual(calls, ["0.999.1", "2.999.2", "0.999.1"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("admission exercises the restricted launch, paste broker and job parser before writing proof", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cli-contract-test-"));
  const file = join(dir, "cache.json");
  const ready = { ready: true, installed: true, authenticated: true, models: [] };
  const status = { codex: { ...ready, version: "0.177.3" }, claude: { ...ready, version: "2.1.346" } };
  const signal = new AbortController().signal;
  const results: string[] = [];
  let now = 100;
  let completedTurn = false;
  const run: ProcessRunner = async request => {
    if (request.command === process.execPath) return runNativeProcess(request);
    const { args } = request;
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args[0] === "--version") return reply(status.codex.version);
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json");
    if (args[0] === "login") return reply("Logged in using ChatGPT");
    assert.ok(args.includes("read-only"));
    assert.ok(args.includes("suppress_unstable_features_warning=true"));
    const setting = (key: string) => JSON.parse(args.find(arg => arg.startsWith(key + "="))!.slice(key.length + 1));
    const tools = knowledgeAgentToolsFor(false, false, false, true);
    assert.deepEqual(setting("mcp_servers.knowledge.enabled_tools"), tools);
    const skill = setting("developer_instructions") as string;
    const sourceRevisionId = skill.match(/sourceRevisionId "([^"]+)"/)![1];
    const targetTopicId = skill.match(/targetTopicId "([^"]+)"/)![1];
    const socket = createConnection(setting("mcp_servers.knowledge.args").at(-1));
    try {
      const rpc = async (method: string, params = {}) => {
        // A reply is one line; a large tool list can arrive in several chunks.
        const line = new Promise<string>((resolve, reject) => {
          let buffer = "";
          const onData = (bytes: Buffer) => {
            buffer += String(bytes);
            if (!buffer.endsWith("\n")) return;
            socket.off("data", onData);
            resolve(buffer);
          };
          socket.on("data", onData);
          socket.once("error", reject);
        });
        socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
        return JSON.parse(await line).result;
      };
      const inventory = await rpc("tools/list");
      assert.deepEqual(inventory.tools.map((tool: { name: string }) => tool.name), tools);
      const call = async (name: string, args: object) =>
        JSON.parse((await rpc("tools/call", { name, arguments: args })).content[0].text);
      const { partId, text } = await call("read_source_chunk", { sourceRevisionId });
      const { proposalId } = await call("propose_paste_change", {
        requestKey: "cli-test", operation: "add", targetTopicId, baseVersions: {}, text, independentClaims: [text], reason: "Synthetic check",
        evidenceRefs: [{ chunkId: partId, quote: text }],
        levels: {
          headline: "Orchard measurements",
          bullets: ["**Orchard journal:** The orchard journal records measurements.", "**Soil measurements:** The journal records soil measurements.",
            "**CSV export:** The journal exports measurements as CSV."].map(text => ({ text, citations: [0] })),
          sentenceSpans: [{ start: 0, end: text.length, citations: [0] }],
        },
      });
      assert.deepEqual(await call("complete_intake", { processedPartIds: [partId], proposalIds: [proposalId] }), { completionPending: true });
      const events = [
        { type: "item.completed", item: { type: "error", message: "Synthetic configuration warning" } },
        { type: "turn.started" },
        ...["read_source_chunk", "propose_paste_change", "complete_intake"].map(tool =>
          ({ type: "item.completed", item: { type: "mcp_tool_call", server: "knowledge", tool, status: "completed" } })),
        { type: "item.completed", item: { type: "agent_message", text: JSON.stringify({ status: "section_ready" }) } },
        ...(completedTurn ? [{ type: "turn.completed", usage: { input_tokens: 300, cached_input_tokens: 0, output_tokens: 7 } }] : []),
      ];
      return reply(events.map(event => JSON.stringify(event)).join("\n"));
    } finally { socket.destroy(); }
  };
  try {
    await writeFile(file, JSON.stringify({ contract: 1, codex: { version: status.codex.version, result: "admitted", retryAt: 0 } }), { mode: 0o600 });
    const errors: unknown[] = [];
    const admission = await loadKnowledgeCliAdmission({ file, now: () => now,
      probe: (provider, version, signal) => probeKnowledgeCli(provider, version, signal, run).catch(error => {
        errors.push(error);
        throw error;
      }) });
    assert.equal(admission.admitted("codex", status.codex.version), false);
    assert.equal(admission.admitted("codex", "0.175.0"), false);
    const check = () => admission.check(status, provider => provider === "codex", signal, (_p, _v, result) => results.push(result));
    await check();
    assert.deepEqual(results, ["failed"]);
    assert.equal((errors[0] as { reason?: unknown })?.reason, "missing_completion");
    assert.equal(admission.admitted("codex", status.codex.version), false);
    completedTurn = true;
    now += 60 * 60_000;
    await check();
    assert.deepEqual(results, ["failed", "admitted"]);
    assert.equal((await loadKnowledgeCliAdmission({ file })).admitted("codex", status.codex.version), true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a failed selected-model check affects only that model and reports it for recovery", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cli-model-proof-"));
  const signal = new AbortController().signal;
  const ready = { ready: true, installed: true, authenticated: true, version: "2.999.9", models: [] };
  const status = { codex: ready, claude: ready };
  const calls: Array<[string, string | undefined]> = [];
  let now = 100;
  let modelRecovered = false;
  try {
    const admission = await loadKnowledgeCliAdmission({ file: join(dir, "cache"), now: () => now, probe: async (provider, _version, _signal, _runner, model) => {
      calls.push([provider, model]);
      if (model === "synthetic-unavailable" && !modelRecovered) throw new Error("Fixture rejected the model");
    } });
    await admission.check(status, () => true, signal, () => {});
    assert.equal(await admission.admitModel("codex", ready.version, "synthetic-unavailable", signal), false);
    assert.equal(await admission.admitModel("codex", ready.version, "synthetic-unavailable", signal), false);
    assert.equal(await admission.admitModel("codex", ready.version, "synthetic-available", signal), true);
    assert.ok(admission.admitted("claude", ready.version));
    assert.deepEqual(calls, [["codex", undefined], ["claude", undefined], ["codex", "synthetic-unavailable"], ["codex", "synthetic-available"]]);
    const reportsFailure = (current = status) => admission.report(current)
      .some(row => "model" in row && row.model === "synthetic-unavailable" && row.result === "failed");
    assert.ok(reportsFailure());
    now += 8 * 60 * 60_000;
    assert.ok(reportsFailure(), "quiet hours can outlast the one-hour retry cooldown");
    assert.equal(reportsFailure({ ...status, codex: { ...ready, version: "2.999.10" } }), false);
    assert.equal(reportsFailure({ ...status, codex: { ...ready, ready: false } }), false);
    modelRecovered = true;
    assert.equal(await admission.admitModel("codex", ready.version, "synthetic-unavailable", signal), true);
    assert.deepEqual(calls.at(-1), ["codex", "synthetic-unavailable"]);
    // The current heartbeat protocol drops the failure and only reports version admission.
    assert.deepEqual(admission.report(status).filter(row => row.provider === "codex"), [
      { provider: "codex", version: ready.version, result: "admitted" },
    ]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
