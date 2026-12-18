import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { uploadBackup } from "./backup-r2.mjs";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "estio-offsite-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function sourceArchive(root) {
  const source = join(root, "unified");
  mkdirSync(source, { mode: 0o700 });
  const files = {
    "database.dump": "private unified dump fixture",
    "database.toc": "private TOC fixture",
    "service-functions.tsv": "studio.fixture(integer)\n",
    "erasure-watermark.json": '{"inactive":true}\n',
  };
  for (const [file, contents] of Object.entries(files)) writeFileSync(join(source, file), contents);
  const manifest = Object.keys(files)
    .filter((name) => name !== "service-functions.tsv")
    .map((name) => `${sha256(files[name])}  ${name}\n`).join("");
  writeFileSync(join(source, "SHA256SUMS"), manifest);
  return { source, manifest };
}

const archiveScript = resolve(import.meta.dirname, "backup-archive.sh");
const runArchive = (source, staging, recipient) =>
  spawnSync("bash", [archiveScript, source, staging, recipient], { encoding: "utf8" });

test("age archive contains the restore files and a complete manifest", (t) => {
  const root = fixture(t);
  const { source, manifest } = sourceArchive(root);
  const staging = join(root, "stage");
  const restored = join(root, "restored");
  mkdirSync(staging);
  mkdirSync(restored);
  const identity = join(root, "identity");
  const recipient = join(root, "recipient");
  execFileSync("age-keygen", ["-o", identity], { stdio: "pipe" });
  writeFileSync(recipient, execFileSync("age-keygen", ["-y", identity]));
  writeFileSync(join(source, "unrelated-private-file"), "must stay local");

  const result = runArchive(source, staging, recipient);
  assert.equal(result.status, 0, result.stderr);
  const ciphertext = join(staging, "backup.tar.age");
  const tar = execFileSync("age", ["-d", "-i", identity, ciphertext]);
  execFileSync("tar", ["-xf", "-", "-C", restored], { input: tar });
  assert.equal(existsSync(join(restored, "unrelated-private-file")), false);
  assert.match(readFileSync(join(restored, "SHA256SUMS"), "utf8"), /  service-functions\.tsv\n/);
  execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: restored });
  assert.equal(readFileSync(join(source, "SHA256SUMS"), "utf8"), manifest);
});

test("rejects incomplete or unsafe manifest and invalid source files before encryption", (t) => {
  const root = fixture(t);
  const { source, manifest } = sourceArchive(root);
  const staging = join(root, "stage");
  const recipient = join(root, "unused");
  mkdirSync(staging);
  const manifestFile = join(source, "SHA256SUMS");
  for (const invalid of [
    manifest.replace("database.dump", "../database.dump"),
    manifest.split("\n").slice(1).join("\n"),
    manifest + manifest,
    manifest.replace(/[0-9a-f]{64}/, "0".repeat(64)),
  ]) {
    writeFileSync(manifestFile, invalid);
    assert.equal(runArchive(source, staging, recipient).status, 1);
    assert.equal(existsSync(join(staging, "backup.tar.age")), false);
  }
  writeFileSync(manifestFile, manifest);
  rmSync(join(source, "service-functions.tsv"));
  symlinkSync(join(source, "database.dump"), join(source, "service-functions.tsv"));
  assert.match(runArchive(source, staging, recipient).stderr, /unsafe archive member/);
});

function uploadFixture(t, send) {
  const file = join(fixture(t), "backup.tar.age");
  const ciphertext = Buffer.from("encrypted fixture");
  writeFileSync(file, ciphertext);
  const logs = [];
  return {
    ciphertext,
    logs,
    run: () => uploadBackup({
      client: { send }, bucket: "private-backups", file, kind: "manual",
      wait: async () => {}, log: (message) => logs.push(message),
    }),
  };
}

test("retries a lost PUT response with the same create-only key and verifies with GET", async (t) => {
  const keys = [];
  let uploaded;
  let gets = 0;
  const { ciphertext, logs, run } = uploadFixture(t, async (command) => {
    keys.push(command.input.Key);
    if (command instanceof PutObjectCommand) {
      assert.equal(command.input.IfNoneMatch, "*");
      assert.equal(command.input.Bucket, "private-backups");
      assert.equal(command.input.ACL, undefined);
      if (uploaded) throw { $metadata: { httpStatusCode: 412 } };
      const chunks = [];
      for await (const chunk of command.input.Body) chunks.push(chunk);
      uploaded = Buffer.concat(chunks);
      throw new Error("reply lost");
    }
    assert.ok(command instanceof GetObjectCommand);
    if (++gets === 1) throw { $metadata: { httpStatusCode: 503 } };
    return { Body: Readable.from([uploaded]) };
  });
  const receipt = await run();
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys).size, 1);
  assert.match(receipt.key, /^postgres-backups\/estio\/manual\/\d{4}-\d{2}-\d{2}\/.+\.tar\.age$/);
  assert.equal(receipt.sha256, sha256(ciphertext));
  assert.equal(receipt.bytes, ciphertext.length);
  assert.match(logs.join("\n"), /R2 GET verification attempt 1\/3 failed \(HTTP 503\)/);
});

test("fails on changed ciphertext and bounds transient upload retries", async (t) => {
  let gets = 0;
  const changed = uploadFixture(t, async (command) => {
    if (command instanceof PutObjectCommand) return {};
    gets++;
    return { Body: Readable.from([Buffer.from("incorrect fixture")]) };
  });
  await assert.rejects(changed.run(), /R2 GET verification failed/);
  assert.equal(gets, 1);
  assert.match(changed.logs.join("\n"), /ciphertext integrity mismatch/);

  let puts = 0;
  const unavailable = uploadFixture(t, async (command) => {
    assert.ok(command instanceof PutObjectCommand);
    puts++;
    throw new Error("private diagnostic");
  });
  await assert.rejects(unavailable.run(), /R2 PUT failed/);
  assert.equal(puts, 3);
  assert.doesNotMatch(unavailable.logs.join("\n"), /private diagnostic/);
});
