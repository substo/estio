import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { StudioAccess } from "../studio/access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

export const input = "https://youtu.be/Fixture0001";
export const canonical = "https://www.youtube.com/watch?v=Fixture0001";

export async function observationFixture(t: TestContext, bin: string) {
  assert.equal(process.env.NODE_ENV, "test");
  const fixture = await buildTestDatabase(t, bin);
  const { db, sql } = fixture;
  const { session } = await buildTestAdmin(t, fixture);

  // Extend the Build fixture's User and AuthRealm with the CRM columns Studio reads.
  sql("-c", `
    CREATE ROLE service_role;
    CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'MEMBER');
    CREATE TABLE "Location" (id text PRIMARY KEY, "authRealm" "AuthRealm", name text,
      "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now());
    CREATE TABLE "UserLocationRole" (id text PRIMARY KEY, "userId" text REFERENCES "User",
      "locationId" text REFERENCES "Location", role "UserRole",
      "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now());
    CREATE TABLE "_LocationToUser" ("A" text REFERENCES "Location", "B" text REFERENCES "User");
    INSERT INTO "User" VALUES ('e','estio','STANDARD','user_local'), ('s','substo','STANDARD','user_local');
    INSERT INTO "Location" (id,"authRealm") VALUES ('east','estio'), ('west','estio'), ('south','substo');
    INSERT INTO "_LocationToUser" VALUES ('east','e'), ('west','e'), ('south','s');
    INSERT INTO "UserLocationRole" (id,"userId","locationId",role)
      SELECT "A","B","A",'ADMIN' FROM "_LocationToUser";
  `, "-f", "prisma/migrations/20261028100000_studio_schema/migration.sql",
     "-f", "prisma/migrations/20261207183742_studio_bin/migration.sql");

  // Keep the real import, URL parser, metadata assembly, membership fence and Prisma transactions.
  function stub(name: string, exports: object) {
    const path = require.resolve(name);
    assert.equal(require.cache[path], undefined, name);
    require.cache[path] = { exports } as NodeModule;
    t.after(() => { delete require.cache[path]; });
  }
  let active: StudioAccess | null = null;
  const getStudioAccess = async (id: string) => active?.locationId === id ? active : null;
  const metadata: string[] = [], pages: string[] = [], summaries: string[][] = [];
  stub("../studio/access", { getStudioAccess });
  stub("../google/profile-youtube-credentials", { readProfileYoutubeConnection: async () => null });
  stub("../web/fetch-public-page", { fetchPublicPage: async (url: string) => {
    pages.push(url);
    return { finalUrl: url, description: "Local description" };
  } });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    metadata.push(url);
    assert.equal(url, "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(canonical));
    return Response.json({ title: "Local video", author_name: "Local channel" });
  });
  stub("../studio/library-summary", { enqueueLibrarySummary: async (location: string, id: string) => {
    summaries.push([location, id]);
    return { summaryStatus: "pending" };
  } });
  const { importStudioLibrary } = await import("../studio/library-import");
  const { studioDb } = await import("../studio/studio-db");
  const { replaceSourceNotes } = await import("../studio/source-note-service");

  function signIn(app: StudioAccess["app"], locationId: string) {
    session.host = app === "estio" ? "estio.co" : "substo.com";
    session.userId = "user_local";
    active = { app, locationId, userId: session.userId, locationName: locationId, role: "ADMIN" };
  }
  function edit(location: string, id: string, notes: string, version: number) {
    return replaceSourceNotes({
      hasAccess: async l => !!await getStudioAccess(l),
      getSource: async (l, r) => (await db.$queryRaw<Array<{
        kind: string; title: string; version: number; archived: boolean; payload: Record<string, unknown>;
      }>>`SELECT kind,title,version::int,archived,payload FROM studio.studio_records
          WHERE location_id=${l} AND id=${r}::uuid`)[0] ?? null,
      save: (l, r, draft, expected) => studioDb.call("studio_save_record", {
        p_location_id: l, p_record_id: r, p_kind: draft.kind, p_title: draft.title,
        p_payload_patch: draft.payload, p_expected_version: expected, p_clerk_user_id: session.userId,
      }),
      isConflict: () => false,
    }, location, id, notes, version);
  }
  return { db, session, signIn, edit, metadata, pages, summaries, importStudioLibrary };
}
