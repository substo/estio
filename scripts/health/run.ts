import { execFileSync } from "node:child_process";
import { collect } from "./collector";
import { inventory } from "./media";

async function run() {
  let verified = false;
  try {
    execFileSync(process.execPath, ["scripts/postgres/connection.cjs"], { stdio: "ignore", timeout: 3000 });
    verified = true;
  } catch {
    /* Continue collecting host and outage evidence. */
  }
  if (process.argv[2] === "media") {
    if (!verified) throw Error();
    await inventory();
  } else await collect(verified);
}
run().catch(() => {
  console.error("System health check failed");
  process.exitCode = 1;
});
