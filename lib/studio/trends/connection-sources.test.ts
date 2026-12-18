import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
import {
  connectionOwnerFromId, defaultConnectionSource, unconfiguredConnectionSource, youtubeConnectionId, youtubeProfileConnectionSource,
} from "./connection-sources";

const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

function fakeDb(rows: unknown[]) {
  const queries: { sql: string; values: unknown[] }[] = [];
  const db: StudioDb = {
    async call<T>(fn: string) { if (fn === "studio_trends_connection_shared_locations") return [] as T; throw new Error("call not expected"); },
    async rows<T>(query: Prisma.Sql) { queries.push({ sql: query.sql, values: query.values }); return rows as T[]; },
    async one() { throw new Error("one not expected"); },
  };
  return { db, queries };
}

const row = (over: Record<string, unknown> = {}) => ({ version: "ver-1", client_id: "client-1", granted_scopes: [SCOPE], connected_at: "2026-12-01T00:00:00Z", ...over });
const q = (over: Record<string, unknown> = {}) => ({ app: "estio" as const, platform: "youtube" as const, ownerUserId: "user_1", connectionId: "google_youtube:estio:user_1", ...over });

test("connectionOwnerFromId parses the youtube format and rejects the rest", () => {
  assert.deepEqual(connectionOwnerFromId("google_youtube:estio:user_1"), { app: "estio", platform: "youtube", ownerUserId: "user_1" });
  assert.deepEqual(connectionOwnerFromId("google_youtube:substo:user:with:colons"), { app: "substo", platform: "youtube", ownerUserId: "user:with:colons" });
  assert.deepEqual(connectionOwnerFromId("meta_instagram:estio:user_1"), { app: "estio", platform: "instagram", ownerUserId: "user_1" });
  assert.deepEqual(connectionOwnerFromId("meta_facebook:substo:user_1"), { app: "substo", platform: "facebook", ownerUserId: "user_1" });
  assert.deepEqual(connectionOwnerFromId("tiktok:estio:user:1"), { app: "estio", platform: "tiktok", ownerUserId: "user:1" });
  for (const bad of ["", "conn_ig_1", "google_youtube", "google_youtube:estio", "google_youtube:estio:", "google_youtube:other:u", "instagram:estio:u", "meta_threads:estio:u", "tiktok:estio:", "tiktok:estio: ", "tiktok:estio:u\u0000", null, 5, "x".repeat(300)]) {
    assert.equal(connectionOwnerFromId(bad), null, String(bad));
  }
});

test("youtube connection maps scopes, version and status, and never selects the secret", async () => {
  const { db, queries } = fakeDb([row()]);
  const c = await youtubeProfileConnectionSource(db, () => "client-1").load(q());
  assert.deepEqual(c, {
    id: "google_youtube:estio:user_1", app: "estio", platform: "youtube", ownerUserId: "user_1", accountType: "youtube_channel",
    grantedPermissions: [SCOPE], productAccess: [], status: "active", expiresAt: null, version: "ver-1", sharedLocationIds: [],
  });
  assert.equal(queries.length, 1);
  assert.ok(!queries[0].sql.includes("refresh_cipher"));
  assert.ok(queries[0].sql.includes("studio.platform_google_youtube_connections"));
  assert.deepEqual(queries[0].values, ["estio", "user_1"]);
});

test("null granted_scopes become an empty array", async () => {
  const { db } = fakeDb([row({ granted_scopes: null })]);
  assert.deepEqual((await youtubeProfileConnectionSource(db, () => "client-1").load(q()))?.grantedPermissions, []);
});

test("a different client id, or no client, needs a reconnect", async () => {
  const { db } = fakeDb([row({ client_id: "old-client" })]);
  assert.equal((await youtubeProfileConnectionSource(db, () => "client-1").load(q()))?.status, "needs_reconnect");
  assert.equal((await youtubeProfileConnectionSource(db, () => null).load(q()))?.status, "needs_reconnect");
});

test("no stored row gives null", async () => {
  const { db } = fakeDb([]);
  assert.equal(await youtubeProfileConnectionSource(db, () => "client-1").load(q()), null);
});

test("a user cannot load another user's connection by id, and no query runs", async () => {
  const { db, queries } = fakeDb([row()]);
  const source = youtubeProfileConnectionSource(db, () => "client-1");
  assert.equal(await source.load(q({ connectionId: "google_youtube:estio:user_2" })), null);
  assert.equal(await source.load(q({ connectionId: "google_youtube:substo:user_1" })), null);
  assert.equal(await source.load(q({ connectionId: "other" })), null);
  assert.equal(queries.length, 0);
});

test("the youtube source ignores other platforms", async () => {
  const { db, queries } = fakeDb([row()]);
  assert.equal(await youtubeProfileConnectionSource(db, () => "client-1").load(q({ platform: "instagram" })), null);
  assert.equal(queries.length, 0);
});

test("the provider source loads nothing from a row without the platform's account type, and never for youtube", async () => {
  const { db } = fakeDb([row()]);
  const source = defaultConnectionSource(db, () => ({ clientId: "client-1", productAccess: [] }));
  for (const platform of ["instagram", "facebook", "tiktok"] as const) {
    assert.equal(await source.load(q({ platform, connectionId: `${platform === "tiktok" ? "tiktok" : `meta_${platform}`}:estio:user_1` })), null, platform);
  }
  assert.equal(await unconfiguredConnectionSource.load(q({ platform: "instagram" })), null);
});

test("youtubeConnectionId builds the id format", () => {
  assert.equal(youtubeConnectionId("substo", "u9"), "google_youtube:substo:u9");
});
