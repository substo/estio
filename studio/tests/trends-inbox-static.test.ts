/**
 * Studio Trends static guards for the Library Trends view.
 * The Trends branch must not list saved sources, search, enrich, refresh or poll. These checks read source text, so they
 * catch a later edit that wires one of them back in. The browser test proves the behaviour; this one keeps the structure.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const studio = "app/(main)/studio/_components";
const read = (path: string) => readFileSync(path, "utf8");
const trendsFiles = readdirSync(studio).filter(name => /^trends-.*\.(tsx|ts|css)$/.test(name) && !/\.test\./.test(name)).map(name => `${studio}/${name}`);
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

test("the Trends components exist and are scanned", () => {
  assert.ok(trendsFiles.length >= 9, trendsFiles.join(", "));
  for (const name of ["trends-view.tsx", "trends-inbox.tsx", "trends-card.tsx", "trends-detail-dialog.tsx", "trends-intake-dialog.tsx", "trends-top-picks.tsx", "trends-settings.tsx"]) {
    assert.ok(trendsFiles.includes(`${studio}/${name}`), name);
  }
});

test("the Trends branch never imports or mounts Library enrichment, refresh, search, listing or readiness", () => {
  const banned = /\b(LibraryAutoEnrich|library-auto-enrich|AutoRefresh|auto-refresh|searchStudio|library-search|listStudioLibrary|ComputerReadiness|computer-readiness|LibraryBrowse|LibraryCards|library-cards)\b/;
  for (const path of trendsFiles) assert.doesNotMatch(code(path), banned, path);
});

test("the Library page branches to Trends before it lists, searches or mounts anything else", () => {
  const page = code("app/(main)/studio/(tenant)/library/page.tsx");
  const branch = page.indexOf("isTrendsRequest(query)");
  assert.ok(branch > 0, "page branches on isTrendsRequest");
  const end = page.indexOf("\n  }", branch);
  assert.ok(end > branch, "Trends branch closes before the source views");
  assert.match(page.slice(branch, end), /return <TrendsView/);
  for (const later of ["listStudioLibrary(locationId", "searchStudio(locationId", "<LibraryBrowse", "<ComputerReadiness"]) {
    const at = page.indexOf(later);
    assert.ok(at > end, `${later} comes after the Trends branch`);
  }
  // Both views read the same switch, so a request for Trends never reaches the saved-source code.
  assert.match(code(`${studio}/trends-view.tsx`), /query\.view === "trends" \|\| hasShareParams\(query\)/);
});

test("Trends components make no background requests: no polling, timers that repeat, streams or sockets", () => {
  for (const path of trendsFiles.filter(name => /\.tsx?$/.test(name))) {
    const source = code(path);
    assert.doesNotMatch(source, /\bsetInterval\b|\bEventSource\b|\bWebSocket\b|\brequestIdleCallback\b|\bsendBeacon\b|\bBroadcastChannel\b|\bvisibilitychange\b|\bonline\b.*addEventListener/, path);
    // The only network call is the shared helper, and it is only called from event handlers and effects tied to a person's action.
    if (!path.endsWith("trends-api.ts")) assert.doesNotMatch(source, /\bfetch\(/, `${path} calls fetch directly`);
  }
  // Every inbox timeout only expires evidence, applies typed filters, or returns focus after undo.
  const inbox = code(`${studio}/trends-inbox.tsx`);
  const callbacks = [...inbox.matchAll(/window\.setTimeout\(([^\n]+)/g)].map(([, callback]) => callback);
  assert.equal(callbacks.length, 3);
  const expiry = inbox.match(/window\.setTimeout\(\(\) => \{([\s\S]*?)\n    \}, Math\.min/)?.[1];
  assert.ok(expiry);
  assert.match(expiry, /stripExpiredEvidence\(current, now\)/);
  assert.doesNotMatch(expiry, /\b(load|trendsApi|fetch)\s*\(/);
  assert.ok(callbacks.some(callback => callback.startsWith("applyTextFilters, 400)")));
  assert.match(inbox, /window\.setTimeout\(\(\) => \{\n\s*if \(!focusCard\(id\)\) heading\.current\?\.focus/);
  assert.equal((inbox.match(/window\.clearTimeout\(timer\)/g) ?? []).length, 2);
  assert.match(code(`${studio}/trends-view.tsx`), /listTrendsRecommendations\(locationId, recommendationQuery\(resultsQuery\)\)/);
  assert.match(inbox, /trendsApi<RecommendationPage>\(locationId, recommendationPath\(next, cursor\)\)/);
  assert.match(inbox, /cursor && !nextPage\.reset/);
});

test("every Trends API call carries the tenant header and bypasses caches", () => {
  const api = code(`${studio}/trends-api.ts`);
  assert.match(api, /"X-Studio-Tenant": locationId/);
  assert.match(api, /cache: "no-store"/);
});

test("the web app manifest accepts shared links into the Library", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest"));
  assert.deepEqual(manifest.share_target, { action: "/studio/library", method: "GET", params: { title: "share_title", text: "share_text", url: "share_url" } });
});

test("the Trends tab shows only when the server kill switch allows Trends for the Location", async () => {
  const { libraryViewTabs, libraryViewHref } = await import("../../app/(main)/studio/_components/library-view-tabs");
  assert.deepEqual(libraryViewTabs(false).map(tab => tab.label), ["Imported", "Watched channels"]);
  assert.deepEqual(libraryViewTabs(true).map(tab => tab.label), ["Imported", "Trends", "Watched channels"]);
  assert.equal(libraryViewHref("trends", "youtube"), "/studio/library?view=trends");
  assert.equal(libraryViewHref("sources", ""), "/studio/library?view=sources");
  assert.equal(libraryViewHref("channels", "youtube", true), "/studio/library?view=channels&archived=1&platform=youtube");
});
