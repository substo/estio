import { randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import { briefingQuery } from "./briefing-query";
import { type BriefingExtras, check, decodeBlock, frames, readWindowMs, receipt } from "./local-briefing-channel";

// The question already belongs to this reserved input. Bind the challenge to
// its exact text without sending the question or an identity over the pipe.
export function firstRequest(nonce: string, question: string, extras: BriefingExtras = {}) {
  const challenge = [nonce, question];
  if (extras.sample) challenge.push("library-sample-v1");
  if (extras.work) challenge.push("work-references-v1");
  return `first-question ${nonce} ${receipt(JSON.stringify(challenge))}`;
}

export type FirstQuestionState = {
  readonly question: string;
  readonly librarySample?: true;
  readonly workReferences?: true;
  readonly reserved: boolean;
  readonly empty: boolean;
  readonly idle: boolean;
  readonly waitingForInput: boolean;
  readonly pendingRequestCount: number;
};

export function readyForQuestion(state: FirstQuestionState) {
  return state.reserved === true && state.empty === true && state.idle === true &&
    state.waitingForInput === false && state.pendingRequestCount === 0;
}

export type FirstQuestionRun = FirstQuestionState & {
  // Atomically compare the reservation, empty thread and original question,
  // then install the block before that question in the same run only.
  acceptIfCurrent(question: string, block: string): boolean;
  pause(): void;
};

/** One inherited pipe, one attempt. No selection, query or phase argument. */
export async function receiveFirstQuestion(pipe: Duplex, current: () => FirstQuestionRun | undefined) {
  const channel = frames(pipe, 11_100);
  let run: FirstQuestionRun | undefined;
  try {
    run = current();
    check(run);
    const extras = { sample: run.librarySample === true, work: run.workReferences === true };
    const question = briefingQuery.shape.question.parse(run.question);
    const deadline = Date.now() + readWindowMs;
    function recheck() {
      check(run && current() === run && readyForQuestion(run) &&
        (run.librarySample === true) === extras.sample && (run.workReferences === true) === extras.work &&
        run.question === question && !pipe.destroyed && Date.now() < deadline);
    }
    recheck();
    const request = firstRequest(randomBytes(16).toString("hex"), question, extras);
    channel.send(request);
    const frame = await channel.read();
    const challenge = frame.split(" ")[3];
    check(/^[a-f0-9]{32}$/.test(challenge));
    const block = decodeBlock(request + " " + challenge, frame, extras);
    const digest = receipt(frame);
    recheck();
    channel.send("ready " + digest);
    check(await channel.read() === "apply " + digest);
    recheck();
    check(run.acceptIfCurrent(question, block) === true);
    channel.send("installed " + digest);
    return "installed" as const;
  } catch {
    try { run?.pause(); } catch { /* Never relay private errors. */ }
    return "paused" as const;
  } finally {
    channel.close();
  }
}
