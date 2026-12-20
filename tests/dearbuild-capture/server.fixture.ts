import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { reviewInput } from "../../lib/auth/dearbuild-review-http";
import type { Publication } from "../../lib/build/release-publication";
import { endpoint, locationId, member, origin, reviewFixture } from "../../lib/build/review-authority.test.fixture";
import { reviewNoteDetail } from "../../lib/build/review-history-api";
import type { ReadLaunchAdmission, ReportedNoteEvidence } from "../../lib/build/review-launch-evidence";
import { webFixture } from "../../lib/build/serving-review-evidence.test.fixture";
import { loopback } from "../dearbuild-ingress/delivery/loopback.fixture";
import { bundleFiles, pageStyles } from "../dearbuild-picker/review-page-bundle";
import { originalFields } from "./report.fixture";

export const blue: Publication = { slot: "blue", revision: "a".repeat(40), buildId: "blue_1",
  fingerprint: "b".repeat(64), at: "2026-12-20T13:00:00.123456+00:00" };
export const green: Publication = { ...blue, slot: "green", buildId: "green_2", fingerprint: "c".repeat(64),
  at: "2026-12-20T14:00:00+00:00" };
const page = { path: "/studio/library", searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const scope = Object.freeze({ projectId: "estio-pilot", reviewerId: "private-admin", locationId, origin,
  environment: "production", edition: "estio", routeTemplate: page.path } as const);
export const reportHeader = "x-dearbuild-review-report";
export type Wire = { headers: Record<string, string>; bytes: Buffer };
type Hook = () => Promise<void>;
type Action = "begin" | "cancel" | "collect" | "exchange" | "note";

export async function serverFixture(t: TestContext, client: "reported" | "observer" = "reported") {
  const bin = process.env.DEARBUILD_TEST_PG_BIN;
  assert.ok(bin && process.env.NODE_ENV === "test");
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Offline only"));
  t.after(() => assert.equal(network.mock.callCount(), 0));
  const { db, sql, url, dir, request, authority, select, session } = await reviewFixture(t, bin, "admission");
  const web = await webFixture(t);
  const { servingReviewEvidence } = await import("../../lib/build/serving-review-evidence");
  const { handleReviewPost } = await import("../../lib/build/review-post");
  const key = createSecretKey(randomBytes(32));
  const enabled = "DEARBUILD_REVIEW_ENABLED", memory = "DEARBUILD_OWNER_MEMORY_ENABLED";
  for (const name of [enabled, memory]) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  process.env[enabled] = "1";
  delete process.env[memory];
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`${member}; UPDATE "BuildProjectMember" SET role='OWNER';
    GRANT USAGE ON SCHEMA studio TO estio_review_app;
    GRANT SELECT ON studio.platform_profile_deletions, "Location", "UserLocationRole", "_LocationToUser" TO estio_review_app;
    GRANT UPDATE ON "Location" TO estio_review_app;
    GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`);
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  let current = green, generation = "";
  async function publish(next: Publication, whileClosing?: Hook) {
    const token = await operator.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`;
      await whileClosing?.();
      return row.token;
    });
    await web.publish(next, current);
    const input = JSON.stringify({ published: next, marker: next.revision,
      activePort: next.slot === "blue" ? 3001 : 3002, uncached: next });
    await operator.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${input})`;
    current = next;
    generation = run("SELECT replace(generation::text, '-', '') FROM review_admission.gate");
    assert.match(generation, /^[a-f0-9]{32}$/);
  }
  await publish(blue);
  async function waiting(role: "operator" | "app") {
    const statement = role === "operator" ? "close_gate" : "sample";
    for (let i = 0; i < 100; ++i) {
      if (run(`SELECT EXISTS (SELECT FROM pg_stat_activity WHERE usename='estio_review_${role}'
        AND query LIKE '%review_admission.${statement}%' AND cardinality(pg_blocking_pids(pid))>0)`) === "t") return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("Expected a PostgreSQL admission wait for " + role);
  }

  // Synthetic ingress and responding process. Snapshot at ingress, never after a wait.
  function observe(req: Request, action: Action | "render", form = "") {
    const ingress = { method: "POST", origin, routed: { ...current }, generation, request: req,
      activePort: current.slot === "blue" ? 3001 : 3002 } as const;
    const responder = { artifact: { ...current }, generation, scope, view: "saved-sources", request: req } as const;
    return servingReviewEvidence(req, () => action === "render"
      ? { ...ingress, action, originalTarget: page.path, form }
      : { ...ingress, action, originalTarget: "/api/build/review" },
    () => action === "render" ? { ...responder, action, initialDocument: true } : { ...responder, action });
  }
  const hooks: { check?: Hook; before?: Hook; locked?: Hook; done?: () => void; drop?: boolean } = {};
  const wire: Wire[] = [], checks: Record<string, string>[] = [];
  const exchanges: Record<string, string>[] = [];
  const responses: Response[] = [];
  function input({ headers, bytes }: Wire, path = "/api/build/review") {
    return request({ url: origin + path, headers: { "x-studio-tenant": null, ...headers,
      "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" }, body: new Uint8Array(bytes) });
  }
  async function original(raw: Wire) {
    const req = input(raw);
    const { read, readAdmission } = observe(req, "note");
    assert.equal(reviewInput(req), null);
    const response = await handleReviewPost(req, { mode: "reserved", key, read,
      note: { readAdmission, readCapture: async () => null } });
    assert.equal(req.bodyUsed, false);
    return response;
  }
  async function proposed(raw: Wire) {
    const req = input(raw);
    const { read, readAdmission } = observe(req, "note");
    let locks = 0;
    const note: ReportedNoteEvidence = {
      readOriginal: originalFields(req, raw.headers),
      async readAdmission(scope, tx) {
        const sample = await readAdmission(scope, tx);
        if (sample && tx && ++locks === 2) await hooks.locked?.();
        return sample;
      },
    };
    return handleReviewPost(req, { mode: "reported", key, read, note });
  }

  // Choose the trusted browser entry before launch. The server always requires reports.
  const main = client === "reported" ? "tests/dearbuild-capture/client.fixture.tsx"
    : "tests/dearbuild-ingress/delivery/reserved-library.fixture.tsx";
  const files = await bundleFiles(false, { main,
    opener: "tests/dearbuild-ingress/delivery/reserved.fixture.ts" });
  const css = await pageStyles();
  const reply = (type: string, value: string) => ({ status: 200, body: Buffer.from(value),
    headers: { "content-type": type + ";charset=utf-8", "cache-control": "private, no-store" } });
  const server = await loopback(t, async (path, method, headers, bytes) => {
    if (method === "GET") {
      if (path === "/dearbuild") return reply("text/html", '<!doctype html><button disabled>Open</button><button id="cancel">Cancel</button><script type="module" src="/opener.js"></script>');
      const bundle = files.get(origin + path);
      if (bundle) return reply("text/javascript", bundle);
    }
    if (method !== "POST" || (path !== page.path && origin + path !== endpoint)) throw new Error("Offline");
    const raw = { headers, bytes };
    const action = headers["x-dearbuild-review-action"];
    let result: Response;
    if (path === page.path) {
      const { read } = observe(input(raw, path), "render", bytes.toString("latin1"));
      const id = await authority.renderLibraryReviewLaunch(page, { mode: "reported", key, read });
      if (!id) throw new Error("No render");
      return reply("text/html", `<!doctype html><style>${css}</style><body data-render="${id}">
        <div data-app-shell></div><script type="module" src="/main.js"></script>`);
    }
    if (action === "note") {
      wire.push(raw);
      await hooks.before?.();
      result = await proposed(raw);
      responses.push(result.clone());
      hooks.done?.();
      if (hooks.drop) throw new Error("Discard reply");
    } else {
      const req = input(raw);
      const read: ReadLaunchAdmission = ["begin", "cancel", "exchange", "collect"].includes(action)
        ? observe(req, action as Action).read : async () => null;
      result = await handleReviewPost(req, { mode: "reported", key, read,
        note: { readAdmission: async () => null, readOriginal: originalFields(req, headers) } });
      if (action === "exchange" && result.status === 204) exchanges.push(headers);
      if (action === "check" && result.status === 204) {
        checks.push(headers);
        await hooks.check?.();
      }
    }
    return { status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()) };
  });

  async function history() {
    delete process.env[enabled];
    process.env[memory] = "1";
    select();
    session.sessionId = "fresh-owner-session";
    const { POST } = await import("../../app/api/build/product-memory/route");
    async function read(body: object) {
      const response = await POST(new NextRequest(request({ url: origin + "/api/build/product-memory", headers: {
        "x-studio-tenant": null, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty",
        "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      }, body: JSON.stringify(body) })));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      return response.json();
    }
    const { items } = await read({ action: "recent-review-notes" });
    assert.equal(items.length, 1);
    const detail = reviewNoteDetail.parse(await read({ action: "read-review-note", eventId: items[0].eventId }));
    assert.equal(await db.buildReviewNote.count(), 1);
    assert.equal(run('SELECT (SELECT count(*) FROM "BuildReviewGuidanceReview") + (SELECT count(*) FROM "BuildGuidancePermit")'), "0");
    assert.deepEqual(await Promise.all([db.buildJob.count(), db.buildTalk.count(), db.buildMemoryEvent.count(),
      db.buildReviewNoteAssociation.count(), db.buildReviewGuidanceConsent.count(), db.buildRoutingInbox.count(),
      db.buildRoutingAttempt.count(), db.buildRoutingReceipt.count(), db.buildControl.count()]), Array(9).fill(0));
    assert.ok(detail);
    const { selectionSource, ...original } = detail;
    assert.equal(selectionSource, "reviewer-reported");
    return original; // The existing browser assertion compares the original fields separately.
  }
  return { server, db, dir, session, wire, checks, exchanges, responses, hooks, original, proposed, publish, waiting, history };
}
