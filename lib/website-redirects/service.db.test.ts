import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { lockWebsiteLocation } from "@/lib/public-site-domains/service";
import { saveEditorRedirect } from "./editor-save";
import { editorUrlChange } from "./editor-path";
import { findPublicRedirect, mutateWebsiteRedirect } from "./service";

const url = process.env.WEBSITE_REDIRECT_TEST_DATABASE_URL;

test("redirects serialize writes and isolate admins, publication, and host bindings", { skip: !url }, async () => {
  const target = new URL(url!);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/estio_website_redirect_test");
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  const { GET } = await import("../../app/api/public-site-domains/resolve/route");
  const { default: resolverDb } = await import("../db");
  const db = new PrismaClient({ datasourceUrl: url });
  const path = "/old-page";
  const rule = { source: path, destination: "/new-page", status: 301, enabled: true };
  const lookup = (hostname: string, source = path) => GET(new NextRequest(
    `https://estio.co/api/public-site-domains/resolve?${new URLSearchParams({ hostname, path: source })}`,
  ));
  const locations: string[] = [];
  const users: string[] = [];
  try {
    for (const realm of ["estio", "substo"] as const) {
      const primary = `${realm}-redirect-test.example`;
      const alias = `www.${primary}`;
      const location = await db.location.create({ data: {
        authRealm: realm, websitePublished: true, websiteSlug: `${realm}-redirect-test`,
      } });
      const master = await db.location.create({ data: { authRealm: realm, websitePublished: true, isPlatformMaster: true } });
      locations.push(location.id, master.id);
      const admin = await db.user.create({ data: {
        authRealm: realm, email: `${realm}@example.test`, locations: { connect: [{ id: location.id }, { id: master.id }] },
      } });
      users.push(admin.id);
      await db.userLocationRole.createMany({ data: [location.id, master.id].map(locationId => ({ locationId, userId: admin.id, role: "ADMIN" })) });
      await db.publicSiteDomain.create({ data: {
        hostname: primary, locationId: location.id, verificationToken: primary,
        status: "ACTIVE", role: "CANONICAL",
      } });
      assert.equal((await lookup(alias)).status, 404);
      await db.publicSiteDomain.create({ data: {
        hostname: alias, locationId: location.id, verificationToken: alias,
        status: "VERIFIED", role: "REDIRECT",
      } });
      assert.equal((await lookup(alias)).status, 404);
      await db.publicSiteDomain.update({ where: { hostname: alias }, data: { status: "ACTIVE" } });
      const actor = { locationId: location.id, realm, userId: admin.id, platformAccess: false };
      const save = () => db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind: "save", rule }));
      const concurrent = await Promise.allSettled([save(), save()]);
      assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1,
        concurrent.filter(result => result.status === "rejected").map(result => String(result.reason)).join("\n"));
      const row = await db.websiteRedirect.findFirstOrThrow({ where: { locationId: location.id, source: path } });
      const update = (enabled: boolean) => db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind: "set-enabled", id: row.id, enabled }));

      assert.equal((await (await lookup(primary)).json()).websiteRedirect.status, 301);
      assert.equal((await lookup(`${realm}-missing.example`)).status, 404);
      const aliasResult = await (await lookup(alias)).json();
      assert.equal(aliasResult.canonicalHostname, primary);
      assert.equal(aliasResult.websiteRedirect, null);
      await update(false);
      assert.equal((await (await lookup(primary)).json()).websiteRedirect, null);
      await update(true);

      for (const id of [undefined, null, "", " ", 42]) {
        for (const kind of ["delete", "set-enabled"] as const) {
          const mutation = { kind, id: id as string, enabled: false };
          await assert.rejects(db.$transaction(tx => mutateWebsiteRedirect(tx, actor, mutation)), /ID is required/);
        }
      }
      assert.equal((await db.websiteRedirect.findUniqueOrThrow({ where: { id: row.id } })).enabled, true);

      await assert.rejects(db.$transaction(tx => mutateWebsiteRedirect(tx, { ...actor, userId: "non-admin" }, { kind: "delete", id: row.id })), /admin access/);
      await assert.rejects(db.$transaction(tx => mutateWebsiteRedirect(tx, { ...actor, locationId: master.id }, { kind: "delete", id: row.id })), /not found/);
      await assert.rejects(db.$transaction(tx => mutateWebsiteRedirect(tx, actor, {
        kind: "save", rule: { ...rule, source: "/new-page", destination: `https://${alias}${path}?cycle=1` },
      })), /loop/);
      await db.$transaction(tx => mutateWebsiteRedirect(tx, { ...actor, locationId: master.id }, {
        kind: "save", rule: { ...rule, status: 302, destination: "https://external.example/landing" },
      }));
      const platformHost = realm === "estio" ? "estio.co" : "substo.com";
      assert.equal((await (await lookup(platformHost)).json()).websiteRedirect.status, 302);

      await db.contentPage.create({ data: { locationId: location.id, title: "Now live", slug: "old-page", published: true } });
      assert.equal((await (await lookup(primary)).json()).websiteRedirect, null);
      await assert.rejects(db.$transaction(tx => mutateWebsiteRedirect(tx, actor, {
        kind: "save", id: row.id, rule: { ...rule, status: 302 },
      })), /Published content/);
      await db.contentPage.deleteMany({ where: { locationId: location.id } });
      for (const kind of ["page", "post"] as const) {
        const original = { locationId: location.id, title: "Original", slug: "original", published: true };
        const item = kind === "page" ? await db.contentPage.create({ data: original }) : await db.blogPost.create({ data: original });
        const read = () => kind === "page" ? db.contentPage.findUniqueOrThrow({ where: { id: item.id } }) : db.blogPost.findUniqueOrThrow({ where: { id: item.id } });
        const rename = (slug: string, consent: string | null, published = true, editor = actor) => db.$transaction(async tx => {
          await lockWebsiteLocation(tx, location.id);
          const where = { id: item.id, locationId: location.id };
          const previous = kind === "page" ? await tx.contentPage.findUniqueOrThrow({ where }) : await tx.blogPost.findUniqueOrThrow({ where });
          const next = { slug, published };
          if (kind === "page") await tx.contentPage.update({ where, data: next });
          else await tx.blogPost.update({ where, data: next });
          await saveEditorRedirect(tx, editor, kind, previous, next, consent);
        });
        const final = { slug: "renamed", published: true };
        const move = editorUrlChange(kind, realm, original, final)!;
        const reverse = editorUrlChange(kind, realm, final, original)!;
        await assert.rejects(rename(final.slug, move.consent, false), /published address changed/);
        await assert.rejects(rename(final.slug, move.consent, true, { ...actor, userId: "non-admin" }), /admin access/);
        assert.equal((await read()).slug, original.slug);
        await rename(final.slug, move.consent);
        assert.deepEqual((await (await lookup(primary, move.source)).json()).websiteRedirect, { status: 301, destination: move.destination });
        await assert.rejects(rename("stale", move.consent), /published address changed/);
        await assert.rejects(rename(original.slug, reverse.consent), /create a loop/);
        assert.equal((await read()).slug, final.slug);
        await rename(original.slug, null);
        assert.equal((await (await lookup(primary, move.source)).json()).websiteRedirect, null);
        await assert.rejects(rename(final.slug, move.consent), /already uses this source/);
        assert.equal((await read()).slug, original.slug);
        await rename("draft", null, false);
        assert.equal(await db.websiteRedirect.count({ where: { locationId: location.id, source: reverse.source } }), 0);
        const redirect = await db.websiteRedirect.findFirstOrThrow({ where: { locationId: location.id, source: move.source } });
        await db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind: "delete", id: redirect.id }));
      }

      await db.location.update({ where: { id: location.id }, data: { websitePublished: false } });
      assert.equal((await (await lookup(primary)).json()).websiteRedirect, null);
      const scope = { locationId: location.id, authRealm: realm };
      assert.equal(await findPublicRedirect(db, scope, path), null);

      await assert.rejects(db.$transaction(async tx => {
        await mutateWebsiteRedirect(tx, actor, { kind: "save", rule: { ...rule, source: "/rolled-back" } });
        throw new Error("simulate failed content save");
      }), /failed content save/);
      assert.equal(await db.websiteRedirect.count({ where: { locationId: location.id, source: "/rolled-back" } }), 0);
      await db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind: "delete", id: row.id }));
      assert.equal(await db.websiteRedirect.count({ where: { id: row.id } }), 0);
    }
  } finally {
    await db.location.deleteMany({ where: { id: { in: locations } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
    await resolverDb.$disconnect();
  }
});
