import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readServingRelease } from "./serving-release";

test("the schedule only observes the published manifest for its serving build", async () => {
  const root = await mkdtemp(join(tmpdir(), "estio-serving-release-"));
  const slot = join(root, "estio-app-green");
  const live = join(root, "estio-app");
  const state = join(root, ".deploy-state");
  const revision = "a".repeat(40);
  try {
    await mkdir(slot);
    await mkdir(state);
    await symlink(slot, live);
    await writeFile(join(state, "current-release.json"), JSON.stringify({ revision, buildId: "active-build" }));
    assert.equal(await readServingRelease("active-build", slot), revision);
    assert.equal(await readServingRelease("active-build", live), revision);
    assert.equal(await readServingRelease("draining-build", slot), null);
    assert.equal(await readServingRelease("active-build", root), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
