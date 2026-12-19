// Synthetic, constrained subprocess only. Never stress the application server.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { classify } from "./services";

const child = spawnSync(
  "/bin/bash",
  [
    "-c",
    'ulimit -c 0; exec "$1" --max-old-space-size=32 -e "$2"',
    "_",
    process.execPath,
    `
  const retain=[];
  for(let i=0;i<64;i++){
    retain.push(new Array(128*1024).fill(i));
    const {rss,heapUsed,heapTotal}=process.memoryUsage();
    console.log("[process] pid=1 uptimeS=1 rssMb="+(rss>>20)+" heapMb="+(heapUsed>>20)+"/"+(heapTotal>>20)+" loopLagP99Ms=0");
  }
`,
  ],
  { env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" }, timeout: 10000, encoding: "utf8", maxBuffer: 65536 },
);
const counts = classify(child.stdout + "\n" + child.stderr);
assert(child.status !== 0 && counts.exhausted === 1 && counts.peak && counts.peak >= 20);
console.log("Synthetic V8 exhaustion detected, peak sample MiB", counts.peak);
