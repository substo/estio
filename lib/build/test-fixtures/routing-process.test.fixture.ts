import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { lstatSync } from "node:fs";
import { associationUrl } from "../../auth/association-request";
import { isLibraryReviewEventId } from "../review-note";
import { fakeDestination } from "./routing-restart.test.fixture";

async function main() {
  const [dir, eventId, mode] = process.argv.slice(2);
  assert.ok(process.send && process.env.NODE_ENV === "test" && !globalThis.prisma && !process.env.DATABASE_URL);
  assert.match(dir, /^\/tmp\/dearbuild-test-[a-zA-Z0-9]{6}$/);
  assert.ok(isLibraryReviewEventId(eventId));
  for (const path of [dir, dir + "/" + eventId]) {
    const stat = lstatSync(path);
    assert.ok(stat.isDirectory() && stat.uid === process.getuid!() && !(stat.mode & 0o077));
  }
  assert.ok(lstatSync(dir + "/.s.PGSQL.55439").isSocket());
  process.env.DATABASE_URL = process.env.DIRECT_URL =
    "postgresql://fixture@127.0.0.1:55439/postgres?host=" + encodeURIComponent(dir);
  process.env.DEARBUILD_OWNER_MEMORY_ENABLED = "1";
  process.env.DEARBUILD_REVIEW_ENVIRONMENT = "production";
  globalThis.fetch = async () => assert.fail("Unexpected network access");

  // A new simulated session on every boot. No parent actor, session, environment
  // secrets, Prisma client or permission to resume a send crosses the boundary.
  const session = { isAuthenticated: true, sessionStatus: "active", tokenType: "session_token",
    userId: "clerk", sessionId: randomUUID(), actor: null };
  const headers = new Headers({ host: "estio.co", origin: "https://estio.co", "content-type": "application/json",
    "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" });
  const make = (body: object = {}, url = associationUrl) =>
    new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
  for (const [name, exports] of Object.entries({
    "server-only": {}, "next/headers": { headers: async () => headers, cookies: async () => ({ get: () => undefined }) },
    "@clerk/nextjs/server": { auth: async () => session },
  })) require.cache[require.resolve(name)] = { exports } as NodeModule;

  const { default: db } = await import("../../db");
  const { reconcileLibraryRouting } = await import("../routing-inbox");
  const remote = fakeDestination(dir + "/" + eventId);
  try {
    if (mode === "inspect") {
      let reads = 0;
      const result = await reconcileLibraryRouting(make(), eventId, async key => {
        reads++;
        assert.deepEqual(Object.keys(key).sort(), ["attemptId", "eventId", "projectId"]);
        assert.equal(key.eventId, eventId);
        assert.equal(key.projectId, "estio-pilot");
        const history = remote.history();
        if (history.dispatches.length) assert.equal(key.attemptId, history.dispatches[0].operation.attempt.attemptId);
        return history;
      });
      if (result === "held") assert.equal(reads, 1);
      return;
    }
    const { getAdminProject } = await import("../project-access");
    const { routingConsumer } = await import("./routing-consumer.test.fixture");
    const actor = await getAdminProject(make());
    assert.ok(actor);
    const grant = remote.read("grant");
    const { projectId, editionKey, recordedAt, subject } = grant.authority;
    const consumer = await routingConsumer(actor, session.sessionId, make, { projectId, editionKey, eventId, recordedAt },
      subject, {
        dispatch(binding, message) {
          remote.append("dispatch", { binding, message });
          if (mode === "dispatched") process.kill(process.pid, "SIGKILL");
        },
        accept(proof) {
          remote.append("accepted", proof);
          remote.append("receipt", { attemptId: proof.operation.attempt.attemptId,
            runId: proof.runId, receiptId: proof.receiptId });
          assert.equal(mode, "accepted");
          process.kill(process.pid, "SIGKILL");
        },
      });
    Object.assign(consumer.external, grant);
    async function barrier(stage: string) {
      const go = once(process, "message");
      process.send!(stage);
      assert.equal((await go)[0], "continue");
    }
    const reserve = await consumer.prepare(() => barrier("inspected"));
    assert.ok(reserve);
    await barrier("prepared");
    const send = await reserve();
    await barrier("reserved");
    if (!send) return;
    if (mode === "reserved") process.kill(process.pid, "SIGKILL");
    await send();
    assert.fail("Expected a hard stop");
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
