import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { revisions, type Measurement } from "./behavior-comparison.test.fixture";
import { selection } from "./new-conversation.test.fixture";
import type { StudioAccess } from "../studio/access";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

export const input = "https://youtu.be/Fixture0001";
export const canonical = "https://www.youtube.com/watch?v=Fixture0001";

const first = "d34db001-0000-4000-8000-000000000001";
export const second = "d34db001-0000-4000-8000-000000000002";
export type LibrarySubmission = (stage:"original"|"repeat"|"retry") => Promise<{
  recordId:string; idempotencyKey:string;
  browser?: Awaited<ReturnType<typeof import("../../scripts/build/library-browser").libraryBrowserStep>>;
}>;

export async function observationFixture(t: TestContext, bin: string) {
  assert.equal(process.env.NODE_ENV, "test");
  const fixture = await buildTestDatabase(t, bin);
  const { session } = await buildTestAdmin(t, fixture);
  return installStudioImports(t,fixture,session);
}

export async function installStudioImports(t: TestContext, fixture: Awaited<ReturnType<typeof buildTestDatabase>>,
  session: Awaited<ReturnType<typeof buildTestAdmin>>["session"]) {
  assert.equal(process.env.NODE_ENV, "test");
  const {db,sql}=fixture;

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
  const metadataFetch = t.mock.method(globalThis, "fetch", async (url: string) => {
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

  // No sample decision, feedback or requested outcome enters the Studio commands.
  const read = () => db.$queryRaw<Array<{
    location: string; id: string; version: number; kind: string; url: string; active: boolean;
    payload: { notes?: string; importRequestKeys: string[] };
  }>>`SELECT location_id AS location,id,version::int,kind,source_url AS url,payload,
      (deleted_at IS NULL AND NOT archived) AS active
      FROM studio.studio_records ORDER BY location_id,id`;
  async function measure(t: TestContext, app: "estio" | "substo", location: string, snapshots?:unknown[], submit?:LibrarySubmission,
      observe?: (stage:Parameters<LibrarySubmission>[0], reply:Awaited<ReturnType<LibrarySubmission>>)=>Promise<void>) {
    const tested = revisions();
    signIn(app, location);
    const others = await read();
    const local = async () => {
      const rows = await read();
      assert.deepEqual(rows.filter(r => r.location !== location), others);
      return rows.filter(r => r.location === location);
    };
    assert.deepEqual(await local(), []);
    const key = (k: string) => `${app}:user_local:${k}`;
    const add:LibrarySubmission = submit ?? (async stage => {
      const idempotencyKey = stage === "original" ? first : second;
      const { recordId } = await importStudioLibrary(location, { input, idempotencyKey });
      return {recordId,idempotencyKey};
    });
    const start = metadata.length, summaryStart = summaries.length;
    const a = await add("original");
    const created = await local();
    assert.equal(metadata.length - start, 1);
    assert.equal(created.length, 1);
    assert.equal(created[0].id, a.recordId);
    assert.ok(others.every(r => r.id !== a.recordId));
    assert.equal(created[0].kind, "reference");
    assert.equal(created[0].url, canonical);
    assert.deepEqual(created[0].payload.importRequestKeys, [key(a.idempotencyKey)]);
    assert.equal(created[0].payload.notes, undefined);

    const notes = `My notes for ${location}\nKeep this line — 02:15.`;
    assert.deepEqual(await edit(location, a.recordId, notes, created[0].version), { ok: true });
    const edited = await local();
    assert.equal(edited.length, 1);
    assert.equal(edited[0].id, a.recordId);
    assert.equal(edited[0].payload.notes, notes);

    function capture(stage:string, returned:string, request:string) {
      if (!snapshots) return;
      const readSnapshot=(...extra:string[])=>sql("-qAt","-v","edition="+app,"-v","location="+location,
        "-v","actor=user_local","-v","video_id=Fixture0001","-v","request_key="+request,
        "-v","original_id="+a.recordId,"-v","returned_id="+returned,"-v","stage="+stage,
        ...extra,"-f","scripts/build/library-snapshot.sql").toString().trim();
      const raw=readSnapshot();
      assert.ok(raw,"Missing snapshot at "+stage);
      assert.doesNotMatch(raw,/My notes|Fixture0001|user_local|d34db001/);
      assert.ok(!raw.includes(a.recordId) && !raw.includes(returned));
      for (const wrong of ["actor=wrong","location=unknown","request_key=00000000-0000-4000-8000-000000000003","video_id=Fixture0002",
        "edition="+(app==="estio"?"substo":"estio"),"returned_id=00000000-0000-4000-8000-000000000000"])
        assert.equal(readSnapshot("-v",wrong),"");
      snapshots.push(JSON.parse(raw));
    }
    await observe?.("original",a);
    capture("original",a.recordId,a.idempotencyKey);
    const b = await add("repeat");
    assert.notEqual(a.idempotencyKey,b.idempotencyKey);
    const added = await local();
    await observe?.("repeat",b);
    capture("repeat",b.recordId,b.idempotencyKey);
    const reads = metadata.length;
    assert.equal(pages.length - start, 2);
    assert.equal(summaries.length - summaryStart, 2);
    const retry = await add("retry");
    assert.equal(retry.idempotencyKey,b.idempotencyKey);
    const retried = await local();
    await observe?.("retry",retry);
    capture("retry",retry.recordId,retry.idempotencyKey);
    const original = added.find(row => row.id === a.recordId && row.active);
    const measurement: Measurement = {
      ...tested, projectId: "estio-pilot", subject: { ...selection, app }, kind: "local-studio-postgres",
      newRequest: { activeSources: added.filter(row => row.active).length, returnedOriginal: b.recordId === a.recordId },
      notesRetained: original && original.payload.notes === edited[0].payload.notes &&
        retried.find(row=>row.id===a.recordId && row.active)?.payload.notes === edited[0].payload.notes,
      sameKeyRetry: { returnedSame: retry.recordId === b.recordId, rowsUnchanged: isDeepStrictEqual(retried, added) },
    };
    t.diagnostic(JSON.stringify({
      app, location, counts: [created, edited, added, retried].map(rows => rows.length),
      versions: [created, edited, added, retried].map(rows => rows.map(r => r.version)),
      sameRecord: b.recordId === a.recordId, retrySameRecord: retry.recordId === b.recordId,
      notesRetained: added.find(r => r.id === a.recordId)?.payload.notes === notes,
      storedKeys: added.map(r => r.payload.importRequestKeys.length),
      metadataCalls: reads - start, retryMetadataCalls: metadata.length - reads,
      summaryCalls: summaries.length - summaryStart,
    }));
    // Characterize the measured local baseline. A change calls for fresh evidence, not a Product decision.
    assert.equal(added.length, 1);
    assert.equal(b.recordId, a.recordId);
    assert.equal(added[0].id, b.recordId);
    assert.equal(added[0].active, true);
    assert.equal(added[0].kind, "reference");
    assert.equal(added[0].url, canonical);
    assert.equal(added[0].payload.notes, notes);
    assert.deepEqual(added[0].payload.importRequestKeys, [key(a.idempotencyKey), key(b.idempotencyKey)]);
    assert.deepEqual([created, edited, added].map(rows => rows[0].version), [1, 2, 3]);
    assert.equal(retry.recordId, b.recordId);
    assert.deepEqual(retried, added);
    assert.deepEqual(summaries.slice(summaryStart), [a, b, retry].map(r => [location, r.recordId]));
    assert.equal(reads - start, 2);
    assert.equal(metadata.length, reads);
    assert.deepEqual(pages.slice(start), [canonical, canonical]);
    assert.deepEqual(revisions(), tested);
    return measurement;
  }
  return { db, session, signIn, summaries, importStudioLibrary, read, measure, restoreFetch:()=>metadataFetch.mock.restore() };
}
