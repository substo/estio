import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ConversationTurn } from "../knowledge-conversations-policy";
import type { StudioJob } from "../worker/queue";
import { createConversationRecovery } from "./knowledge-conversation-recovery";

test("scheduled conversation recovery halves whole units and stops an unchanged indivisible failure", async t => {
  const directory = await mkdtemp(join(tmpdir(), "conversation-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const deviceId = randomUUID();
  const watchId = randomUUID();
  const recovery = () => createConversationRecovery(directory, deviceId);
  const collection = (payload = {}): StudioJob => ({
    id: randomUUID(), kind: "studio.knowledge_repository", location_id: "fixture",
    attempts: 1, max_attempts: 1, lease_token: randomUUID(), payload: { watchId, ...payload },
  });
  const turn: ConversationTurn = {
    agent: "codex", conversation: "a".repeat(32), role: "user", timestamp: "2026-12-15T00:00:00.000Z",
    text: "Check the green gauge after the spring service.",
  };
  const batch = (turns: ConversationTurn[], through = 20) => ({
    turns, positions: { [turn.conversation]: through }, more: true, redactions: 0,
  });
  const failed = async (job: StudioJob) => recovery().reduce({
    ...job, kind: "studio.knowledge_agent", id: randomUUID(), payload: { watchId, collectionId: job.id },
  });

  const wide = collection();
  await (await recovery().collection(wide))!.record(batch([turn]), 8);
  await failed(wide);
  const four = collection();
  const narrowed = (await recovery().collection(four))!;
  assert.equal(narrowed.limit, 4);
  await narrowed.record(batch([turn]), 4);
  await failed(wide);
  assert.equal((await recovery().collection(collection()))!.limit, 4, "A stale comparison cannot replace a newer collection");

  const advanced = collection({ positions: batch([turn]).positions });
  assert.equal((await recovery().collection(advanced))!.limit, 8, "Only the saved cursor can widen the next batch");

  const one = collection();
  const recordName = createHash("sha256").update(JSON.stringify([deviceId, one.location_id, watchId])).digest("hex") + ".json";
  const stopped = createHash("sha256").update(JSON.stringify([turn])).digest("hex");
  await writeFile(join(directory, recordName), JSON.stringify({ limit: 1, stopped, stoppedStrategy: 4 }), { mode: 0o600 });
  assert.equal((await recovery().collection(one))!.limit, 1, "A new strategy preserves the old recovery limit");
  await (await recovery().collection(one))!.record(batch([turn]), 1);
  await failed(one);
  const unchanged = (await recovery().collection(collection()))!;
  assert.equal(unchanged.limit, 1);
  await assert.rejects(() => unchanged.record(batch([turn]), 1), { code: "knowledge_context_limit" });

  await writeFile(join(directory, recordName), JSON.stringify({ limit: 1, stopped, stoppedStrategy: 6 }), { mode: 0o600 });
  const newer = (await recovery().collection(collection()))!;
  await assert.rejects(() => newer.record(batch([turn]), 1), { code: "knowledge_context_limit" });

  const changed = collection();
  await (await recovery().collection(changed))!.record(batch([{ ...turn, text: "The approved gauge changed." }]), 1);
  assert.equal(await recovery().collection(collection({ quickTest: true })), undefined);
  assert.equal(await recovery().collection(collection({ conversationLearning: { kind: "thread" } })), undefined);
  const caughtUp = (await recovery().collection(collection()))!;
  await caughtUp.record(batch([]), 0);
  assert.equal((await recovery().collection(collection()))!.limit, undefined);
});
