import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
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
      await db.publicSiteDomain.createMany({ data: [primary, alias].map((hostname, index) => ({
        hostname, locationId: location.id, verificationToken: hostname, status: "ACTIVE",
        role: index ? "REDIRECT" : "CANONICAL",
      })) });
      const actor = { locationId: location.id, realm, userId: admin.id, platformAccess: false };
      const save = () => db.$transaction(tx => mutateWebsiteRedirect(tx, actor, { kind: "save", rule }));
      const concurrent = await Promise.allSettled([save(), save()]);
      assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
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
