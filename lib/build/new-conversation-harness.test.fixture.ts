import { Socket } from "node:net";
import { createInterface } from "node:readline";
import { receiveFirstQuestion, type FirstQuestionRun } from "./new-conversation-hook";
import { ownerDelimiter, talkPrompt } from "./playbook";

// Only this simulation has a control and capture pipe. The first question
// belongs to the synthetic run before the private exchange starts.
const pipe = new Socket({ fd: 3 });
const test = new Socket({ fd: 4 });
const original = "  Improve how we add videos.\r\n🎬  ";
let input: string | null = null;
let paused = false;
let question = original;
let empty = true;
let reserved = true;
let waiting = false;
let refuse = false;
let work: true | undefined;
let sample: true | undefined;
const run: FirstQuestionRun = {
  get workReferences() { return work; },
  get librarySample() { return sample; },
  idle: true, pendingRequestCount: 0,
  get waitingForInput() { return waiting; },
  get question() { return question; },
  get empty() { return empty; },
  get reserved() { return reserved; },
  acceptIfCurrent(expected, block) {
    if (paused || waiting || refuse || current !== run || !empty || !reserved || question !== expected) return false;
    input = talkPrompt(undefined) + "\n\n" + block + ownerDelimiter + question;
    empty = false;
    return true;
  },
  pause() { paused = true; input = null; },
};
let current = run;
const received: string[] = [];
pipe.on("data", chunk => received.push(chunk.toString()));
test.write(JSON.stringify({ environment: Object.keys(process.env), args: process.argv.slice(2) }) + "\n");
async function exercise() {
  for await (const command of createInterface({ input: test })) {
    if (command === "stop") break;
    if (command === "sample" || command === "both") sample = true;
    if (command === "work" || command === "both") work = true;
    if (command === "trim") question = question.trim();
    if (command === "lf") question = question.replace("\r\n", "\n");
    if (command === "occupied") empty = false;
    // Lose the reservation after the parent releases the staged block.
    pipe.on("data", chunk => {
      if (!chunk.toString().startsWith("apply ")) return;
      if (command === "replace") current = { ...run };
      if (command === "change") question += " ";
      if (command === "lose") reserved = false;
      if (command === "race") empty = false;
      if (command === "wait") waiting = true;
      if (command === "refuse") refuse = true;
    });
    const status = await receiveFirstQuestion(pipe, () => current);
    test.write(JSON.stringify({ status, input, paused, wire: received.join("") }) + "\n");
  }
  pipe.destroy();
  test.end();
}
void exercise();
