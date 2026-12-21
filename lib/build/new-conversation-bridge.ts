import "server-only";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Duplex } from "node:stream";
import { isDeepStrictEqual as same } from "node:util";
import { check, checkBlock, frames, readWindowMs, receipt } from "./local-briefing-channel";
import { verifyQuestionProof, type NewConversationVerifier } from "./new-conversation-briefing";
import { firstRequest, readyForQuestion, type FirstQuestionState } from "./new-conversation-hook";
import { readNewConversationBriefing } from "./subject-briefing";

// Synchronous, atomic and durable. The supervisor owns this capability.
// Enrollment must pin the originally provisioned generation independently.
export type FirstQuestionLedger = {
  claim(generation: string, keys: readonly string[]): boolean;
};

// Private supervisor observations. The opaque reservation must be stable.
// Abort on any change, including loss followed by reacquisition between checks.
export type FirstQuestionEnrollment = Pick<NewConversationVerifier, "intent" | "authority"> & {
  current(): (FirstQuestionState & { process: ChildProcess; reservation: object; enrollment: unknown }) | undefined;
  ledger: FirstQuestionLedger;
  revoked: AbortSignal;
};

// Spend the grant before waiting for input. A failed or uncertain attempt
// cannot reopen the pipe, even under a new supervisor process.
const processes = new WeakSet<ChildProcess>();
const reservations = new WeakSet<object>();
function consume(child: ChildProcess, reservation: object, ledger: FirstQuestionLedger,
  proof: ReturnType<typeof verifyQuestionProof>) {
  const { grantId, enrollment: run } = proof;
  const keys = ["grant:" + grantId, "enrollment:" + run.enrollmentId,
    "run:" + run.runId, "thread:" + run.threadId];
  check(!processes.has(child) && !reservations.has(reservation) && run.ledgerGeneration);
  processes.add(child);
  reservations.add(reservation);
  check(ledger.claim(run.ledgerGeneration, keys.map(key => receipt("dearbuild-first-v1/" + key))) === true);
}

/** Disconnected first-turn adapter. Owner review never runs on this channel. */
export async function serveFirstQuestion(child: ChildProcess, binding?: FirstQuestionEnrollment) {
  const pipe = child.stdio[3];
  if (!(pipe instanceof Duplex)) return "unsupported";
  const channel = frames(pipe, 128);
  let revoked: AbortSignal | undefined;
  let released = false;
  child.once("exit", channel.close);
  try {
    if (!binding?.current || !binding.intent || !binding.authority || !(binding.revoked instanceof AbortSignal))
      return "unsupported";
    revoked = binding.revoked;
    revoked.addEventListener("abort", channel.close, { once: true });
    const initial = binding.current();
    check(initial?.reservation && typeof initial.reservation === "object");
    const { reservation, question, librarySample, workReferences } = initial;
    const observe = (run: ReturnType<typeof binding.current>) => {
      check(run?.process === child && run.reservation === reservation && run.question === question &&
        run.librarySample === librarySample && run.workReferences === workReferences &&
        readyForQuestion(run) && child.pid && !child.killed &&
        child.exitCode === null && child.signalCode === null && child.stdio[3] === pipe &&
        !pipe.destroyed && binding.revoked === revoked && !binding.revoked.aborted);
      return run.enrollment;
    };
    const live: NewConversationVerifier = {
      enrollment: () => observe(binding.current()),
      intent: () => binding.intent(),
      authority: () => binding.authority(),
    };
    const original = structuredClone(observe(initial));
    const proof = verifyQuestionProof(live);
    check(same(original, proof.enrollment) && proof.operation === "read-guidance" &&
      proof.intent.query.selection && proof.intent.query.question === question);
    const extras = { sample: !!proof.intent.sample, work: !!proof.intent.work };
    check((librarySample === true) === extras.sample && (workReferences === true) === extras.work);
    consume(child, reservation, binding.ledger, proof);
    const source: NewConversationVerifier = {
      ...live,
      authority() {
        const grant = live.authority();
        check(same(grant, proof));
        return grant;
      },
    };

    const request = await channel.read();
    const nonce = /^first-question ([a-f0-9]{32}) [a-f0-9]{64}$/.exec(request)?.[1];
    check(nonce && request === firstRequest(nonce, question, extras));
    const deadline = Date.now() + readWindowMs;
    function recheck() {
      check(same(verifyQuestionProof(source), proof) && Date.now() < deadline &&
        Math.min(proof.expiresAtMs, proof.enrollment.expiresAtMs) > deadline);
    }
    recheck();
    const result = await readNewConversationBriefing(source);
    check("subject" in result && result.match === "explicit" && result.status === "found");
    const { promptBlock, ...data } = result;
    const { id, revision, app } = result.subject;
    check(same({ id, revision, app }, proof.intent.query.selection));
    checkBlock(promptBlock, extras);
    check(same(JSON.parse(promptBlock.split("\n").at(-2)!), data));
    // A fresh parent challenge prevents reuse of a receipt even if a child
    // repeats its request on another pipe with identical guidance.
    const frame = request + " " + randomBytes(16).toString("hex") + " " + Buffer.from(promptBlock).toString("base64");
    const digest = receipt(frame);
    recheck();
    channel.send(frame);
    check(await channel.read() === "ready " + digest);
    // The receipt can wait behind a change in database authority or memory.
    // Read again and release only the very same projection.
    recheck();
    check(same(await readNewConversationBriefing(source), result));
    recheck();
    channel.send("apply " + digest);
    released = true;
    check(await channel.read() === "installed " + digest);
    return "acknowledged";
  } catch {
    return released ? "uncertain" : "paused";
  } finally {
    child.off("exit", channel.close);
    revoked?.removeEventListener("abort", channel.close);
    channel.close();
  }
}
