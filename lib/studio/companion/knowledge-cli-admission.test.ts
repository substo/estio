import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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
  const selectedModel = "synthetic-selected";
  const testedModels: string[] = [];
  const run: ProcessRunner = async request => {
    if (request.command === process.execPath) return runNativeProcess(request);
    const { args } = request;
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args[0] === "--version") return reply(status.codex.version);
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json");
    if (args[0] === "login") return reply("Logged in using ChatGPT");
    if (args[0] === "app-server") return reply(JSON.stringify({ id: 2, result: { data: [{ id: selectedModel }] } }));
    if (args.includes("--model")) testedModels.push(args[args.indexOf("--model") + 1]);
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
      probe: (provider, version, signal, _runner, model) => probeKnowledgeCli(provider, version, signal, run, model).catch(error => {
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
    completedTurn = false;
    assert.equal(await admission.admitModel("codex", status.codex.version, selectedModel, signal), false);
    assert.deepEqual(admission.report(status).find(row => "model" in row), {
      provider: "codex", version: status.codex.version, model: selectedModel, result: "failed", checkedAt: now,
    });
    now += 60 * 60_000;
    completedTurn = true;
    assert.equal(await admission.admitModel("codex", status.codex.version, selectedModel, signal), true);
    assert.deepEqual(admission.report(status).find(row => "model" in row), {
      provider: "codex", version: status.codex.version, model: selectedModel, result: "admitted", checkedAt: now,
    });
    assert.deepEqual(testedModels, [selectedModel, selectedModel]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("selected-model outcomes survive restart without granting admission or renewing their probe time", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cli-model-proof-"));
  const signal = new AbortController().signal;
  const ready = { ready: true, installed: true, authenticated: true, version: "2.999.9", models: [] };
  const status = { codex: ready, claude: ready };
  const calls: Array<[string, string | undefined]> = [];
  let now = 100;
  const deviceId = "da000000-0000-4000-8000-000000000001";
  const modelFile = join(dir, `knowledge-cli-model-outcomes-${deviceId}.json`);
  const selected = "synthetic-selected";
  let probePasses = false;
  let blockProbe: Promise<void> | undefined;
  let pulses = 0;
  try {
    const options = { file: join(dir, "cache"), deviceId, now: () => now, onModelResult: () => { pulses++; },
      probe: async (provider: "codex" | "claude", _version: string, _signal: AbortSignal, _runner?: ProcessRunner, model?: string) => {
        calls.push([provider, model]);
        if (model === selected) {
          await blockProbe;
          if (!probePasses) throw new Error("Fixture rejected the model");
        }
      } };
    let admission = await loadKnowledgeCliAdmission(options);
    await admission.check(status, () => true, signal, () => {});
    const reports = () => admission.report(status).filter(row => "model" in row);
    const expected = (result: string, checkedAt: number) => [{ provider: "codex", version: ready.version, model: selected, result, checkedAt }];
    assert.equal(await admission.admitModel("codex", ready.version, "synthetic-available", signal), true);
    assert.deepEqual(reports(), [{ provider: "codex", version: ready.version, model: "synthetic-available", result: "admitted", checkedAt: now }]);
    assert.equal(await admission.admitModel("codex", ready.version, selected, signal), false);
    assert.equal(await admission.admitModel("codex", ready.version, selected, signal), false);
    assert.ok(admission.admitted("claude", ready.version));
    assert.deepEqual(calls, [["codex", undefined], ["claude", undefined], ["codex", "synthetic-available"], ["codex", selected]]);
    assert.deepEqual(reports(), expected("failed", 100));
    assert.equal((await stat(modelFile)).mode & 0o777, 0o600);
    now += 8 * 60 * 60_000;
    admission = await loadKnowledgeCliAdmission(options);
    assert.deepEqual(reports(), expected("failed", 100), "quiet hours can outlast the one-hour retry cooldown");
    assert.equal(admission.report({ ...status, codex: { ...ready, version: "2.999.10" } }).some(row => "model" in row), false);
    assert.equal(admission.report({ ...status, codex: { ...ready, ready: false } }).some(row => "model" in row), false);
    probePasses = true;
    const pending = Promise.withResolvers<void>();
    blockProbe = pending.promise;
    const retry = admission.admitModel("codex", ready.version, selected, signal);
    const duplicate = admission.admitModel("codex", ready.version, selected, signal);
    assert.deepEqual(reports(), expected("checking", 100));
    pending.resolve();
    assert.deepEqual(await Promise.all([retry, duplicate]), [true, true]);
    const recoveredAt = now;
    assert.deepEqual(reports(), expected("admitted", recoveredAt));
    now++;
    assert.equal(await admission.admitModel("codex", ready.version, selected, signal), true);
    assert.deepEqual(reports(), expected("admitted", recoveredAt));
    assert.equal(pulses, 3);

    admission = await loadKnowledgeCliAdmission(options);
    assert.deepEqual(reports(), expected("admitted", recoveredAt));
    probePasses = false;
    assert.equal(await admission.admitModel("codex", ready.version, selected, signal), false);
    assert.deepEqual(reports(), expected("failed", now));
    assert.equal(calls.filter(([provider, model]) => provider === "codex" && model === selected).length, 3);
    await admission.admitModel("claude", ready.version, "synthetic-available", signal);
    assert.equal(admission.report(status).length, 4);
    assert.deepEqual(reports().filter(row => row.provider === "codex"), expected("failed", now));

    const otherDevice = await loadKnowledgeCliAdmission({ ...options, deviceId: "da000000-0000-4000-8000-000000000002" });
    assert.ok(otherDevice.report(status).every(row => !("model" in row)));
    await chmod(modelFile, 0o644);
    admission = await loadKnowledgeCliAdmission(options);
    assert.deepEqual(reports(), [], "an untrusted report cannot supply a model outcome");
    probePasses = true;
    now++;
    assert.equal(await admission.admitModel("codex", ready.version, selected, signal), true);
    assert.deepEqual(reports(), expected("admitted", now), "only a new probe supplies the outcome");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("parallel model probes keep bounded private outcomes and cancellation adds no terminal result", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cli-model-limit-"));
  const deviceId = "da000000-0000-4000-8000-000000000001";
  const modelFile = join(dir, `knowledge-cli-model-outcomes-${deviceId}.json`);
  const ready = { ready: true, installed: true, authenticated: true, version: "2.999.9", models: [] };
  const status = { codex: ready, claude: ready };
  const signal = new AbortController().signal;
  const cancelled = new AbortController();
  const stop = Promise.withResolvers<void>();
  const options = { file: join(dir, "cache"), deviceId,
    probe: async (_provider: string, _version: string, _signal: AbortSignal, _runner?: ProcessRunner, model?: string) => {
      if (model === "synthetic-cancelled") await stop.promise;
    } };
  try {
    const admission = await loadKnowledgeCliAdmission(options);
    await admission.check(status, () => true, signal, () => {});
    await Promise.all(Array.from({ length: 32 }, (_, i) =>
      admission.admitModel(i % 2 ? "codex" : "claude", ready.version, `synthetic-${i}`, signal)));
    assert.equal(admission.report(status).length, 4);
    const saved = await readFile(modelFile, "utf8");
    assert.equal(JSON.parse(saved).rows.length, 30);
    assert.deepEqual((await loadKnowledgeCliAdmission(options)).report(status), admission.report(status));
    const pending = admission.admitModel("codex", ready.version, "synthetic-cancelled", cancelled.signal);
    cancelled.abort();
    stop.resolve();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(await readFile(modelFile, "utf8"), saved);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
