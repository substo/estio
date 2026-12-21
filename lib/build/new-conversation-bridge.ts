import "server-only";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Duplex } from "node:stream";
import { isDeepStrictEqual as same } from "node:util";
import { check, checkBlock, frames, readWindowMs, receipt } from "./local-briefing-channel";
import { verifyQuestionProof, type NewConversationVerifier } from "./new-conversation-briefing";
import { firstRequest, readyForQuestion, type FirstQuestionState } from "./new-conversation-hook";
import { readNewConversationBriefing } from "./subject-briefing";

// Private supervisor observations. The opaque reservation must be stable.
// Abort on any change, including loss followed by reacquisition between checks.
export type FirstQuestionEnrollment = Pick<NewConversationVerifier, "intent" | "authority"> & {
  current(): (FirstQuestionState & { process: ChildProcess; reservation: object; enrollment: unknown }) | undefined;
  revoked: AbortSignal;
};

// Local, single-parent lifetime only. Burn an attempt synchronously before
// waiting for input. A failed or uncertain attempt cannot reopen the pipe.
const spent = new Set<string>();
const processes = new WeakSet<ChildProcess>();
const reservations = new WeakSet<object>();
function consume(child: ChildProcess, reservation: object, proof: ReturnType<typeof verifyQuestionProof>) {
  const { grantId, enrollment: run } = proof;
  const keys = ["grant:" + grantId, "enrollment:" + run.enrollmentId,
    "run:" + run.runId, "thread:" + run.threadId];
  check(!processes.has(child) && !reservations.has(reservation) && keys.every(key => !spent.has(key)));
  processes.add(child);
  reservations.add(reservation);
  for (const key of keys) spent.add(key);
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
    const { reservation, question, librarySample } = initial;
    const observe = (run: ReturnType<typeof binding.current>) => {
      check(run?.process === child && run.reservation === reservation && run.question === question &&
        run.librarySample === librarySample && readyForQuestion(run) && child.pid && !child.killed &&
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
    const sample = !!proof.intent.sample;
    check((librarySample === true) === sample);
    consume(child, reservation, proof);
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
    check(nonce && request === firstRequest(nonce, question, sample));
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
    checkBlock(promptBlock, sample);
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
