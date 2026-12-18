import assert from "node:assert/strict";
import test from "node:test";
import { countsChanged, fieldPaths, hashRef, redactShape } from "./probes/redact";
import {
  FIXTURE_SECRET_NUMBERS, FIXTURE_SECRET_STRINGS, facebookManagedPages, facebookOwnPosts, facebookPublicPage, instagramDiscovery, instagramInsights,
  instagramLinkedAccounts, instagramOwnMedia, tiktokUserInfo, tiktokVideoList, youtubeChannelsMine, youtubePlaylistItems, youtubeVideos,
} from "./fixtures/platform-responses";

const ALL_FIXTURES = {
  instagramLinkedAccounts, instagramOwnMedia, instagramInsights, instagramDiscovery, facebookManagedPages, facebookOwnPosts, facebookPublicPage,
  tiktokUserInfo, tiktokVideoList, youtubeVideos, youtubeChannelsMine, youtubePlaylistItems,
};

test("redacted output contains no fixture string, id, URL fragment or number", () => {
  for (const [name, fixture] of Object.entries(ALL_FIXTURES)) {
    const text = JSON.stringify(redactShape(fixture));
    for (const secret of FIXTURE_SECRET_STRINGS) assert.ok(!text.includes(secret), `${name} leaked ${secret}`);
    for (const number of FIXTURE_SECRET_NUMBERS) assert.ok(!text.includes(String(number)), `${name} leaked ${number}`);
    assert.ok(!/https?:/.test(text), `${name} leaked a URL`);
    assert.ok(!/access_token|NEXT_URL/.test(text), `${name} kept a token key`);
  }
});

test("shapes describe types, string length buckets and array sizes", () => {
  const shape = redactShape({ a: "", b: "x".repeat(10), c: "x".repeat(100), d: "x".repeat(501), e: 5, f: true, g: null, h: "https://example.test/p", i: [1, 2, 3], j: [] });
  assert.deepEqual(shape, {
    type: "object",
    fields: {
      a: { type: "string", length: "0" }, b: { type: "string", length: "1-50" }, c: { type: "string", length: "51-500" }, d: { type: "string", length: ">500" },
      e: { type: "number" }, f: { type: "boolean" }, g: { type: "null" }, h: { type: "url" },
      i: { type: "array", count: 3, item: { type: "number" } }, j: { type: "array", count: 0, item: null },
    },
  });
});

test("array items merge: a field missing from some items is marked optional, mixed types are named", () => {
  const shape = redactShape([{ id: "1", like_count: 5, x: 1 }, { id: "2", x: "s" }, { id: "3", like_count: 7, x: 2 }]);
  assert.equal(shape.type, "array");
  if (shape.type !== "array" || shape.item?.type !== "object") throw new Error("shape");
  assert.deepEqual(shape.item.optional, ["like_count"]);
  assert.deepEqual(shape.item.fields.x, { type: "mixed", of: ["number", "string"] });
  assert.deepEqual(shape.item.fields.like_count, { type: "number" });
});

test("only the first five items shape the merge, but the count is the full size", () => {
  const items = [...Array.from({ length: 5 }, () => ({ a: 1 })), { a: 1, late: 1 }];
  const shape = redactShape(items);
  if (shape.type !== "array" || shape.item?.type !== "object") throw new Error("shape");
  assert.equal(shape.count, 6);
  assert.deepEqual(Object.keys(shape.item.fields), ["a"]);
});

test("token keys are dropped and cursor values keep the key with type only", () => {
  const shape = redactShape({ access_token: "s", token: "s", refresh_token: "s", client_secret: "s", cursor: 1764000000000, paging: { cursors: { after: "QVFabc", before: "QVFdef" }, next: "https://x.test/?access_token=z" }, nextPageToken: "CAUQAA", keep: "x" });
  if (shape.type !== "object") throw new Error("shape");
  assert.deepEqual(Object.keys(shape.fields).sort(), ["cursor", "keep", "nextPageToken", "paging"]);
  assert.deepEqual(shape.fields.cursor, { type: "number" });
  assert.deepEqual(shape.fields.nextPageToken, { type: "string_cursor" });
  const text = JSON.stringify(shape);
  for (const leak of ["QVFabc", "CAUQAA", "access_token", "x.test"]) assert.ok(!text.includes(leak), leak);
});

test("keys that look like data are never emitted", () => {
  const shape = redactShape({ "17841400000000001": { a: 1 }, "john doe": 1, ok_key: 1 });
  if (shape.type !== "object") throw new Error("shape");
  assert.deepEqual(Object.keys(shape.fields).sort(), ["<redacted_key>", "ok_key"]);
});

test("deeply nested input stops at a depth limit instead of recursing forever", () => {
  let value: unknown = { leaf: 1 };
  for (let i = 0; i < 50; i++) value = { next: value };
  assert.doesNotThrow(() => JSON.stringify(redactShape(value)));
});

test("fieldPaths gives a stable set for the same shape and differs when a field disappears", () => {
  const a = fieldPaths(redactShape(instagramOwnMedia));
  const b = fieldPaths(redactShape(structuredClone(instagramOwnMedia)));
  assert.deepEqual(a, b);
  const changed = structuredClone(instagramOwnMedia);
  delete (changed.data[0] as Record<string, unknown>).caption;
  delete (changed.data[1] as Record<string, unknown>).caption;
  delete (changed.data[2] as Record<string, unknown>).caption;
  assert.notDeepEqual(fieldPaths(redactShape(changed)), a);
});

test("hashRef: 12 hex chars, stable for one salt, different across salts and values", () => {
  const a1 = hashRef("17841400000000001", "salt-one");
  assert.match(a1, /^[0-9a-f]{12}$/);
  assert.equal(hashRef("17841400000000001", "salt-one"), a1);
  assert.notEqual(hashRef("17841400000000001", "salt-two"), a1);
  assert.notEqual(hashRef("17841400000000002", "salt-one"), a1);
  assert.ok(!a1.includes("1784140"));
});

test("countsChanged reports only directions, keyed by hashed item id", () => {
  const before = { data: [
    { id: "m1", like_count: 100, comments_count: 5, caption: "text" },
    { id: "m2", like_count: 10, comments_count: 1 },
    { id: "m3", like_count: 3 },
    { id: "gone", like_count: 9 },
  ] };
  const after = { data: [
    { id: "m1", like_count: 150, comments_count: 5 },
    { id: "m2", like_count: 4 },
    { id: "m3", like_count: 3, comments_count: 2 },
    { id: "new", like_count: 1 },
  ] };
  const changes = countsChanged(before, after, "salt");
  const ref = (id: string) => hashRef(id, "salt");
  assert.deepEqual(changes[ref("m1")], { like_count: "increased", comments_count: "same" });
  assert.deepEqual(changes[ref("m2")], { like_count: "decreased", comments_count: "disappeared" });
  assert.deepEqual(changes[ref("m3")], { like_count: "same", comments_count: "appeared" });
  assert.deepEqual(changes[ref("gone")], { "(item)": "disappeared" });
  assert.deepEqual(changes[ref("new")], { "(item)": "appeared" });
  const text = JSON.stringify(changes);
  assert.ok(!/"(m1|m2|m3|new|gone)"/.test(text), "raw ids must not appear as keys");
  for (const leak of ["100", "150", "text"]) assert.ok(!text.includes(leak), leak);
});

test("countsChanged reads numeric strings (YouTube statistics) and nested items", () => {
  const before = { items: [{ id: "v1", statistics: { viewCount: "100", likeCount: "9" } }] };
  const after = { items: [{ id: "v1", statistics: { viewCount: "130", likeCount: "9" } }] };
  assert.deepEqual(countsChanged(before, after, "s")[hashRef("v1", "s")], { "statistics.viewCount": "increased", "statistics.likeCount": "same" });
});
