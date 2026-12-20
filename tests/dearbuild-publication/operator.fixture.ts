import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createServer, get } from "node:http";
import type { TestContext } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { publication, type Publication } from "../../lib/build/release-publication";
import { webFixture } from "../../lib/build/serving-review-evidence.test.fixture";

type Slot = Publication["slot"];
const port = { blue: 3001, green: 3002 };
const binary = (slot: Slot) => Buffer.from("dummy web build " + slot);
const fingerprint = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const blue: Publication = { slot: "blue", revision: "a".repeat(40), buildId: "blue_1",
  at: "2026-12-20T13:00:00.123456+00:00", fingerprint: fingerprint(binary("blue")) };
export const green: Publication = { slot: "green", revision: "b".repeat(40), buildId: "green_2",
  at: "2026-12-20T14:00:00.123456+00:00", fingerprint: fingerprint(binary("green")) };

export const admissionGrants = `GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
  GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
  GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`;

// These responders have their own startup identity and bytes. Neither reads the
// manifest, the expected deployment, the gate, or a request-supplied identity.
async function listeners(t: TestContext, dir: string) {
  const socket = (slot: Slot) => dir + "/" + slot + ".sock";
  const faults = { replay: false, wrongTime: false, wrongDestination: false };
  for (const slot of ["blue", "green"] as const) {
    const file = dir + "/" + slot + ".bin";
    await writeFile(file, binary(slot));
    const startup = slot === "blue"
      ? { buildId: "blue_1", revision: "a".repeat(40), at: "2026-12-20T13:00:00.123456+00:00" }
      : { buildId: "green_2", revision: "b".repeat(40), at: "2026-12-20T14:00:00.123456+00:00" };
    let previous = "";
    const server = createServer(async (req, res) => {
      if (req.method !== "GET" || req.headers["cache-control"] !== "no-cache, no-store") {
        res.writeHead(400).end();
        return;
      }
      try {
        const response = JSON.stringify({ target: req.url, artifact: { ...startup, slot,
          at: faults.wrongTime ? startup.at.replace("123456", "123457") : startup.at,
          fingerprint: fingerprint(await readFile(file)) } });
        res.writeHead(200, { "Cache-Control": "no-store" }).end(faults.replay ? previous : response);
        previous = response;
      } catch { res.writeHead(503).end(); }
    });
    server.listen(socket(slot));
    await once(server, "listening");
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  }
  async function request(slot: Slot) {
    const path = "/probe/" + randomUUID();
    const response = await new Promise<string>((resolve, reject) => {
      const req = get({ socketPath: socket(slot), path, agent: false, headers: { "Cache-Control": "no-cache, no-store" } },
        res => {
          let body = "";
          res.setEncoding("utf8").on("data", chunk => { body += chunk; }).on("error", reject).on("end", () => {
            if (res.statusCode !== 200 || res.headers["cache-control"] !== "no-store") reject(new Error("Probe failed"));
            else resolve(body);
          });
        });
      req.on("error", reject).setTimeout(2000, () => req.destroy(new Error("Probe timeout")));
    });
    const data = JSON.parse(response);
    assert.equal(data.target, path, "Stale response");
    return publication.parse(data.artifact);
  }
  return { request, faults };
}

export async function rehearsal(t: TestContext, dir: string, operator: PrismaClient, app: PrismaClient,
  verifyRecovery?: () => Promise<void>) {
  assert.match(dir, /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/);
  const web = await webFixture(t);
  const { readLocalReleaseEvidence } = await import("../../lib/build/release-evidence");
  const { request, faults } = await listeners(t, dir);
  // Simulated loaded destination and configuration are separately faultable.
  const route = dir + "/route";
  let destination: Slot = "blue";
  function slotRoot() {
    const root = dirname(dirname(web.artifact("")));
    assert.match(root, /^\/tmp\/dearbuild-serving-[a-zA-Z0-9]+$/);
    return root;
  }
  const activePort = async () => Number(await readFile(route, "utf8"));
  async function local() {
    const evidence = await readLocalReleaseEvidence();
    return evidence.status === "local-match" ? publication.parse(evidence.current) : null;
  }
  async function observations(expected: Publication) {
    const published = await local();
    assert.ok(published, "Local identity unavailable");
    assert.deepEqual(published, expected);
    const marker = (await readFile(web.artifact("estio-published"), "utf8")).replace(/\n$/, "");
    const configured = await activePort();
    assert.equal(configured, port[expected.slot], "Route mismatch");
    const uncached = await request(faults.wrongDestination ? (destination === "green" ? "blue" : "green") : destination);
    assert.deepEqual(await local(), published);
    assert.equal(await activePort(), configured);
    return { published, marker, activePort: configured, uncached };
  }

  // Model only exclusive ownership, revocation and operation drain. The
  // production lease has no connection to the PostgreSQL challenge today.
  let owner: symbol | undefined, busy = false;
  const mutations: string[] = [];
  const sample = async () => (await app.$queryRaw<{ sample: { serving: Publication; generation: string } | null }[]>
    `SELECT review_admission.sample(false) AS sample`)[0].sample;
  function acquire() {
    assert.ok(!owner && !busy, "Lease unavailable");
    const id = owner = Symbol();
    let challenge: string | undefined;
    function check() { assert.ok(owner === id, "Lost lease"); }
    async function operation<T>(fn: () => Promise<T>) {
      check();
      assert.ok(!busy, "Operation pending");
      busy = true;
      try {
        const result = await fn();
        check();
        return result;
      } catch (error) {
        challenge = undefined;
        throw error;
      } finally { busy = false; }
    }
    const close = (discardReply = false) => operation(async () => {
      challenge = undefined;
      const [row] = await operator.$queryRaw<{ ticket: string }[]>`SELECT review_admission.close_gate()::text AS ticket`;
      if (discardReply) throw new Error("Closure reply lost");
      assert.equal(await sample(), null);
      check();
      challenge = row.ticket;
      return challenge;
    });
    async function closed() {
      assert.ok(challenge, "Close required");
      assert.equal(await sample(), null);
      check();
    }
    const change = (step: string, mutate: () => Promise<void>) => operation(async () => {
      await closed();
      mutations.push(step);
      await mutate();
    });
    // Interrupt after replacing the live link but before committing the new
    // manifest. The existing web fixture still observes the original process.
    const switchLink = (next: Publication) => change("link-" + next.slot, async () => {
      const root = slotRoot();
      const target = join(root, "estio-app-" + next.slot);
      const link = join(root, "candidate");
      await symlink(target, link);
      await rename(link, join(root, "estio-app"));
    });
    const stage = (next: Publication) => change("stage-" + next.slot, async () => {
      const root = slotRoot();
      const target = join(root, "estio-app-" + next.slot, ".next");
      await mkdir(target, { recursive: true });
      for (const marker of ["estio-published", "estio-draining"]) await rm(join(target, marker), { force: true });
      await writeFile(join(target, "BUILD_ID"), next.buildId);
      await writeFile(join(target, "estio-source.sha256"), next.fingerprint + "\n");
    });
    const routeTo = (slot: Slot) => change("route-" + slot, async () => {
      await writeFile(route, String(port[slot]));
      destination = slot;
    });
    const publish = (next: Publication) => change("files-" + next.slot, () =>
      web.publish(next, next.slot === "blue" ? green : blue));
    // A single simulated soak sample, with no delay. Never probe over HTTP
    // inside either PostgreSQL transition or the application transactions.
    async function switchTo(next: Publication) {
      const current = await operation(async () => {
        await closed();
        const active = await local();
        assert.ok(active && active.slot !== next.slot);
        return active;
      });
      await stage(next);
      await operation(async () => {
        await closed();
        assert.deepEqual(await request(next.slot), next);
        assert.deepEqual(await request(destination), current);
      });
      await switchLink(next);
      await routeTo(next.slot);
      await operation(async () => {
        await closed();
        assert.equal(await local(), null, "Old process must fail before publication");
        assert.deepEqual(await request(destination), next);
      });
      await publish(next);
      await change("drain-" + current.slot, () =>
        writeFile(join(slotRoot(), "estio-app-" + current.slot, ".next/estio-draining"), next.revision + "\n"));
    }
    const open = (expected: Publication, options: { beforeCommit?: () => void; discardReply?: boolean } = {}) =>
      operation(async () => {
        await closed();
        await verifyRecovery?.();
        const evidence = JSON.stringify(await observations(expected));
        const ticket = challenge;
        challenge = undefined;
        check();
        await operator.$transaction(async tx => {
          check();
          await tx.$executeRaw`SELECT review_admission.open_gate(${ticket}::uuid, ${evidence})`;
          options.beforeCommit?.();
          check();
        });
        if (options.discardReply) throw new Error("Opening reply lost");
        check();
        const admitted = await sample();
        assert.ok(admitted);
        assert.deepEqual(admitted.serving, expected);
        return admitted.generation;
      });
    return { close, change, stage, switchLink, routeTo, publish, switchTo, open, lose: () => { check(); owner = undefined; } };
  }
  return { acquire, local, sample, mutations, faults, request, web, observations };
}

export async function purgeEphemeral(db: PrismaClient) {
  await db.$transaction(async tx => {
    assert.ok((await tx.buildReviewLaunch.deleteMany()).count);
    assert.ok((await tx.buildReviewTicket.deleteMany()).count);
    assert.equal(await tx.buildReviewLaunch.count(), 0);
    assert.equal(await tx.buildReviewTicket.count(), 0);
  });
}
