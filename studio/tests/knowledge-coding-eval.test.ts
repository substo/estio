import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

test("agent evaluation sends no credentials to the launcher and still scores current and historical replays", () => {
  const directory = mkdtempSync(join(tmpdir(), "knowledge-eval-test-"));
  const file = (name: string) => join(directory, name);
  const grant = `estio_kr_${"d".repeat(64)}`;
  const dbUrl = "postgresql://fixture:isolated-sentinel@127.0.0.1:1/offline";
  const privateEnv = "synthetic-private-environment";
  const fixture = [{ q: "When does the gate open?", kind: "exact", expected: ["fake-id"] }];
  const output = (toolName: string) => [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "call", name: toolName }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "call",
      content: [{ text: JSON.stringify({ items: [{ id: "fake-id" }] }) }] }] } },
    { type: "synthetic-echo", values: [dbUrl, grant] },
  ].map(event => JSON.stringify(event)).join("\n");

  try {
    writeFileSync(file("fixture.json"), JSON.stringify(fixture));
    writeFileSync(file("grant"), grant, { mode: 0o600 });
    writeFileSync(file("claude"), `#!/usr/bin/env node
const fs = require("node:fs");
const assert = require("node:assert/strict");
const args = process.argv.slice(2);
const config = fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8");
const prompt = fs.readFileSync(0, "utf8");
const child = JSON.parse(config).mcpServers.knowledge;
assert.deepEqual(child.env, { KNOWLEDGE_READER_ORIGIN: "https://studio.fixture.invalid", KNOWLEDGE_READER_TOKEN_FILE: ${JSON.stringify(file("grant"))} });
assert.ok(args.includes("--tools") && args[args.indexOf("--tools") + 1] === "");
assert.match(prompt, /When does the gate open/);
for (const value of [...args, ...Object.values(process.env), config, prompt]) {
  for (const sentinel of ${JSON.stringify([grant, dbUrl, privateEnv])}) assert.ok(!value.includes(sentinel));
}
assert.ok(!("DIRECT_URL" in process.env) && !("DATABASE_URL" in process.env) && !("PGPASSWORD" in process.env));
process.stdout.write(${JSON.stringify(output("mcp__knowledge__search_decisions"))});
process.stderr.write(${JSON.stringify(grant)});
`, { mode: 0o700 });
    const run = (env: NodeJS.ProcessEnv) => execFileSync(resolve("node_modules/.bin/tsx"), ["scripts/knowledge-search-quality.ts", "agent"], {
      encoding: "utf8", env: { PATH: `${directory}:${process.env.PATH}`, FIXTURE: file("fixture.json"), ...env },
    });
    const measured = run({ NODE_ENV: "test", DIRECT_URL: dbUrl, DATABASE_URL: dbUrl, PGPASSWORD: privateEnv,
      UNRELATED_KEY: privateEnv, KNOWLEDGE_READER_TOKEN: grant, KNOWLEDGE_READER_ORIGIN: "https://studio.fixture.invalid",
      KNOWLEDGE_READER_TOKEN_FILE: file("grant"), AGENT_DUMP: file("capture") });
    assert.equal(JSON.parse(measured).recallAt5, 1);
    const capture = readFileSync(file("capture"), "utf8");
    for (const sentinel of [grant, dbUrl, privateEnv]) {
      assert.ok(!capture.includes(sentinel) && !measured.includes(sentinel));
    }
    writeFileSync(file("legacy-replay"), output("mcp__knowledge__search_knowledge"));
    const replay = run({ NODE_ENV: "test", AGENT_REPLAY: file("legacy-replay") });
    assert.deepEqual(JSON.parse(replay), JSON.parse(measured));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
