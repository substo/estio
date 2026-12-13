import assert from "node:assert/strict";
import { link, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { StudioJob } from "../worker/queue";
import { createKnowledgeErasureCache } from "./knowledge-erasure-cache";

const marker = "synthetic-companion-erasure-marker-1732";
const origin = "https://studio-fixture.invalid";
const location = "fixture-location";
const context = { signal: new AbortController().signal, workerId: "fixture" };
const fixtureWork = () => ({ requestId: randomUUID(), recordId: randomUUID(), challenge: randomUUID(), store: "video_cache" as const });

test("device cache erasure scopes the marker, preserves shared paths, and repeats safely after reconnect", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-erasure-cache-"));
  try {
    const deviceId = randomUUID();
    const cache = createKnowledgeErasureCache(root, origin, deviceId);
    const work = fixtureWork();
    const directory = (await cache.directory(location))!;
    const local = join(directory, `${work.recordId}.json`);
    const media = join(directory, `${work.recordId}.ocr.mp4.studio-video-fix01.part`);
    const other = join((await cache.directory("other-location"))!, `${work.recordId}.json`);
    const old = join(root, "legacy.json");
    const shared = join(directory, `${work.recordId}.ocr.mkv`);
    const unknown = join(directory, `${work.recordId}.unknown`);
    const uncertain = join(directory, `${work.recordId}.ocr.webm`);
    await Promise.all([local, media, other, old, unknown].map(path => writeFile(path, marker)));
    await symlink(old, shared);
    await link(old, uncertain);
    await cache.reconcile({ locationId: location, deviceId: randomUUID(), work: [work] });
    assert.equal(await readFile(local, "utf8"), marker);
    await cache.reconcile({ locationId: location, deviceId, work: [work] });
    await assert.rejects(readFile(local), { code: "ENOENT" });
    await assert.rejects(readFile(media), { code: "ENOENT" });
    for (const path of [other, old, shared, unknown, uncertain]) assert.equal(await readFile(path, "utf8"), marker);
    assert.deepEqual(cache.acknowledgements(), []);
    await Promise.all([shared, unknown, uncertain].map(path => rm(path)));
    const restarted = createKnowledgeErasureCache(root, origin, deviceId);
    await restarted.reconcile({ locationId: location, deviceId, work: [work] });
    assert.deepEqual(restarted.acknowledgements(), [work]);
    await restarted.reconcile({ locationId: location, deviceId, work: [] }, [work]);
    assert.deepEqual(restarted.acknowledgements(), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("erasure aborts a running cache writer, waits for its exit and fences a stale claim", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-erasure-fence-"));
  try {
    const work = fixtureWork();
    const deviceId = randomUUID();
    const cache = createKnowledgeErasureCache(root, origin, deviceId);
    const dir = (await cache.directory(location))!;
    const path = join(dir, `${work.recordId}.json`);
    const batch = { locationId: location, deviceId, work: [work] };
    const job: StudioJob = { id: randomUUID(), kind: "studio.video_transcribe", location_id: location,
      payload: { recordId: work.recordId }, lease_token: randomUUID(), attempts: 1, max_attempts: 1 };
    let finish!: () => void;
    const stopped = new Promise<void>(resolve => { finish = resolve; });
    const handler = cache.wrap(async (_job, run) => {
      await stopped;
      assert(run.signal.aborted);
      await writeFile(path, marker);
      return {};
    });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const concurrent = cache.wrap(async (candidate, run) => {
      entered();
      await stopped;
      assert(run.signal.aborted);
      await writeFile(path, marker);
      return {};
    });
    const running = concurrent(job, context);
    await started;
    await cache.reconcile(batch);
    assert.deepEqual(cache.acknowledgements(), []);
    finish();
    await running;
    await cache.reconcile(batch);
    assert.deepEqual(cache.acknowledgements(), [work]);
    await assert.rejects(readFile(path), { code: "ENOENT" });
    await assert.rejects(handler(job, context), { code: "knowledge_erased" });
    const restarted = createKnowledgeErasureCache(root, origin, deviceId);
    await assert.rejects(restarted.wrap(async () => ({}))(job, context), { code: "knowledge_erased" });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a symlink in the owned cache directory cannot supply proof of absence", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-erasure-link-"));
  try {
    const work = fixtureWork();
    const deviceId = randomUUID();
    const cache = createKnowledgeErasureCache(root, origin, deviceId);
    const dir = (await cache.directory(location))!;
    await rm(dir, { recursive: true });
    await symlink(root, dir);
    const path = join(root, `${work.recordId}.json`);
    await writeFile(path, marker);
    await cache.reconcile({ locationId: location, deviceId, work: [work] });
    assert.deepEqual(cache.acknowledgements(), []);
    assert.equal(await readFile(path, "utf8"), marker);
  } finally { await rm(root, { recursive: true, force: true }); }
});
