import assert from "node:assert/strict";
import { createHash, createSecretKey, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { NextRequest } from "next/server";
import { launchHeader } from "../../../lib/auth/dearbuild-review-http";
import { installReviewLocks, locationId, member, origin, type reviewFixture } from "../../../lib/build/review-authority.test.fixture";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "../../../lib/build/review-launch-evidence";
import { originalFields } from "../../dearbuild-capture/report.fixture";
import { pinCommand } from "../../../lib/build/review-pin-api";
import { scanSources, sourceFileId } from "../../../lib/build/scanner";
import { bundleFiles, pageStyles } from "../../dearbuild-picker/review-page-bundle";
import { loopback } from "./loopback.fixture";

export const workspace = "/dearbuild", library = "/studio/library";
export const memory = "/api/build/product-memory", filing = "/api/build/review-note-association";
const target = { origin, routeTemplate: library, view: "saved-sources" } as const;
const page = { path: library, searchParams: {}, view: "sources", locationId,
  access: { app: "estio", locationId, userId: "clerk", role: "ADMIN" } } as const;
const serving = { revision: "a".repeat(40), buildId: "fixture", fingerprint: "b".repeat(64),
  slot: "blue", at: "2026-12-20T13:00:00.123456+00:00" } as const;

export async function captureReopen(t: TestContext, fixture: Awaited<ReturnType<typeof reviewFixture>>,
  app: "estio" | "both" = "estio", corrections = false) {
  const { request, sql, db, authority, admin } = fixture;
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  sql("-c", member + '; UPDATE "BuildProjectMember" SET role=\'OWNER\'');
  // The legacy capture uses the serving login before the switch to owner lookup.
  if (corrections) sql("-c", `GRANT USAGE ON SCHEMA studio TO serving;
    GRANT SELECT ON studio.platform_profile_deletions TO serving;
    GRANT SELECT, UPDATE ON "Location", "UserLocationRole", "_LocationToUser", effects TO serving`);
  const env = process.env;
  process.env = { ...env, DEARBUILD_OWNER_IDENTITY_ENABLED: "1", DEARBUILD_OWNER_MEMORY_ENABLED: "1", DEARBUILD_REVIEW_ENABLED: "1",
    DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") };
  t.after(() => { process.env = env; });
  const { POST: history } = await import("../../../app/api/build/product-memory/route");
  const { POST: association } = await import("../../../app/api/build/review-note-association/route");
  const { inReportedScope } = await import("../../../lib/build/owner-review-access");
  const { handleReviewPost } = await import("../../../lib/build/review-post");
  const { captureCorrelation, launchProof } = await import("../../../lib/build/review-document-evidence");

  // Give the real filing editor one eligible feature. No observation or filing exists yet.
  const { reconcile } = await import("../../../lib/build/store");
  const { confirmProductIdentity } = await import("../../../lib/build/product-identity-store");
  const file = "app/(main)/studio/(tenant)/library/page.tsx";
  await reconcile(admin.project, scanSources(serving.revision, [file], () => "fixture"));
  const feature = await confirmProductIdentity(request({ url: origin + "/api/build/product-identity", headers: {
    "x-studio-tenant": null, "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
  } }), { action: "create-feature-from-page", id: "feature-" + randomUUID(), app, primaryArea: "Studio",
    pageId: sourceFileId(file), pageRevision: 1, name: "Add source", purpose: "Import a video from a URL" }, admin);

  async function enableOwnerLookup() {
    installReviewLocks(sql);
    sql("-c", `GRANT USAGE ON SCHEMA studio TO estio_review_app;
      GRANT SELECT ON studio.platform_profile_deletions TO estio_review_app;
      GRANT SELECT, UPDATE ON effects TO estio_review_app;
      REVOKE UPDATE ON "Location", "UserLocationRole", "_LocationToUser" FROM serving`);
    Object.assign(process.env, {
      DEARBUILD_REVIEW_DB_PASSWORD: randomBytes(32).toString("hex"),
      DEARBUILD_OWNER_HISTORY_ENABLED: "1", DEARBUILD_OWNER_FILING_ENABLED: "1",
      DEARBUILD_OWNER_LOOKUP_ONLY: "1", DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED: "1",
      DEARBUILD_OWNER_REPORTED_ENABLED: "1", DEARBUILD_REPORTED_SELECTION_ENABLED: "1",
    });
    const { reviewDatabase } = await import("../../../lib/build/review-database");
    const client = reviewDatabase();
    t.after(() => client.$disconnect());
  }
  // Simulated independent capture. Fix the keyboard point, UUID and UTF-8 bytes before launch.
  const expected = { eventId: randomUUID(), comment: " Private observation 📝\nAdd source duplicated my video URL. ",
    goal: "Private goal · Keep my Café notes together.",
    selection: { kind: "element", placement: { key: "studio.library.add-source", version: 1,
      routeTemplate: library, viewportClass: "wide", position: { x: 0.5, y: 0.5 } } } };
  const draft = "Private filing draft";
  const privateData = new RegExp([expected.eventId, "Private observation", "Private goal", draft]
    .map(value => value.replaceAll(" ", "(?: |%20|\\+)")).join("|"));
  const requestFingerprint = createHash("sha256").update(JSON.stringify(expected)).digest("hex");
  const key = createSecretKey(randomBytes(32)), generation = randomBytes(16).toString("hex");
  const launch = { ...target, serving, generation, method: "POST", open: true } as const;
  const dir = "tests/dearbuild-ingress/delivery/";
  const files = await bundleFiles(false, { owner: dir + "capture-reopen-owner.fixture.tsx",
    opener: dir + "reserved.fixture.ts", picker: dir + "reserved-library.fixture.tsx", pin: dir + "reported-placement.fixture.tsx" });
  const css = await pageStyles();
  const reply = (type: string, value: string) => ({ status: 200, body: Buffer.from(value),
    headers: { "content-type": type + ";charset=utf-8", "cache-control": "private, no-store" } });
  const html = (attributes: string, body: string) => reply("text/html", `<!doctype html><meta name="viewport" content="width=device-width">
    <style>${css}</style><body ${attributes}>${body}`);
  const actions: string[] = [], failures: string[] = [];
  const renders = new Set<string>();
  let binding = "", captured = false, ordinary = false, revoked = false, recordedAt = "";
  let hold: (() => Promise<void>) | undefined;
  const server = await loopback(t, async (path, method, h, bytes) => {
    if (privateData.test(path + JSON.stringify(h))) failures.push("private URL or headers");
    if (method === "GET") {
      const file = files.get(origin + path);
      if (file) return reply("text/javascript", file);
      if (path === workspace) return html(ordinary ? "" : corrections ? "data-review data-pin-correction" : "data-review",
        (captured ? "" : '<button disabled>Open Review</button><button id="cancel">Cancel</button><script type="module" src="/opener.js"></script>') +
        '<main></main><script type="module" src="/owner.js"></script>');
      if (path === library) return html("", '<div data-app-shell></div><script type="module" src="/picker.js"></script>');
    }
    if (method !== "POST" || h.host !== "estio.co" || h.origin !== origin ||
        ![library, memory, filing, "/api/build/review"].includes(path)) {
      failures.push("unexpected request");
      throw new Error("Offline");
    }
    const headers = { "x-studio-tenant": null, ...h, "x-forwarded-host": "estio.co", "x-forwarded-proto": "https" };
    const req = request({ url: origin + path, headers, body: new Uint8Array(bytes) });
    if (path === memory || path === filing) {
      const action = JSON.parse(bytes.toString()).action;
      actions.push(action);
      const allowed = path === filing ? ["review"] : ["recent-review-notes", "read-review-note"];
      const exact = action === "recent-review-notes" ? { action }
        : { action, eventId: expected.eventId, ...(action === "review" && { compare: true }) };
      const pin = corrections && path === filing && h["x-dearbuild-routing"] === "pin-v1"
        ? pinCommand.parse(JSON.parse(bytes.toString())) : undefined;
      if (h.referer !== origin + workspace || (pin ? pin.eventId !== expected.eventId :
          !allowed.includes(action) || bytes.toString() !== JSON.stringify(exact))) {
        failures.push("unexpected owner request");
        throw new Error("Denied");
      }
      const result = await (path === memory ? history : association)(new NextRequest(req));
      if (result.status !== (revoked ? 403 : 200) || result.headers.get("cache-control") !== "private, no-store")
        failures.push("owner response " + result.status);
      const body = Buffer.from(await result.arrayBuffer());
      if (action === "read-review-note" && !revoked) {
        if (!isDeepStrictEqual(JSON.parse(body.toString()), { ...expected, origin, recordedAt, edition: "estio",
          environment: "production", release: { revision: serving.revision, buildId: serving.buildId } }))
          failures.push("changed original");
        await hold?.();
      }
      return { status: result.status, headers: Object.fromEntries(result.headers), body };
    }

    const action = path === library ? "form" : h["x-dearbuild-review-action"];
    actions.push(action);
    if ((captured || action !== "note") && privateData.test(bytes.toString())) failures.push("private Review request");
    const read: ReadLaunchAdmission = async (_, tx) => {
      if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
      if (action === "form") return { ...launch, action: "render", originalTarget: library,
        initialDocument: true, rendered: serving, form: bytes.toString("latin1") };
      if (action === "begin" || action === "cancel" || action === "collect" || action === "exchange")
        return { ...launch, action, originalTarget: "/api/build/review" };
      return null;
    };
    const reported = captured && corrections;
    if (action === "form") {
      const id = reported ? await inReportedScope(req, () => authority.renderLibraryReviewLaunch(page,{mode:"reported",key,read}))
        : await authority.renderLibraryReviewLaunch(page,{key,read});
      if (!id || renders.has(id)) throw new Error("Expected fresh authorized render");
      renders.add(id);
      return html(`data-render="${id}"`, `<div data-app-shell></div><script type="module" src="/${captured ? "pin" : "picker"}.js"></script>`);
    }
    const note: ReservedNoteEvidence = {
      async readAdmission(scope, tx) {
        if (scope.locationId !== locationId || scope.reviewerId !== admin.internalUserId) return null;
        if (tx) await tx.$queryRaw`SELECT 1 FROM effects FOR SHARE`;
        return { ...launch, action: "note", originalTarget: "/api/build/review" };
      },
      async readCapture(input, scope) {
        if (!binding || input !== req || !input.bodyUsed || scope.locationId !== locationId || scope.reviewerId !== admin.internalUserId) return null;
        return { ...target, generation, captured: serving, sessionBinding: binding, requestFingerprint };
      },
    };
    const deps = { mode: "reserved", key, read } as const;
    const response = reported ? await inReportedScope(req, () => handleReviewPost(req, {mode:"reported",key,read,
      note:{readOriginal:originalFields(req,h), readAdmission:async () => null}}))
      : await handleReviewPost(req, captured ? deps : { ...deps, note });
    const fields = Object.fromEntries(response.headers);
    const body = Buffer.from(await response.arrayBuffer());
    if (response.status !== (action === "collect" || action === "note" ? 200 : 204)) failures.push(action + " " + response.status);
    if (!captured && action === "exchange" && response.status === 204) {
      const token = fields["set-cookie"].split("=s.")[1].split(";")[0];
      binding = captureCorrelation(token, launchProof(h[launchHeader], h["x-dearbuild-review-proof"]));
    }
    if (action === "note") {
      if (captured || !bytes.equals(Buffer.from(JSON.stringify(expected)))) failures.push("unexpected Note");
      if (response.status === 200) recordedAt = JSON.parse(body.toString()).recordedAt;
    }
    if (action === "end" && response.status === 204) {
      // Reopen a legacy observation in the lookup-only reported pilot.
      if (corrections && !captured) await enableOwnerLookup();
      captured = true;
      binding = "";
    }
    if (captured && privateData.test(JSON.stringify(fields) + body.toString())) failures.push("private Review reply");
    return { status: response.status, headers: fields, body };
  });
  return { feature, release: serving, server, expected, draft, privateData, actions, failures, db, renders, requestFingerprint,
    ordinary(value: boolean) { ordinary = value; },
    revoke() { sql("-c", 'UPDATE "BuildProjectMember" SET "revokedAt"=now()'); revoked = true; },
    holdNextDetail() {
      const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
      t.after(() => finish.resolve());
      hold = async () => { hold = undefined; started.resolve(); await finish.promise; };
      return { started: started.promise, release: finish.resolve };
    } };
}
