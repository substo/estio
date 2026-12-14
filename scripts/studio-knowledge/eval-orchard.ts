import { readFileSync } from "node:fs";
import { orchardReplayInputs, scoreOrchardReplay } from "../../lib/studio/knowledge-eval/phase6-orchard";

const [mode, answers] = process.argv.slice(2);
if (mode === "inputs" && !answers) {
  console.log(JSON.stringify(orchardReplayInputs(), null, 2));
} else if (mode === "score" && answers) {
  console.log(JSON.stringify(scoreOrchardReplay(JSON.parse(readFileSync(answers, "utf8"))), null, 2));
} else {
  console.error("Usage: npx tsx scripts/studio-knowledge/eval-orchard.ts inputs | score <answers.json>");
  process.exitCode = 1;
}
