import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// A notice deferred by quiet hours is delivered only by the Studio schedules sweep. The guarded deploy must install that entry.
test("the deploy installs the Studio schedules entry that delivers deferred Knowledge notices", () => {
  const dir = mkdtempSync(join(tmpdir(), "estio-cron-test-"));
  try {
    const store = join(dir, "crontab.txt");
    writeFileSync(store, "0 * * * * /other/job.sh\n30 3 * * * /x/run-cron-endpoint.sh studio-bin-purge 280\n*/9 * * * * /old/run-cron-endpoint.sh studio-schedules 110\n");
    // A fake crontab reads (-l) and replaces (-) the file, like the real one: stdin is read completely before the replacement.
    writeFileSync(join(dir, "crontab"), `#!/bin/bash\nif [ "$1" = "-l" ]; then cat "${store}"; else data=$(cat); printf '%s\\n' "$data" > "${store}"; fi\n`);
    chmodSync(join(dir, "crontab"), 0o755);
    const run = () => execFileSync("bash", ["scripts/install-cron.sh", "--studio-schedules-only"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
    run();
    run();
    const lines = readFileSync(store, "utf8").trim().split("\n");
    const schedules = lines.filter(line => line.includes("run-cron-endpoint.sh studio-schedules"));
    assert.equal(schedules.length, 1, "one entry, replaced in place of the stale one");
    assert.match(schedules[0], /^\*\/5 \* \* \* \* \S+\/scripts\/run-cron-endpoint\.sh studio-schedules 110$/);
    assert.ok(lines.includes("0 * * * * /other/job.sh"), "other entries stay");
    assert.ok(lines.some(line => line.includes("studio-bin-purge")), "the bin purge entry stays");
    const deploy = readFileSync("deploy-local-build.sh", "utf8");
    assert.match(deploy, /install-cron\.sh" --studio-schedules-only/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
