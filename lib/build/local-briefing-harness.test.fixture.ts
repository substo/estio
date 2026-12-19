import { Socket } from "node:net";
import { createInterface } from "node:readline";
import { localBriefingHook, type BriefingRun } from "./local-briefing-channel";
import { ownerDelimiter, playbookText } from "./playbook";

// Synthetic harness. Descriptor 4 belongs only to the fixture. The real hook
// never returns a block to its caller, stdout, stderr or a file.
const pipe = new Socket({ fd: 3 });
const test = new Socket({ fd: 4 });
const question = "  Improve how we add videos.\r\nKeep my notes. 🎬  ";
let paused = false;
let input: string | null = null;
const run: BriefingRun = {
  acceptIfCurrent(phase, block) {
    if (paused || current !== run) return false;
    input = phase === "startup" ? playbookText(undefined, "task") + "\n\n" + block + ownerDelimiter + question : block;
    return true;
  },
  pause() { paused = true; input = null; },
};
let current = run;
const hook = localBriefingHook(pipe, () => current);
test.write(JSON.stringify({ environment: Object.keys(process.env), args: process.argv.slice(2) }) + "\n");
async function exercise() {
  for await (const command of createInterface({ input: test })) {
    if (command === "stop") break;
    if (command === "replace") current = { ...run };
    const status = await hook.readContext(command === "startup" ? "startup" : "before-edit");
    test.write(JSON.stringify({ status, input, paused }) + "\n");
    input = null;
  }
  hook.close();
  test.end();
}
void exercise();
