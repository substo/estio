import assert from "node:assert/strict";
import { Socket } from "node:net";
import { question } from "../../app/(main)/dearbuild/owner-lookup-journey.test.fixture";
import { readyForQuestion, receiveFirstQuestion, type FirstQuestionRun } from "./new-conversation-hook";
import { ownerDelimiter, talkPrompt } from "./playbook";

// The synthetic run already has the owner's question. No grant, database or
// selection enters this process. Descriptor 4 reports only to the test.
assert.deepEqual(process.argv.slice(2), []);
assert.deepEqual(Object.keys(process.env).filter(key => key !== "__CF_USER_TEXT_ENCODING").sort(),
  ["NODE_ENV", "TSX_DISABLE_CACHE"]);
const pipe = new Socket({ fd: 3 });
const capture = new Socket({ fd: 4 });
const wire: Buffer[] = [];
pipe.on("data", chunk => { assert.ok(Buffer.isBuffer(chunk)); wire.push(chunk); });
let input: string | null = null;
let paused = false;
const run: FirstQuestionRun = {
  question, reserved: true, idle: true, waitingForInput: false, pendingRequestCount: 0,
  get empty() { return input === null; },
  acceptIfCurrent(expected, block) {
    if (paused || !readyForQuestion(run) || run.question !== expected) return false;
    input = talkPrompt(undefined) + "\n\n" + block + ownerDelimiter + run.question;
    return true;
  },
  pause() { paused = true; input = null; },
};

async function captureFirstInput() {
  const status = await receiveFirstQuestion(pipe, () => run);
  capture.end(JSON.stringify({ status, paused, input, wire: Buffer.concat(wire).toString() }));
}
void captureFirstInput();
