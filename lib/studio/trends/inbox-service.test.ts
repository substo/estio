import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { StudioAccess } from "../access";
import type { TrendsActorSource } from "./actor";
import { createTrendsAuthority } from "./authority";
import type { TrendsRole } from "./contract";
import { NOW } from "./fixtures/policy-fixtures";
import { decodeInboxCursor, DEFAULT_INBOX_FILTERS, parseInboxFilters } from "./inbox-policy";
import { createTrendsInbox } from "./inbox-service";

const LOC = "loc_a";
const ID = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const ID2 = "4f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c12";
const KEY = "03ac0352-c927-4f10-908c-1e87f4d3fa32";
const POST = "https://www.instagram.com/reel/Cabc12/?igsh=track&utm_source=x";

interface World {
  access: StudioAccess | null; role: TrendsRole | null; envOn: boolean; settings: { enabled: boolean; version: number } | null; impersonating: boolean;
  calls: Array<{ fn: string; args: Record<string, unknown> }>; queries: Array<{ sql: string; values: unknown[] }>;
  rows: unknown[]; review: { state: string; version: number } | null; callError: unknown; callResult: unknown; one: (sql: string) => unknown;
}

function world(patch: Partial<World> = {}) {
  const w: World = {
    access: { app: "estio", userId: "user_m", locationId: LOC, locationName: "Estio A", role: "USER" as never },
    role: "MEMBER", envOn: true, settings: { enabled: true, version: 3 }, impersonating: false, calls: [], queries: [], rows: [],
    review: { state: "dismissed", version: 7 }, callError: null, callResult: { state: "shortlisted", version: 2 }, one: () => undefined, ...patch,
  };
  const record = (q: Prisma.Sql) => { w.queries.push({ sql: q.text, values: q.values }); return q.text; };
  const actors: TrendsActorSource = { load: async () => ({ locationApp: "estio", role: w.role }) };
  const optIn = { read: async () => ({ enabled: w.envOn && w.settings?.enabled === true }) };
  const inbox = createTrendsInbox({
    db: {
      async call(fn, args) { w.calls.push({ fn, args: args ?? {} }); if (w.callError) throw w.callError; return w.callResult as never; },
      async rows(q) { record(q); return w.rows as never; },
      async one(q) {
        const sql = record(q);
        if (sql.includes("from studio.studio_trends_settings")) return (w.settings ?? null) as never;
        if (sql.includes("from studio.studio_trends_reviews where")) return (w.review ?? null) as never;
        const custom = w.one(sql);
        if (custom !== undefined) return custom as never;
        if (sql.includes("from studio.studio_trends_contenders c")) return null as never;
        return { topics: ["Villas"], languages: ["en"], markets: [], platforms: ["instagram"] } as never;
      },
    },
    getAccess: async () => w.access,
    isImpersonating: async () => w.impersonating,
    actors,
    authority: createTrendsAuthority({ actors, connections: { load: async () => null }, optIn, now: () => NOW }),
    envOptIn: { read: async () => ({ enabled: w.envOn }) },
  });
  return { w, inbox };
}

const row = (id: string, createdAtText: string) => ({
  id, platform: "instagram", linkKind: "post", externalId: "Cabc12", canonicalUrl: "https://www.instagram.com/reel/Cabc12/", format: "reel", author: null,
  topic: null, language: null, market: null, createdAt: "2026-12-18T10:11:12.123456+00:00", createdAtText, createdBy: "Ana Admin", originCount: 2, latestOrigin: "share",
  state: "new", version: "1", decidedAt: null, decidedBy: null, dismissReason: null, sourceRecordId: null, sourceAvailable: false, sourceArchived: false, seen: false,
});

test("access: no Studio access is null; a platform admin without a membership is not a member", async () => {
  assert.equal(await world({ access: null }).inbox.getTrendsInboxAccess(LOC), null);
  const { inbox } = world({ role: null });
  const ctx = await inbox.getTrendsInboxAccess(LOC);
  assert.equal(ctx?.member, false); assert.equal(ctx?.isAdmin, false);
});

test("access: the env kill switch hides Trends and skips the settings read; the row decides the rest", async () => {
  const off = world({ envOn: false });
  const denied = await off.inbox.getTrendsInboxAccess(LOC);
  assert.deepEqual([denied?.available, denied?.enabled, denied?.settingsVersion], [false, false, 0]);
  assert.equal(off.w.queries.length, 0);
  const rowOff = await world({ settings: { enabled: false, version: 4 } }).inbox.getTrendsInboxAccess(LOC);
  assert.deepEqual([rowOff?.available, rowOff?.enabled, rowOff?.settingsVersion], [true, false, 4]);
  const noRow = await world({ settings: null }).inbox.getTrendsInboxAccess(LOC);
  assert.deepEqual([noRow?.enabled, noRow?.settingsVersion], [false, 0]);
  const admin = await world({ role: "ADMIN" }).inbox.getTrendsInboxAccess(LOC);
  assert.deepEqual([admin?.isAdmin, admin?.member, admin?.enabled, admin?.settingsVersion], [true, true, true, 3]);
  assert.deepEqual(admin?.access, { app: "estio", userId: "user_m", locationId: LOC, locationName: "Estio A", role: "USER" });
});

test("reads return typed failures, never run a query, when access, membership or the switch is missing", async () => {
  const cases: Array<[Partial<World>, number, string]> = [
    [{ access: null }, 403, "forbidden"], [{ role: null }, 403, "not_member"], [{ envOn: false }, 403, "trends_unavailable"],
    [{ settings: { enabled: false, version: 2 } }, 403, "trends_disabled"], [{ settings: null }, 403, "trends_disabled"],
  ];
  for (const [patch, status, code] of cases) {
    const { w, inbox } = world(patch);
    for (const result of [await inbox.listContenders(LOC, DEFAULT_INBOX_FILTERS, null, 24), await inbox.getContender(LOC, ID)]) {
      assert.equal(result.ok, false);
      if (!result.ok) assert.deepEqual([result.error.status, result.error.code], [status, code]);
    }
    assert.equal(w.queries.some(q => q.sql.includes("studio_trends_contenders")), false, code);
  }
});

test("list: keyset on (created_at, id) with exact timestamp text, limit + 1 rows, next cursor, facets, parameters not SQL text", async () => {
  const t1 = "2026-12-18 10:11:12.123456+00", t2 = "2026-12-18 10:11:12.123455+00", t3 = "2026-12-18 10:11:11+00";
  const { w, inbox } = world({ rows: [row(ID, t1), row(ID2, t2), row("5f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c13", t3)] });
  const filters = parseInboxFilters({ state: "all", platform: "tiktok", q: "@50%_off", since: "7d", topic: "Villas", language: "en", market: "Cyprus" });
  const cursor = "ignored-invalid-cursor";
  const result = await inbox.listContenders(LOC, filters, cursor, 2);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.items.map(item => item.id), [ID, ID2]);
  assert.equal(result.items[0].originSummary.count, 2);
  assert.deepEqual(decodeInboxCursor(result.nextCursor), { t: t2, id: ID2 });
  assert.equal("createdAtText" in result.items[0], false);
  assert.deepEqual(result.facets, { topics: ["Villas"], languages: ["en"], markets: [], platforms: ["instagram"] });
  const list = w.queries.find(q => q.sql.includes("order by c.created_at desc, c.id desc"))!;
  assert.match(list.sql, /limit \$\d+/);
  assert.ok(list.values.includes(3), "limit + 1");
  for (const value of [LOC, "tiktok", "%50\\%\\_off%", 168, "Villas", "Cyprus", "en"]) assert.ok(list.values.includes(value), String(value));
  assert.equal(list.sql.includes("tiktok") || list.sql.includes("Villas"), false, "values are bound");
  assert.equal(list.sql.includes("::timestamptz"), false, "an invalid cursor means the first page");
  assert.match(list.sql, /select count\(\*\)::int from studio\.studio_trends_origins/);
});

test("list: a valid cursor adds the keyset comparison with the exact text; the last page has no next cursor", async () => {
  const t = "2026-12-18 10:11:12.123456+00";
  const { w, inbox } = world({ rows: [row(ID, t)] });
  const cursor = Buffer.from(JSON.stringify({ t, id: ID2 })).toString("base64url");
  const result = await inbox.listContenders(LOC, DEFAULT_INBOX_FILTERS, cursor, 50);
  assert.ok(result.ok && result.nextCursor === null);
  const list = w.queries.find(q => q.sql.includes("order by c.created_at desc"))!;
  assert.match(list.sql, /\(c\.created_at, c\.id\) < \(\$\d+::timestamptz, \$\d+::uuid\)/);
  assert.ok(list.values.includes(t) && list.values.includes(ID2));
  assert.ok(list.values.includes(51));
});

test("list and detail queries never select emails", async () => {
  const { w, inbox } = world({ rows: [] });
  await inbox.listContenders(LOC, DEFAULT_INBOX_FILTERS, null, 24);
  await inbox.getContender(LOC, ID);
  for (const q of w.queries) assert.equal(/\bemail\b/i.test(q.sql), false);
  assert.ok(w.queries.some(q => q.sql.includes("strpos(n, '@')")));
});

test("detail: unknown or malformed id is 404; a found contender gets its origins and bounded events", async () => {
  const none = await world().inbox.getContender(LOC, "not-a-uuid");
  assert.ok(!none.ok && none.error.status === 404);
  const missing = await world().inbox.getContender(LOC, ID);
  assert.ok(!missing.ok && missing.error.code === "not_found");
  const { w, inbox } = world({ one: sql => (sql.includes("from studio.studio_trends_contenders c") ? row(ID, "2026-12-18 10:11:12+00") : undefined) });
  w.rows = [{ origin: "paste" }];
  const found = await inbox.getContender(LOC, ID);
  assert.ok(found.ok);
  if (found.ok) assert.deepEqual(found.contender.origins, [{ origin: "paste" }]);
  assert.ok(w.queries.some(q => q.values.includes(50)), "events limit");
});

test("submit: the destination must equal the active Location, and nothing runs otherwise", async () => {
  const { w, inbox } = world();
  const result = await inbox.submitContender(LOC, { url: POST, origin: "paste", idempotencyKey: KEY, destinationLocationId: "other_location" });
  assert.ok(!result.ok);
  if (!result.ok) assert.deepEqual([result.error.status, result.error.message], [400, "Confirm the destination"]);
  assert.equal(w.calls.length, 0);
});

test("submit: stores the clean link, the grant's evidence id and the session actor; the client cannot choose the actor", async () => {
  const { w, inbox } = world({ callResult: { contenderId: ID, created: true, state: "new", version: 1 } });
  const result = await inbox.submitContender(LOC, {
    url: POST, origin: "share", topic: " Villas ", language: "en", market: "", idempotencyKey: KEY, destinationLocationId: LOC,
    ...({ userId: "attacker", role: "ADMIN", p_user: "attacker" } as object),
  });
  assert.ok(result.ok);
  assert.equal(w.calls.length, 1);
  const { fn, args } = w.calls[0];
  assert.equal(fn, "studio_trends_submit_link");
  assert.deepEqual({ ...args, p_evidence_id: typeof args.p_evidence_id }, {
    p_location_id: LOC, p_app: "estio", p_user: "user_m", p_request_key: KEY, p_origin: "share", p_platform: "instagram", p_link_kind: "post",
    p_external_id: "Cabc12", p_canonical_url: "https://www.instagram.com/reel/Cabc12/", p_submitted_url: "https://www.instagram.com/reel/Cabc12/",
    p_format: "reel", p_author: null, p_evidence_id: "string", p_topic: "Villas", p_language: "en", p_market: null,
  });
  assert.ok((args.p_evidence_id as string).length > 0);
  assert.equal(JSON.stringify(args).includes("igsh"), false);
});

test("submit: bad links, denied authority and bad details never reach the database", async () => {
  const bad = async (patch: Partial<World>, url: unknown, extra: object = {}) => {
    const { w, inbox } = world(patch);
    const result = await inbox.submitContender(LOC, { url, origin: "paste", idempotencyKey: KEY, destinationLocationId: LOC, ...extra });
    assert.equal(w.calls.length, 0);
    assert.ok(!result.ok);
    return result.ok ? null : result.error;
  };
  assert.deepEqual([(await bad({}, "https://example.com/x"))?.code, (await bad({}, "https://example.com/x"))?.linkReason], ["invalid_link", "unsupported_platform"]);
  assert.equal((await bad({}, "not a url"))?.linkReason, "invalid_url");
  assert.equal((await bad({}, { toString: () => POST }))?.linkReason, "invalid_url");
  assert.equal((await bad({}, "https://www.instagram.com/explore/"))?.linkReason, "not_a_post_or_profile");
  assert.equal((await bad({ role: null }, POST))?.code, "not_member");
  assert.equal((await bad({ envOn: false }, POST))?.code, "trends_unavailable");
  assert.equal((await bad({ settings: { enabled: false, version: 1 } }, POST))?.code, "trends_disabled");
  assert.equal((await bad({}, POST, { language: "EN" }))?.code, "invalid_request");
  assert.equal((await bad({}, POST, { topic: "x".repeat(81) }))?.code, "invalid_request");
  assert.equal((await bad({}, POST, { idempotencyKey: "nope" }))?.code, "invalid_request");
});

test("writes are refused in an impersonation session and for non-members", async () => {
  const { w, inbox } = world({ impersonating: true, role: "ADMIN" });
  const results = [
    await inbox.submitContender(LOC, { url: POST, origin: "paste", idempotencyKey: KEY, destinationLocationId: LOC }),
    await inbox.decideContender(LOC, ID, { action: "dismiss", expectedVersion: 1 }),
    await inbox.importContenderLink(LOC, ID, { expectedVersion: 1 }),
    await inbox.markContendersSeen(LOC, [ID]),
    await inbox.setTrendsEnabled(LOC, { enabled: false, expectedVersion: 3 }),
  ];
  for (const result of results) assert.ok(!result.ok && result.error.status === 403);
  assert.equal(w.calls.length, 0);
  const nonMember = world({ role: null });
  assert.ok(!(await nonMember.inbox.decideContender(LOC, ID, { action: "dismiss", expectedVersion: 1 })).ok);
  assert.equal(nonMember.w.calls.length, 0);
});

test("decide passes the session actor and returns state, version and the fresh item", async () => {
  const { w, inbox } = world({ one: sql => (sql.includes("from studio.studio_trends_contenders c") ? { ...row(ID, "2026-12-18 10:11:12+00"), state: "shortlisted", version: "2" } : undefined) });
  const result = await inbox.decideContender(LOC, ID, { action: "shortlist", expectedVersion: 1, reason: null });
  assert.ok(result.ok);
  if (result.ok) { assert.deepEqual([result.state, result.version, result.item?.review.state, result.item?.review.version], ["shortlisted", 2, "shortlisted", 2]); }
  assert.deepEqual(w.calls[0], { fn: "studio_trends_decide", args: { p_location_id: LOC, p_app: "estio", p_user: "user_m", p_contender_id: ID, p_action: "shortlist", p_expected_version: 1, p_reason: null } });
  assert.ok(!(await inbox.decideContender(LOC, "bad", { action: "shortlist", expectedVersion: 1 })).ok);
});

test("a version conflict returns 409 with the current state read from the table", async () => {
  const { w, inbox } = world({ callError: Object.assign(new Error("x"), { code: "40001" }), review: { state: "dismissed", version: 7 } });
  for (const result of [await inbox.decideContender(LOC, ID, { action: "shortlist", expectedVersion: 1 }), await inbox.importContenderLink(LOC, ID, { expectedVersion: 1 })]) {
    assert.ok(!result.ok);
    if (!result.ok) assert.deepEqual(result.error, { status: 409, code: "conflict", message: "A teammate changed this. The latest state is shown.", current: { state: "dismissed", version: 7 } });
  }
  assert.equal(w.calls.length, 2);
});

test("a database failure while saving is a plain 503 without database text", async () => {
  const { inbox } = world({ callError: new Error("connection to postgres://user:pw@host refused") });
  const result = await inbox.decideContender(LOC, ID, { action: "dismiss", expectedVersion: 1, reason: "other" });
  assert.ok(!result.ok);
  if (!result.ok) { assert.equal(result.error.status, 503); assert.equal(JSON.stringify(result.error).includes("postgres"), false); }
});

test("import passes the expected version and returns the source", async () => {
  const { w, inbox } = world({ callResult: { recordId: ID2, reused: false, state: "imported", version: 5 } });
  const result = await inbox.importContenderLink(LOC, ID, { expectedVersion: 4 });
  assert.ok(result.ok);
  if (result.ok) assert.deepEqual([result.recordId, result.reused, result.state, result.version], [ID2, false, "imported", 5]);
  assert.deepEqual(w.calls[0].args, { p_location_id: LOC, p_app: "estio", p_user: "user_m", p_contender_id: ID, p_expected_version: 4 });
});

test("seen: at most 100 unique ids, all uuids; an empty list makes no call", async () => {
  const { w, inbox } = world({ callResult: 2 });
  assert.deepEqual(await inbox.markContendersSeen(LOC, [ID, ID.toUpperCase(), ID2]), { ok: true, marked: 2 });
  assert.deepEqual(w.calls[0].args.p_contender_ids, [ID, ID2]);
  assert.deepEqual(await inbox.markContendersSeen(LOC, []), { ok: true, marked: 0 });
  assert.equal(w.calls.length, 1);
  const many = Array.from({ length: 101 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
  assert.ok(!(await inbox.markContendersSeen(LOC, many)).ok);
  assert.ok(!(await inbox.markContendersSeen(LOC, [ID, "nope"])).ok);
  assert.equal(w.calls.length, 1);
});

test("settings: admins only; turning on needs the kill switch; a conflict returns the current switch", async () => {
  const member = world({ role: "MEMBER" });
  const refused = await member.inbox.setTrendsEnabled(LOC, { enabled: true, expectedVersion: 3 });
  assert.ok(!refused.ok && refused.error.code === "admin_required");
  const killed = world({ role: "ADMIN", envOn: false });
  const on = await killed.inbox.setTrendsEnabled(LOC, { enabled: true, expectedVersion: 0 });
  assert.ok(!on.ok && on.error.code === "trends_unavailable");
  assert.equal(killed.w.calls.length, 0);
  const off = await killed.inbox.setTrendsEnabled(LOC, { enabled: false, expectedVersion: 0 });
  assert.equal(off.ok, true, "an admin can always turn it off");
  const first = world({ role: "ADMIN", settings: null, callResult: { enabled: true, version: 1 } });
  assert.deepEqual(await first.inbox.setTrendsEnabled(LOC, { enabled: true, expectedVersion: 0 }), { ok: true, enabled: true, version: 1 });
  assert.deepEqual(first.w.calls[0].args, { p_location_id: LOC, p_app: "estio", p_user: "user_m", p_enabled: true, p_expected_version: 0 });
  const conflict = world({ role: "ADMIN", callError: { code: "40001" }, settings: { enabled: true, version: 9 } });
  const result = await conflict.inbox.setTrendsEnabled(LOC, { enabled: false, expectedVersion: 3 });
  assert.ok(!result.ok);
  if (!result.ok) assert.deepEqual([result.error.status, result.error.current], [409, { enabled: true, version: 9 }]);
});
