import assert from "node:assert/strict";
import { checkClosedWeb, checkServingWeb } from "../../scripts/build/review-check";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { rmSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { setup } from "./database.fixture";
import { startNext, publishedAt, type Slot } from "./runtime.fixture";

export async function startReported(t: TestContext, runtime: Awaited<ReturnType<typeof setup>>, port: Slot) {
  const { fixture, url, ready } = runtime;
  const random = () => randomBytes(32).toString("hex");
  const { publication, ticket, open, close } = await runtime.prepare(port);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  fixture.write("studio.json", ready);
  const startup = join(fixture.cwd, "startup.json");
  rmSync(startup, { force: true });
  await startNext(
    t,
    fixture,
    port,
    {
      ...fixture.env,
      DATABASE_URL: url,
      DIRECT_URL: url,
      PROCESS_ROLE: "web",
      REVIEW_FIXTURE: "reserved",
      ESTIO_WEB_REVISION: process.env.REVIEW_TREE,
      PORT: String(port),
      REVIEW_AT: publishedAt,
      STUDIO_MERGE_STATE_FILE: join(fixture.cwd, "studio.json"),
      DEARBUILD_REVIEW_ENABLED: "1",
      DEARBUILD_REVIEW_ENVIRONMENT: "production",
      DEARBUILD_REPORTED_SELECTION_ENABLED: "1",
      DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
      ...((port === 3002 || process.env.REVIEW_BROWSER_SIGNED === "1") && {
        DEARBUILD_OWNER_LOOKUP_ONLY: "1",
        DEARBUILD_OWNER_REPORTED_ENABLED: "1",
        ...runtime.guidance?.env,
        DEARBUILD_OWNER_HISTORY_ENABLED: "1",
      }),
      DEARBUILD_REVIEW_DB_PASSWORD: random(),
      DEARBUILD_REPORTED_LAUNCH_KEY: random(),
      ...(process.env.REVIEW_BROWSER_SIGNED === "1" && {
        DEARBUILD_OWNER_CHAT_ENABLED: "1",
        DEARBUILD_CHAT_TASKS_ENABLED: "1",
        DEARBUILD_CHAT_MODELS: "gpt-6.2-sol",
        DEARBUILD_CHAT_RELAY_SECRET: random(),
      }),
    },
    process.env.REVIEW_BROWSER_SIGNED === "1" ? "default" : "127.0.0.1",
  );
  for (let attempts = 0; attempts < 100 && !existsSync(startup); attempts++) await wait(50);
  if (process.env.REVIEW_BROWSER_SIGNED === "1") {
    // Observe the running process using only the signed nonce. The operator
    // must not open even a disposable gate based on startup.json alone.
    const {at,buildId,fingerprint,revision,slot} = publication;
    const frame = JSON.stringify({at,buildId,fingerprint,revision,slot}) + "\n";
    assert.equal(await checkClosedWeb(frame, port, privateKey), true);
  }
  const generation = await open(ticket);
  return { publication, generation, privateKey, close };
}

// Exercise the owner deployment before authorizing a browser or loading a launch key.
export async function verifyClosedOnly(t: TestContext, runtime: Awaited<ReturnType<typeof setup>>) {
  const { fixture, url, ready } = runtime;
  const port = 3001;
  const { publication, ticket, open, close } = await runtime.prepare(port);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const { at, buildId, fingerprint, revision, slot } = publication;
  const routed = { at, buildId, fingerprint, revision, slot };
  const frame = JSON.stringify(routed) + "\n";
  fixture.write("studio.json", ready);
  await startNext(t, fixture, port, {
    ...fixture.env, DATABASE_URL: url, DIRECT_URL: url, PROCESS_ROLE: "web",
    REVIEW_FIXTURE: "reserved", ESTIO_WEB_REVISION: revision, REVIEW_AT: publishedAt,
    STUDIO_MERGE_STATE_FILE: join(fixture.cwd, "studio.json"),
    DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_REVIEW_CHECK_ONLY: "1",
    DEARBUILD_REVIEW_ENVIRONMENT: "production", DEARBUILD_REPORTED_SELECTION_ENABLED: "1",
    DEARBUILD_REVIEW_DB_PASSWORD: randomBytes(32).toString("hex"),
    DEARBUILD_REVIEW_INGRESS_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
  }, "default");
  assert.equal(await checkClosedWeb(frame, port, privateKey), true);
  assert.equal(await checkClosedWeb(frame, port, generateKeyPairSync("ed25519").privateKey), false);
  const generation = await open(ticket);
  try {
    assert.equal(await checkClosedWeb(frame, port, privateKey), false);
    assert.equal(await checkServingWeb(JSON.stringify({ generation, routed }) + "\n", port, privateKey), false);
  } finally {
    await close();
  }
  assert.equal(await checkClosedWeb(frame, port, privateKey), true);
}
