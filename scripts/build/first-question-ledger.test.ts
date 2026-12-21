import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, linkSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { privateLedger } from "../../lib/build/first-question-ledger.test.fixture";
import { firstQuestionLedger, provisionFirstQuestionLedger } from "./first-question-ledger";

const keys = () => Array.from({ length: 4 }, () => createHash("sha256").update(randomUUID()).digest("hex"));

// Each contender starts without a shared module cache, connection or history.
async function compete(directory: string, generation: string, batch: string[], crash = false) {
  const script = `
    const { firstQuestionLedger } = require("./scripts/build/first-question-ledger.ts");
    const [, directory, generation, batch, crash] = process.argv;
    if (!firstQuestionLedger(directory).claim(generation, JSON.parse(batch))) process.exit(2);
    if (crash === "yes") process.kill(process.pid, "SIGKILL");
    process.exit(0);
  `;
  const child = spawn(process.execPath, ["--import", "tsx", "-e", script, directory, generation,
    JSON.stringify(batch), crash ? "yes" : "no"], { stdio: "ignore", env: { NODE_ENV: "test", TSX_DISABLE_CACHE: "1" } });
  const [code, signal] = await once(child, "close");
  return signal || code;
}

test("two supervisors issue one claim, including after an interrupted response", async t => {
  const { directory, generation, ledger } = privateLedger(t);
  const a = keys();
  assert.deepEqual((await Promise.all([compete(directory, generation, a), compete(directory, generation, a)])).sort(), [0, 2]);
  assert.equal(ledger.claim(generation, a), false);
  const b = keys();
  assert.equal(await compete(directory, generation, b, true), "SIGKILL");
  assert.equal(await compete(directory, generation, b), 2);
  for (let i = 0; i < 4; i++) {
    const next = keys();
    const duplicate = [...next];
    duplicate[i] = b[i];
    assert.equal(ledger.claim(generation, duplicate), false);
    assert.ok(ledger.claim(generation, next), "a collision must roll back every other key");
  }
  const db = new DatabaseSync(join(directory, "first-question.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) AS total FROM spent").get()?.total, 24);
    assert.ok(db.prepare("SELECT * FROM spent").all().every(row =>
      Object.keys(row).length === 1 && /^[a-f0-9]{64}$/.test(String(row.digest))));
  } finally { db.close(); }
});

test("unsafe paths, missing storage and a replacement ledger never revive the original enrollment", t => {
  const { directory, generation, ledger } = privateLedger(t);
  const path = join(directory, "first-question.sqlite");
  const extra = path + ".extra";
  const a = keys();
  assert.throws(() => provisionFirstQuestionLedger(directory));
  assert.equal(ledger.claim(randomUUID(), a), false);
  assert.equal(ledger.claim(generation, [...a, ...a]), false);
  chmodSync(path, 0o644);
  assert.equal(ledger.claim(generation, a), false);
  chmodSync(path, 0o600);
  linkSync(path, extra);
  assert.equal(ledger.claim(generation, a), false);
  unlinkSync(extra);
  assert.equal(ledger.claim(generation, a), true);
  renameSync(path, extra);
  assert.equal(ledger.claim(generation, keys()), false);
  assert.throws(() => firstQuestionLedger(directory));
  assert.equal(existsSync(path), false);
  symlinkSync(extra, path);
  assert.throws(() => firstQuestionLedger(directory));
  unlinkSync(path);
  const replacement = provisionFirstQuestionLedger(directory);
  assert.equal(ledger.claim(replacement, keys()), false);
  assert.equal(firstQuestionLedger(directory).claim(generation, a), false);
});
