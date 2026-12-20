import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import type { TestContext } from "node:test";

export async function launch(t: TestContext, harness: "local-briefing" | "new-conversation" = "local-briefing") {
  const child = spawn(process.execPath, ["--disable-warning=DEP0205", "--import", "tsx", `lib/build/${harness}-harness.test.fixture.ts`], {
    env: { NODE_ENV: "test", TSX_DISABLE_CACHE: "1" }, stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  const exit = once(child, "close");
  const pipe = child.stdio[3], control = child.stdio[4];
  assert.ok(pipe instanceof Duplex && control instanceof Duplex);
  let logged = false;
  for (const stream of [child.stdout, child.stderr]) stream!.on("data", () => { logged = true; });
  const lines = createInterface({ input: control })[Symbol.asyncIterator]();
  const next = async () => {
    const line = await lines.next();
    assert.ok(!line.done);
    return JSON.parse(line.value);
  };
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await exit;
    assert.ok(pipe.destroyed && control.destroyed && !logged);
  });
  const { environment, args } = await next();
  assert.deepEqual(args, []);
  // macOS may add the Core Foundation encoding key at process startup.
  assert.deepEqual(environment.filter((key: string) => key !== "__CF_USER_TEXT_ENCODING").sort(),
    ["NODE_ENV", "TSX_DISABLE_CACHE"]);
  const command = (name: string) => { control.write(name + "\n"); return next(); };
  const stop = async () => {
    control.write("stop\n");
    assert.deepEqual(await exit, [0, null]);
  };
  return { child, pipe, command, stop };
}
