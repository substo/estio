import assert from "node:assert/strict";
import test from "node:test";
import React, { type ReactElement } from "react";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, NextResponse } from "next/server";
import { documentHeader } from "../auth/review-navigation";
import { locationId, member, origin, reviewFixture } from "./review-authority.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
const library = "/studio/library", workspace = "/dearbuild";
const enabled = "DEARBUILD_REVIEW_ENABLED";
const marker = "x-middleware-request-" + documentHeader;
type Overrides = Partial<Record<string, string | null>>;

test("Review admission through the Next matcher, middleware and actual server pages", { skip: !bin }, async t => {
  const { createRouteMatcher } = await import("@clerk/nextjs/server");
  const { sql, db, session, ambient, select } = await reviewFixture(t, bin!);
  Object.assign(session, { sessionStatus: "active" });
  Object.assign(globalThis, { React });
  const run = (query: string) => sql("-c", query);
  run(`CREATE TABLE studio.studio_records(id text, location_id text, kind text, title text, version int,
    updated_at timestamp, source_url text, summary text, approved boolean, archived boolean DEFAULT false,
    payload jsonb DEFAULT '{}', deleted_at timestamp);`);
  const protect = t.mock.fn();
  const auth = Object.assign(async () => session, { protect });
  let mode = "same";
  Object.assign(require("@clerk/nextjs/server"), {
    createRouteMatcher,
    clerkMiddleware: (callback: (context: typeof auth, req: NextRequest) => Promise<Response>) =>
      async (req: NextRequest) => {
        const res = await callback(auth, req);
        if (!session.userId) return Response.redirect(origin + "/sign-in", 307);
        if (mode === "plain") return res;
        const request = new Headers(req.headers);
        request.set("x-clerk-auth-status", "signed-in");
        request.set("x-clerk-auth-signature", "synthetic");
        request.delete("removed-by-clerk");
        const decorated = NextResponse.rewrite(mode === "same" ? req.url : origin + "/", { request: { headers: request } });
        decorated.headers.set("set-cookie", "existing=fixture");
        return decorated;
      },
  });
  for (const [name, value] of Object.entries({ [enabled]: "", SUBSTO_APP_HOSTS: "substo.com", ESTIO_APP_HOSTS: "alias.example",
    SUBSTO_CLERK_PUBLISHABLE_KEY: "fixture", SUBSTO_CLERK_SECRET_KEY: "fixture", CLERK_ENCRYPTION_KEY: "fixture" })) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  // No Trends infrastructure, server actions or external search in this fixture.
  const search = t.mock.fn(async () => []);
  const monitors = t.mock.fn(async () => ({ ok: true, data: null }));
  for (const [name, exports] of Object.entries({
    "../studio/trends/inbox": { getTrendsInboxAccess: async () => null },
    "../studio/trends/monitors": { monitors: { list: monitors } },
    "../studio/library-search": { searchStudio: search },
    "../../app/(main)/studio/_components/video-destination-actions": {},
    "../../app/(main)/dearbuild/design/design-page.css": {},
    "../../app/(main)/studio/_components/trends-inbox.css": {},
  })) {
    const path = require.resolve(name), previous = require.cache[path];
    require.cache[path] = { exports } as NodeModule;
    t.after(() => { if (previous) require.cache[path] = previous; else delete require.cache[path]; });
  }
  const { default: middleware, config } = await import("../../middleware");
  const { default: DearBuildPage } = await import("../../app/(main)/dearbuild/page");
  const { default: DesignPage } = await import("../../app/(main)/dearbuild/design/page");
  const { default: LibraryPage } = await import("../../app/(main)/studio/(tenant)/library/page");
  const { ReviewEntry } = await import("../../app/(main)/_review/entry");
  const h = ambient();
  const expected = { account: "clerk", session: "private-session", location: locationId };
  const page = (path: string, query = {}) => path === workspace ? DearBuildPage({ searchParams: Promise.resolve(query) }) :
    LibraryPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });
  const child = (element: ReactElement) => (element.props as { children?: ReactElement }).children;
  async function render(path: string, eligible: boolean, query = {}) {
    const element = await page(path, query);
    const entry = child(element);
    if (eligible) {
      assert.equal(entry?.type, ReviewEntry);
      assert.deepEqual(entry.props, { hint: expected, path });
    } else {
      assert.ok(!entry);
      assert.ok(!JSON.stringify(element.props).includes(expected.session));
    }
    return element.props;
  }

  async function request(target: string, changes: Overrides = {}, method = "GET", original: string | null = target) {
    const headers = new Headers({ host: "estio.co", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https",
      "sec-fetch-site": "same-origin", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-user": "?1",
      referer: origin + workspace, cookie: "active_location_id=" + locationId, "removed-by-clerk": "yes" });
    for (const [key, value] of Object.entries(changes)) value == null ? headers.delete(key) : headers.set(key, value);
    const req = new NextRequest("https://" + headers.get("host") + target, { headers, method });
    if (original !== null) Object.defineProperty(req, Symbol.for("estio.verified-document.v1"), { value: "GET " + origin + original });
    assert.ok(unstable_doesMiddlewareMatch({ config, url: req.url }));
    const response = await middleware(req, undefined);
    assert.ok(response);
    const result = response.headers;
    assert.ok(!result.has(documentHeader));
    for (const key of [...h.keys()]) h.delete(key);
    const names = result.get("x-middleware-override-headers");
    if (names) {
      for (const name of names.split(",").map(key => key.trim())) {
        const value = result.get("x-middleware-request-" + name);
        if (value !== null) h.set(name, value);
      }
    } else headers.forEach((value, key) => h.set(key, value));
    if (response.status === 200 && mode !== "plain") {
      assert.equal(h.get("x-clerk-auth-signature"), "synthetic");
      assert.equal(h.get("x-clerk-auth-status"), "signed-in");
      assert.ok(!h.has("removed-by-clerk"));
      assert.equal(result.get("set-cookie"), "existing=fixture");
    }
    if (response.status === 200 && headers.get("host") === "estio.co" && [library, workspace].includes(req.nextUrl.pathname)) {
      assert.equal(result.get("cache-control"), "private, no-store");
    }
    if (!h.has(documentHeader)) assert.ok(!result.has(marker));
    return response;
  }

  await t.test("disabled, absent original evidence, denied membership and default Location", async () => {
    for (const path of [workspace, library]) {
      await request(path);
      assert.ok(!h.has(documentHeader));
      await render(path, false);
    }
    process.env[enabled] = "1";
    for (const path of [workspace, library]) {
      await request(path);
      assert.equal(h.get(documentHeader), path);
      await render(path, false);
    }
    run(member);
    for (const path of [workspace, library]) {
      await request(path, {}, "GET", null);
      assert.ok(!h.has(documentHeader));
      await render(path, false);
      select();
      await request(path, { cookie: null });
      const props = await render(path, false);
      if (path === library) assert.equal(props.locationId, locationId);
      select(locationId);
    }
  });

  await t.test("eligible direct workspace, saved sources empty and populated, independent page bindings", async () => {
    await request(workspace, { referer: null, "sec-fetch-site": "none" });
    await render(workspace, true);
    await render(library, false);
    await render(workspace, false, { unknown: "" });
    await request(library);
    assert.deepEqual((await render(library, true)).records, []);
    run("INSERT INTO studio.studio_records(id,location_id,kind,title) VALUES ('one','private-location','reference','Example')");
    assert.equal((await render(library, true)).records[0].title, "Example");
    await render(workspace, false);
    for (const query of [{ view: "sources" }, { view: "channels" }, { archived: "1" }, { page: "0" },
      { q: "search" }, { unknown: "" }, { _rsc: "x" }, { view: "trends" }, { share_text: "shared" }]) {
      await render(library, false, query);
    }
    assert.equal(search.mock.callCount(), 1);
    assert.equal(monitors.mock.callCount(), 3);
    assert.equal(await db.buildReviewTicket.count(), 0);
  });

  await t.test("aliases, forwarding ambiguity, forged markers and non-document visits keep normal routing", async () => {
    for (const path of [workspace, library]) {
      for (const changes of [{ [documentHeader]: path }, { x_estio_initial_document: path }, { [marker]: path },
        { "x-middleware-override-headers": documentHeader, [marker]: path }, { "x-forwarded-host": "estio.co, estio.co" },
        { "x-forwarded-proto": "https, https" }, { "x-forwarded-prefix": "/" }, { x_forwarded_host: "alias" },
        { "x-forwarded-port": "80" }, { "x-original-url": path }, { "x-real-host": "alias.example" },
        { sec_fetch_dest: "iframe" }, { "x-url-scheme": "http" }, { forwarded: "host=estio.co" }, { host: "alias.example" },
        { "x-clerk-auth-status": "signed-in" }, { "next-router-prefetch": "1" }, { "sec-purpose": "prefetch" },
        { "sec-fetch-dest": "iframe" }, { "sec-fetch-mode": "cors" }, { rsc: "1" }, { accept: "text/x-component" },
        { "next-action": "action" }, { "next-url": path }, { "next-router-state-tree": "[]" }]) {
        await request(path, changes);
        assert.ok(!h.has(documentHeader), JSON.stringify(changes));
      }
      for (const method of ["HEAD", "POST"]) {
        await request(path, {}, method);
        assert.ok(!h.has(documentHeader));
      }
      for (const target of [path + "/", path + "?", path + "?q=", "/a/.." + path, path.replace("i", "%69")]) {
        await request(target);
        assert.ok(!h.has(documentHeader), target);
      }
      mode = "other";
      await request(path);
      assert.ok(!h.has(documentHeader));
      mode = "plain";
      await request(path, { [documentHeader]: path });
      assert.ok(!h.has(documentHeader));
      await request(path);
      assert.equal(h.get(documentHeader), path);
      await render(path, true);
      mode = "same";
    }
    for (const changes of [{ referer: null }, { "sec-fetch-user": null }, { referer: origin + workspace + "/" }]) {
      await request(library, changes);
      await render(library, false);
    }
  });

  await t.test("Design, Substo, sign-in redirects, workspace and Studio denials remain independent", async () => {
    await request(workspace + "/design", { [documentHeader]: workspace });
    assert.ok(!h.has(documentHeader));
    assert.deepEqual((await DesignPage()).props, { recorded: null });
    assert.equal((await request(workspace, { host: "substo.com" })).status, 404);
    run(`INSERT INTO "User"(id,"authRealm","platformRole","clerkId") VALUES ('foreign-member','substo','STANDARD','clerk');
      INSERT INTO "UserLocationRole" VALUES ('foreign-team','foreign-member','foreign','MEMBER','ASSIGNED_ONLY');
      INSERT INTO "_LocationToUser" VALUES ('foreign','foreign-member')`);
    select("foreign");
    const substo = await request(library, { host: "substo.com", [documentHeader]: library, cookie: "active_location_id=foreign" });
    assert.equal(substo.status, 200);
    assert.ok(!substo.headers.has("cache-control"));
    assert.ok(!h.has(documentHeader));
    assert.equal((await render(library, false)).locationId, "foreign");
    select(locationId);
    const before = protect.mock.callCount();
    session.userId = "";
    for (const path of [workspace, library]) {
      const res = await request(path);
      assert.equal(res.headers.get("location"), origin + "/sign-in");
      assert.ok(!res.headers.has(marker));
    }
    assert.equal(protect.mock.callCount(), before + 2);
    session.userId = "clerk";
    await request(library);
    run("INSERT INTO studio.platform_profile_deletions VALUES ('estio','clerk')");
    await assert.rejects(page(library), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await request(workspace);
    await render(workspace, false);
    run(`UPDATE "User" SET "platformRole"='STANDARD'`);
    await assert.rejects(page(workspace), /NEXT_HTTP_ERROR_FALLBACK;404/);
  });
});
