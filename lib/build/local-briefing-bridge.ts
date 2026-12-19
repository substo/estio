import "server-only";
import type { ChildProcess } from "node:child_process";
import { Duplex } from "node:stream";
import { isDeepStrictEqual as same } from "node:util";
import type { BriefingVerifier } from "./briefing-pull";
import { check, checkBlock, frames, readWindowMs, receipt, type Phase } from "./local-briefing-channel";
import { pullAgentBriefing } from "./subject-briefing";

// Private supervisor dependency. Observe the actual enrolled process and run,
// independently of the revocable assignment. Never construct from pipe data.
export type LocalEnrollment = {
  current(): { process: ChildProcess; caller: unknown } | undefined;
  assignment: BriefingVerifier["assignment"];
  revoked: AbortSignal;
};

/** Own one inherited duplex pipe for one process lifetime. No reconnect. */
export async function serveLocalBriefing(child: ChildProcess, enrollment?: LocalEnrollment) {
  const pipe = child.stdio[3];
  if (!(pipe instanceof Duplex)) return "unsupported";
  const channel = frames(pipe, 128);
  child.once("exit", channel.close);
  try {
    if (!enrollment?.current || !enrollment.assignment || !enrollment.revoked) return "unsupported";
    enrollment.revoked.addEventListener("abort", channel.close, { once: true });
    const initial = structuredClone(enrollment.assignment("startup"));
    check(initial && typeof initial === "object" && "caller" in initial && "phase" in initial &&
      initial.phase === "startup" && "expiresAtMs" in initial && typeof initial.expiresAtMs === "number");
    const expires = initial.expiresAtMs;
    const source: BriefingVerifier = {
      caller() {
        const observed = enrollment.current();
        check(observed?.process === child && same(observed.caller, initial.caller));
        check(child.pid && child.exitCode === null && child.signalCode === null && !child.killed &&
          !pipe.destroyed && child.stdio[3] === pipe && !enrollment.revoked.aborted);
        return observed.caller;
      },
      assignment(phase) {
        const proof = enrollment.assignment(phase);
        check(same(proof, { ...initial, phase }) && expires > Date.now());
        return proof;
      },
    };
    source.caller();
    for (let sequence = 1; ; sequence++) {
      const phase: Phase = sequence === 1 ? "startup" : "before-edit";
      const request = await channel.read(sequence > 1);
      const prefix = `read-context ${phase} ${sequence} `;
      check(request.startsWith(prefix) && /^[a-f0-9]{32}$/.test(request.slice(prefix.length)));
      const deadline = Date.now() + readWindowMs;
      const result = await pullAgentBriefing(phase, source);
      check("subject" in result && result.match === "explicit" && result.status === "found");
      const { promptBlock, ...data } = result;
      checkBlock(promptBlock);
      check(same(JSON.parse(promptBlock.split("\n").at(-2)!), data));
      const frame = request + " " + Buffer.from(promptBlock).toString("base64");
      function recheck() {
        source.assignment(phase);
        source.caller();
        check(Date.now() < deadline && expires > deadline);
      }
      recheck();
      channel.send(frame);
      const digest = receipt(frame);
      check(await channel.read() === "ready " + digest);
      recheck();
      channel.send("apply " + digest);
    }
  } catch {
    return "paused";
  } finally {
    child.off("exit", channel.close);
    enrollment?.revoked?.removeEventListener("abort", channel.close);
    channel.close();
  }
}
