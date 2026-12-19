import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Fake t3: start records argv/stdin; show replays a scripted sequence of states. No provider is called.
export async function fake(states: object[], receipt: object = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "t3-fake-"));
  await writeFile(path.join(dir, "states.json"), JSON.stringify(states));
  const script = path.join(dir, "t3");
  await writeFile(script, `#!/usr/bin/env node
const fs = require("fs"), d = ${JSON.stringify(dir)};
const a = process.argv.slice(2);
if (a[1] === "start" || a[1] === "send") { fs.writeFileSync(d + "/start.json", JSON.stringify({ a, stdin: fs.readFileSync(0, "utf8") })); console.log(JSON.stringify({ threadId: "mcp:t1", ...${JSON.stringify(receipt)} })); }
else { const s = JSON.parse(fs.readFileSync(d + "/states.json")); const n = Number(fs.existsSync(d + "/n") ? fs.readFileSync(d + "/n", "utf8") : 0);
  fs.writeFileSync(d + "/n", String(n + 1)); console.log(JSON.stringify(s[Math.min(n, s.length - 1)])); }
`);
  await chmod(script, 0o755);
  return { dir, script };
}
