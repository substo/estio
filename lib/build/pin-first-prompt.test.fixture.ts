import { privateLedger } from "./first-question-ledger.test.fixture";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Duplex } from "node:stream";
import { text } from "node:stream/consumers";
import type { TestContext } from "node:test";
import type { BriefingSearchQuery } from "./briefing-search";
import { profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import { receipt } from "./local-briefing-channel";
import type { NewConversationVerifier } from "./new-conversation-briefing";
import { firstRequest } from "./new-conversation-hook";
import { ownerDelimiter, talkPrompt } from "./playbook";
import type { TalkSubject } from "./talk-subject";

const profile = profileSpec.parse({
  id: "private-profile", enabled: true, model: "fake", provider: "fake", account: "default",
  billing: "subscription", options: {}, quotaBucket: "fixture", quality: 3, taskTypes: ["review"],
  tools: ["git-read"], dataScope: "estio-repository", concurrency: 1, maxAttempts: 1, fallbacks: [],
});
export const pinPolicy = {
  profiles: [profile], worker: { catalog: [{ provider: "fake", model: "fake", name: "Synthetic" }] },
};

async function exchange(t: TestContext, proof: NewConversationVerifier & Pick<ReturnType<typeof privateLedger>, 'ledger'>, question: string, expectedBlock?: string) {
  const { serveFirstQuestion } = await import("./new-conversation-bridge");
  const child = spawn(process.execPath, ["--disable-warning=DEP0205", "--import", "tsx",
    "lib/build/pin-first-prompt-harness.test.fixture.ts"], {
    env: { NODE_ENV: "test", TSX_DISABLE_CACHE: "1" }, stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  const exit = once(child, "close");
  const revoke = new AbortController();
  t.after(async () => {
    revoke.abort();
    if (child.exitCode === null && !child.signalCode) child.kill();
    await exit;
  });
  const pipe = child.stdio[3], capture = child.stdio[4];
  assert.ok(pipe instanceof Duplex && capture instanceof Duplex);
  const sent: Buffer[] = [];
  pipe.on("data", chunk => sent.push(chunk));
  const run = { process: child, reservation: {}, reserved: true, empty: true, idle: true,
    waitingForInput: false, pendingRequestCount: 0, enrollment: proof.enrollment(), question };
  const [status, report, out, err, closed] = await Promise.all([
    serveFirstQuestion(child, { ...proof, current: () => run, revoked: revoke.signal }),
    text(capture), text(child.stdout!), text(child.stderr!), exit,
  ]);
  assert.deepEqual(closed, [0, null]);
  assert.ok(!out && !err && pipe.destroyed && capture.destroyed);
  const received = JSON.parse(report);
  if (!expectedBlock) {
    assert.equal(status, "paused");
    assert.deepEqual(received, { status: "paused", paused: true, input: null, wire: "" });
    return;
  }
  assert.equal(status, "acknowledged");
  const transcript = Buffer.concat(sent).toString();
  const nonce = transcript.split(" ")[1], challenge = received.wire.split(" ")[3];
  assert.match(nonce, /^[a-f0-9]{32}$/);
  assert.match(challenge, /^[a-f0-9]{32}$/);
  const request = firstRequest(nonce, question);
  const frame = request + " " + challenge + " " + Buffer.from(expectedBlock).toString("base64");
  const digest = receipt(frame);
  assert.equal(transcript, request + "\nready " + digest + "\ninstalled " + digest + "\n");
  assert.deepEqual(received, { status: "installed", paused: false, wire: frame + "\napply " + digest + "\n",
    input: talkPrompt(undefined) + "\n\n" + expectedBlock + ownerDelimiter + question });
}

type Owner = { internalUserId: string; clerkUserId: string; projectId: string };
export async function pinFirstPrompt(t: TestContext, owner: Owner, base: string, policyRevision: number,
  question: string, selection: TalkSubject) {
  const { readNewConversationBriefing: read } = await import("./subject-briefing");
  const { generation, ledger } = privateLedger(t);
  const questionId = randomUUID();
  function reserve() {
    return { ledgerGeneration: generation, enrollmentId: randomUUID(), harnessId: "private-harness", environmentId: "private-env",
      harnessProjectId: "private-project", threadId: randomUUID(), runId: randomUUID(), profile,
      projectId: owner.projectId, repositoryId: inventoryRepository.id, repository: inventoryRepository.identity,
      base, expiresAtMs: Date.now() + 120_000 };
  }
  function issue(enrollment: ReturnType<typeof reserve>, query: BriefingSearchQuery,
    operation: "review-selection" | "read-guidance", revision = policyRevision) {
    const intent = { ...owner, questionId, query };
    const grant = structuredClone({ grantId: randomUUID(), operation, enrollment, intent,
      policyRevision: revision, expiresAtMs: Date.now() + 60_000 });
    return { ledger, enrollment: () => enrollment, intent: () => intent, authority: () => grant };
  }

  const search = { app: "estio", question } as const;
  const review = issue(reserve(), search, "review-selection");
  assert.deepEqual(await read(review), { status: "review", reason: "confirm-selection", selection });
  await exchange(t, review, question);

  // The chosen revision came from the owner's alias selection, never the pointer.
  const selected = { ...search, selection };
  const stale = issue(reserve(), selected, "read-guidance", policyRevision + 1);
  assert.deepEqual(await read(stale), { status: "denied" });
  await exchange(t, stale, question);
  const other = issue(reserve(), { app: "substo", question, selection: { ...selection, app: "substo" } }, "read-guidance");
  const missing = await read(other);
  assert.ok("subject" in missing);
  assert.equal(missing.status, "unknown");
  assert.deepEqual(missing.scopes, [{ app: "substo", accepted: [], omitted: 0 }, { app: "both", accepted: [], omitted: 0 }]);
  await exchange(t, other, question);

  const destination = reserve();
  const pending = issue(destination, search, "review-selection");
  assert.deepEqual(await read(pending), { status: "review", reason: "confirm-selection", selection });
  const permitted = issue(destination, selected, "read-guidance");
  assert.notEqual(permitted.authority().grantId, pending.authority().grantId);
  assert.deepEqual(await read({ ...permitted, authority: pending.authority }), { status: "denied" });
  const answer = await read(permitted);
  assert.ok("subject" in answer);
  assert.equal(answer.status, "found");
  await exchange(t, permitted, question, answer.promptBlock);
  await exchange(t, permitted, question); // Spent reservation and grant.
  return answer;
}
