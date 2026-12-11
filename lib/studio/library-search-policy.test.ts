import assert from "node:assert/strict";
import test from "node:test";
import { clock, hitHref, hitLabel, readSearchRequest, searchFilters, searchHref, snippetParts, type SearchHit } from "./library-search-policy";

const hit = (over: Partial<SearchHit>): SearchHit => ({ scope: "title", atSeconds: null, slideIndex: null, snippet: "", fuzzy: false, ...over });

test("a request is read safely from the URL", () => {
  assert.deepEqual(readSearchRequest({ q: "  pricing   tiers ", in: "transcript", type: "channel", since: "30", archived: "1" }), { q: "pricing tiers", scope: "transcript", type: "channel", sinceDays: 30, archived: true });
  assert.deepEqual(readSearchRequest({ q: ["a b", "c"], in: "bogus", type: "x", since: "5" }), { q: "a b", scope: "all", type: "any", sinceDays: null, archived: false });
  assert.equal(readSearchRequest({ q: "x".repeat(500) }).q.length, 200);
});

test("where to look maps to database filters", () => {
  assert.deepEqual(searchFilters({ scope: "all", type: "any" }), { scopes: null, kinds: null });
  assert.deepEqual(searchFilters({ scope: "slides", type: "any" }), { scopes: ["slide"], kinds: null });
  assert.deepEqual(searchFilters({ scope: "details", type: "source" }), { scopes: ["title", "description", "summary"], kinds: ["reference"] });
  assert.deepEqual(searchFilters({ scope: "scripts", type: "any" }), { scopes: ["title", "description", "summary", "script"], kinds: ["content"] });
  assert.deepEqual(searchFilters({ scope: "scripts", type: "channel" }), { scopes: ["title", "description", "summary", "script"], kinds: [] });
});

test("a hit opens at the exact transcript time or slide", () => {
  const source = { recordId: "r1", kind: "reference" as const };
  assert.equal(hitHref(source, hit({ scope: "transcript", atSeconds: 70 })), "/studio/library/r1?t=70");
  assert.equal(hitHref(source, hit({ scope: "slide", atSeconds: 12, slideIndex: 3 })), "/studio/library/r1?slide=3");
  assert.equal(hitHref(source, hit({ scope: "title" })), "/studio/library/r1");
  assert.equal(hitHref({ recordId: "s1", kind: "content" }, hit({ scope: "script" })), "/studio/content/s1");
  assert.equal(hitLabel(hit({ scope: "transcript", atSeconds: 3725 })), "Transcript 1:02:05");
  assert.equal(hitLabel(hit({ scope: "slide", atSeconds: 95 })), "Slide at 1:35");
  assert.equal(clock(5), "0:05");
});

test("snippet markers become pieces, never markup", () => {
  assert.deepEqual(snippetParts("the main <b>topic</b> is pricing"), [
    { text: "the ", match: false }, { text: "main", match: true }, { text: " <b>topic</b> is ", match: false }, { text: "pricing", match: true }]);
  assert.deepEqual(snippetParts("plain"), [{ text: "plain", match: false }]);
});

test("the address keeps only what differs from the default", () => {
  assert.equal(searchHref({ q: "churn", scope: "all", type: "any", sinceDays: null, archived: false }), "/studio/library?q=churn");
  assert.equal(searchHref({ q: "churn", scope: "slides", sinceDays: 7, archived: true }), "/studio/library?q=churn&in=slides&since=7&archived=1");
});
