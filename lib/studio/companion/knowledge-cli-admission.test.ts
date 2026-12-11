import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadKnowledgeCliAdmission } from "./knowledge-cli-admission";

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
