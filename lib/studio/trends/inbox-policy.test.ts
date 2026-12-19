import assert from "node:assert/strict";
import test from "node:test";
import {
  clampInboxLimit, decodeInboxCursor, encodeInboxCursor, inboxFilterParams, INBOX_SINCE_HOURS, mapLinkRefusal, mapTrendsStoreError,
  parseInboxFilters, type InboxFilters,
} from "./inbox-policy";

const ID = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";

test("filters default to new with nothing else set", () => {
  assert.deepEqual(parseInboxFilters({}), { state: "new", platform: null, q: null, since: null, topic: null, language: null, market: null });
  assert.deepEqual(parseInboxFilters(new URLSearchParams("")), parseInboxFilters({}));
});

test("filters accept the contract values and ignore everything else", () => {
  const filters = parseInboxFilters({ state: "Shortlisted", platform: "TikTok", q: "  maker   name ", since: "7d", topic: "Villas", language: "pt-BR", market: "Cyprus" });
  assert.deepEqual(filters, { state: "shortlisted", platform: "tiktok", q: "maker name", since: "7d", topic: "Villas", language: "pt-BR", market: "Cyprus" });
  for (const state of ["all", "new", "dismissed", "imported"]) assert.equal(parseInboxFilters({ state }).state, state);
  const bad = parseInboxFilters({ state: "deleted", platform: "twitter", since: "1y", language: "PT-br", topic: "x".repeat(81), market: "y".repeat(81) });
  assert.deepEqual(bad, { state: "new", platform: null, q: null, since: null, topic: null, language: null, market: null });
  assert.equal(parseInboxFilters({ language: "eng" }).language, "eng");
  assert.equal(parseInboxFilters({ language: "en-us" }).language, null);
});

test("creator search is cut to 80 characters and control characters are removed", () => {
  assert.equal(parseInboxFilters({ q: "a".repeat(200) }).q?.length, 80);
  assert.equal(parseInboxFilters({ q: "a\u0000b\nc" }).q, "a b c");
  assert.equal(parseInboxFilters({ q: "   " }).q, null);
});

test("an array value uses its first entry and params round trip without defaults", () => {
  assert.equal(parseInboxFilters({ platform: ["instagram", "tiktok"] }).platform, "instagram");
  const filters: InboxFilters = { state: "all", platform: "youtube", q: "a b", since: "24h", topic: "t", language: "en", market: "m" };
  assert.deepEqual(parseInboxFilters(inboxFilterParams(filters)), filters);
  assert.equal(inboxFilterParams(parseInboxFilters({})).toString(), "");
  assert.deepEqual(INBOX_SINCE_HOURS, { "24h": 24, "7d": 168, "30d": 720 });
});

test("limit clamps to 1..50 with default 24", () => {
  assert.equal(clampInboxLimit(undefined), 24);
  assert.equal(clampInboxLimit("abc"), 24);
  assert.equal(clampInboxLimit(""), 24);
  assert.equal(clampInboxLimit("-5"), 24);
  assert.equal(clampInboxLimit(0), 1);
  assert.equal(clampInboxLimit("1"), 1);
  assert.equal(clampInboxLimit("30"), 30);
  assert.equal(clampInboxLimit(500), 50);
  assert.equal(clampInboxLimit("999999"), 50);
  assert.equal(clampInboxLimit(7.9), 7);
  assert.equal(clampInboxLimit(Number.NaN), 24);
});

test("cursors keep the exact timestamp text, microseconds included", () => {
  for (const t of ["2026-12-18 10:11:12.123456+00", "2026-12-18T10:11:12.1+02:00", "2026-12-18 10:11:12+0100", "2026-12-18 10:11:12.123456Z"]) {
    const decoded = decodeInboxCursor(encodeInboxCursor({ t, id: ID }));
    assert.deepEqual(decoded, { t, id: ID });
  }
  assert.match(encodeInboxCursor({ t: "2026-12-18 10:11:12.123456+00", id: ID }), /^[A-Za-z0-9_-]+$/);
});

test("anything else is not a cursor and means the first page", () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const good = { t: "2026-12-18 10:11:12.123456+00", id: ID };
  for (const bad of [
    undefined, null, 5, "", "not base64 !!", "a".repeat(300), Buffer.from("not json").toString("base64url"),
    encode(null), encode([1, 2]), encode({ t: good.t }), encode({ id: ID }), encode({ ...good, extra: 1 }),
    encode({ t: "yesterday", id: ID }), encode({ t: "2026-12-18", id: ID }), encode({ t: good.t, id: "not-a-uuid" }),
    encode({ t: "2026-12-18 10:11:12.1234567+00", id: ID }), encode({ t: "2026-12-18 10:11:12'; drop table x;--", id: ID }),
    encode({ t: 5, id: ID }),
  ]) assert.equal(decodeInboxCursor(bad), null, String(bad));
  assert.deepEqual(decodeInboxCursor(encode(good)), good);
});

test("database codes map to plain failures", () => {
  const code = (value: string) => Object.assign(new Error("db text must not leak"), { code: value });
  assert.deepEqual(mapTrendsStoreError(code("40001"), "decide"), { status: 409, code: "conflict", message: "A teammate changed this. The latest state is shown." });
  assert.equal(mapTrendsStoreError(code("55000"), "submit").status, 403);
  assert.equal(mapTrendsStoreError(code("55000"), "submit").code, "trends_disabled");
  assert.equal(mapTrendsStoreError(code("42501"), "settings").code, "admin_required");
  assert.equal(mapTrendsStoreError(code("42501"), "decide").code, "not_member");
  assert.equal(mapTrendsStoreError(code("P0002"), "import").status, 404);
  assert.equal(mapTrendsStoreError(code("23505"), "submit").code, "request_key_reused");
  assert.equal(mapTrendsStoreError(code("22023"), "submit").status, 400);
  assert.equal(mapTrendsStoreError({ meta: { code: "40001" } }, "decide").status, 409);
  for (const unknown of [new Error("SELECT secret FROM x"), code("XX000"), null, undefined, "boom"]) {
    const mapped = mapTrendsStoreError(unknown, "read");
    assert.deepEqual(mapped, { status: 503, code: "unavailable", message: "Trends could not finish this request. Try again later." });
  }
});

test("link refusals explain the phase 1 reasons and policy denials", () => {
  for (const reason of ["invalid_url", "unsupported_platform", "not_a_post_or_profile"]) {
    const mapped = mapLinkRefusal(reason);
    assert.equal(mapped.status, 400); assert.equal(mapped.code, "invalid_link"); assert.equal(mapped.linkReason, reason);
    assert.ok(mapped.message.length > 20 && !/_/.test(mapped.message));
  }
  assert.equal(mapLinkRefusal("feature_disabled").code, "trends_disabled");
  assert.equal(mapLinkRefusal("not_member").status, 403);
  assert.equal(mapLinkRefusal("cross_app").code, "not_member");
  assert.equal(mapLinkRefusal("invalid_request").status, 503);
  assert.equal(mapLinkRefusal("capability_blocked").code, "not_permitted");
  assert.equal(mapLinkRefusal("something_new").code, "not_permitted");
});
