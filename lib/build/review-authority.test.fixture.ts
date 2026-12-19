import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { Prisma } from "@prisma/client";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

export const origin = "https://estio.co";
export const endpoint = origin + "/api/build/review";
export const body = '{"routeTemplate":"/studio/library"}';
export const locationId = "private-location";
export const member = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','REVIEWER')`;
export const team = `INSERT INTO "UserLocationRole" VALUES ('team','private-admin','private-location','MEMBER','ASSIGNED_ONLY');
  INSERT INTO "_LocationToUser" VALUES ('private-location','private-admin')`;

// resolveActiveLocation loads a complete Location. Supply empty synthetic columns
// from the generated model so the fixture can run the actual Studio access path.
function locationColumns() {
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === "Location")!;
  const types: Record<string, string> = {
    String: "text", DateTime: "timestamp", Boolean: "boolean", AuthRealm: '"AuthRealm"', Json: "jsonb",
  };
  return model.fields.filter(f => f.kind !== "object").map(f => {
    const type = types[f.type];
    assert.ok(type);
    const fallback = f.isList ? "[] DEFAULT '{}'" : f.type === "Boolean" ? " DEFAULT false"
      : f.type === "DateTime" ? " DEFAULT now()" : f.type === "String" ? " DEFAULT ''" : "";
    return `"${f.name}" ${type}${fallback}`;
  }).join(",");
}

export async function reviewFixture(t: TestContext, bin: string) {
  const fixture = await buildTestDatabase(t, bin);
  const { sql } = fixture;
  const admin = await buildTestAdmin(t, fixture, "private-admin");
  const session = Object.assign(admin.session, { sessionId: "private-session", tokenType: "session_token", isAuthenticated: true });
  const migration = readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql", "utf8");
  const profile = migration.match(/CREATE FUNCTION studio\.platform_require_active_profile\([\s\S]+?end; \$\$;/)?.[0];
  assert.ok(profile);
  sql("-c", `
    ALTER TABLE "User" ADD COLUMN "firstName" text, ADD COLUMN "lastName" text, ADD COLUMN phone text, ADD COLUMN "timeZone" text;
    CREATE TABLE "Location" (${locationColumns()}, PRIMARY KEY (id));
    CREATE TABLE "_LocationToUser" ("A" text, "B" text, PRIMARY KEY ("A","B"));
    CREATE TABLE "UserLocationRole" (id text PRIMARY KEY, "userId" text, "locationId" text, role text, "contactAccessScope" text);
    CREATE SCHEMA studio;
    CREATE TABLE studio.platform_profile_deletions (app text, clerk_user_id text, PRIMARY KEY (app,clerk_user_id));
    ${profile}
    INSERT INTO "Location" (id,"authRealm","isPlatformMaster") VALUES
      ('private-location','estio',true),('other-location','estio',false),('foreign','substo',false);
    CREATE TABLE effects (id int PRIMARY KEY, n int);
    INSERT INTO effects VALUES (1,0);`);

  let selected = [locationId];
  let ambient = new Headers({ host: session.host });
  // buildTestAdmin restores both framework modules at test teardown.
  Object.assign(require("next/headers"), {
    headers: async () => ambient,
    cookies: async () => ({
      getAll: (name: string) => name === "active_location_id" ? selected.map(value => ({ name, value })) : [],
      get: (name: string) => name === "active_location_id" && selected.length ? { name, value: selected[0] } : undefined,
    }),
  });
  const env = "DEARBUILD_REVIEW_ENVIRONMENT";
  const original = process.env[env];
  process.env[env] = "production";
  t.after(() => { if (original === undefined) delete process.env[env]; else process.env[env] = original; });

  function request(options: { url?: string; method?: string; headers?: Record<string, string | null>; body?: BodyInit | null } = {}) {
    const headers = new Headers({ host: "estio.co", origin, "content-type": "application/json", "x-studio-tenant": locationId });
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      if (value === null) headers.delete(key); else headers.set(key, value);
    }
    ambient = new Headers(headers);
    return new Request(options.url ?? endpoint, { method: options.method ?? "POST", headers,
      body: options.body === undefined ? body : options.body, duplex: "half" } as RequestInit);
  }

  return { ...fixture, ...admin, session, request, select: (...ids: string[]) => { selected = ids; },
    ambient: () => ambient, authority: await import("./review-authority") };
}
