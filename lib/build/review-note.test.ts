import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { normalizeLibraryPinPlacement } from "./library-pin-resolution";
import {
  normalizeLibraryReviewNote,
  prepareLibraryReviewNote,
  type LibraryReviewNoteDraft,
} from "./review-note";

const eventId = "93b50206-123d-468e-8cb1-41c563b52183";
const page = { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } as const;
const region = {
  ...page, kind: "region", frame: "library-root-v1",
  bounds: { left: 0, top: 125, right: 750, bottom: 1000 },
} as const;
const placement = {
  key: "studio.library.add-source-empty", version: 1, routeTemplate: "/studio/library",
  viewportClass: "narrow", position: { x: 0.2504, y: 0.7496 },
} as const;
const element = { kind: "element", placement } as const;
const draft = { comment: " \tKeep my notes when I add the video again.\r\n<em>Cafe\u0301 ☕ 📝</em>  ",
  goal: "\nKeep one source and preserve the original notes.\t", selection: element };
const note = { eventId, ...draft };
const scope = { eventId, comment: "Keep the Library filters visible." };
const decode = (value: unknown) => normalizeLibraryReviewNote(JSON.parse(JSON.stringify(value)));

test("decoded note keeps original Unicode and whitespace with the normalized 3.3b placement", () => {
  const parsed = decode(note);
  assert.deepEqual(parsed, { ...note, selection: { ...element, placement: normalizeLibraryPinPlacement(placement) } });
  assert.equal(parsed?.comment, draft.comment);
  assert.equal(parsed?.goal, draft.goal);
  assert.equal(decode({ ...note, comment: "😀".repeat(2000), goal: "\r\n" + "文".repeat(3998) })?.goal?.length, 4000);
});

test("page and region keep their explicit types and accept exact Library coordinates", () => {
  for (const selection of [page, region, { ...page, viewportClass: "narrow" }] as const) {
    assert.deepEqual(decode({ ...scope, selection }), { ...scope, selection });
    const prepared = prepareLibraryReviewNote({ comment: scope.comment, selection });
    assert.ok(prepared);
    assert.deepEqual(normalizeLibraryReviewNote(JSON.parse(prepared.body)), { ...scope, eventId: prepared.eventId, selection });
  }
  const selection = { ...region, bounds: { left: 999, top: 999, right: 1000, bottom: 1000 } };
  assert.deepEqual(decode({ ...scope, selection })?.selection, selection);
  assert.equal(decode({ ...scope, selection: page })?.goal, undefined);
});

test("preparation snapshots one event and body for explicit retries", () => {
  const reviewed: LibraryReviewNoteDraft = {
    ...draft, selection: { ...element, placement: { ...placement, position: { ...placement.position } } },
  };
  const prepared = prepareLibraryReviewNote(reviewed);
  assert.ok(prepared);
  const originalBody = prepared.body;
  const original = normalizeLibraryReviewNote(JSON.parse(originalBody));
  assert.deepEqual(original, { ...decode(note), eventId: prepared.eventId });

  assert.throws(() => Object.assign(prepared, { body: "edited" }), TypeError);
  assert.throws(() => Object.assign(prepared, { eventId }), TypeError);
  assert.equal(prepareLibraryReviewNote({ ...reviewed, eventId: prepared.eventId } as LibraryReviewNoteDraft), undefined);
  reviewed.comment += " Edited.";
  reviewed.goal = "Edited goal.";
  assert.equal(reviewed.selection.kind, "element");
  reviewed.selection.placement.position.x = 0.9;
  assert.equal(prepared.body, originalBody);
  assert.deepEqual(normalizeLibraryReviewNote(JSON.parse(prepared.body)), original);

  const edited = prepareLibraryReviewNote(reviewed);
  assert.ok(edited);
  assert.notEqual(edited.eventId, prepared.eventId);
  assert.notEqual(prepareLibraryReviewNote(reviewed)?.eventId, edited.eventId);
  assert.equal(normalizeLibraryReviewNote(JSON.parse(edited.body))?.comment, reviewed.comment);
});

test("decoded snapshots retain no mutable references to their input", () => {
  const input = JSON.parse(JSON.stringify({ ...scope, selection: region }));
  const parsed = normalizeLibraryReviewNote(input);
  input.comment = "Edited.";
  input.selection.bounds.left = 300;
  assert.deepEqual(parsed, { ...scope, selection: region });
});

test("rejects malformed or oversized prose and event IDs without coercion", () => {
  for (const value of ["", " \r\n\t", "x\0y", "\uD800x", "\uDC00", "😀".repeat(2000) + "x", null, 2, []]) {
    assert.equal(decode({ ...note, comment: value }), undefined);
    assert.equal(decode({ ...note, goal: value }), undefined);
  }
  for (const value of [null, 1, "", "x".repeat(121), eventId + "\n", eventId.toUpperCase(),
    eventId.replace("-468e-", "-768e-"), eventId.replace("-8cb1-", "-7cb1-")]) {
    assert.equal(decode({ ...note, eventId: value }), undefined);
  }
  assert.equal(decode({ ...draft }), undefined);
  assert.equal(decode({ ...scope, selection: element, comment: undefined }), undefined);
  assert.equal(normalizeLibraryReviewNote({ ...note, goal: undefined }), undefined);
});

test("rejects all extra fields at each level, including plausible captured data and authority claims", () => {
  for (const [field, value] of Object.entries({
    submissionId: eventId, recordId: "source-123", projectId: "pilot", userId: "reviewer", featureId: "library",
    locationId: "tenant", app: "estio", releaseId: "release", servedRevision: "head", url: "/studio/library?q=private",
    query: "private", fragment: "source", textContent: "Private title", selector: "#source", html: "<div />",
    image: "data:image/png;base64,abc", screenshot: "image.png", formValues: { q: "private" }, createdAt: "now",
  })) {
    for (const selection of [element, page, region]) {
      assert.equal(decode({ ...note, selection, [field]: value }), undefined, field);
      assert.equal(decode({ ...note, selection: { ...selection, [field]: value } }), undefined, field);
    }
    assert.equal(decode({ ...note, selection: { ...element, placement: { ...placement, [field]: value } } }), undefined, field);
    assert.equal(decode({ ...note, selection: { ...element, placement: { ...placement,
      position: { ...placement.position, [field]: value } } } }), undefined, field);
    assert.equal(decode({ ...note, selection: { ...region, bounds: { ...region.bounds, [field]: value } } }), undefined, field);
  }
  assert.equal(normalizeLibraryReviewNote(JSON.parse(JSON.stringify(note).replace(/^\{/, '{"__proto__":{},'))), undefined);
  assert.equal(normalizeLibraryReviewNote({ ...note, extra: undefined }), undefined);
});

test("rejects invalid selections without falling back to another target type", () => {
  for (const routeTemplate of ["/studio/library/", "/studio/library?", "/studio/library#pin", "/studio/library/../library",
    "/studio/trends", "/studio/%6cibrary", "https://estio.co/studio/library"]) {
    for (const selection of [{ ...page, routeTemplate }, { ...region, routeTemplate },
      { ...element, placement: { ...placement, routeTemplate } }]) {
      assert.equal(decode({ ...scope, selection }), undefined);
    }
  }
  for (const selection of [null, [], {}, "page", { ...page, viewportClass: "mobile" }, { ...region, viewportClass: 390 },
    { ...element, placement: { ...placement, viewportClass: "Narrow" } }, { ...page, kind: "reattach" },
    { ...element, status: "reattach" }, { ...element, placement: { ...placement, key: "studio.library.source-123" } },
    { ...element, placement: { ...placement, version: 2 } }, { ...element, placement: { ...placement, version: "1" } },
    { ...element, placement: { ...placement, position: { x: -0.001, y: 1 } } },
    { ...element, placement: { ...placement, position: { x: 0.5 } } },
    { ...page, kind: "element" },
    { ...page, placement }, { ...region, kind: "page" }, { ...page, kind: "region" }, { ...region, placement },
  ]) {
    assert.equal(decode({ ...scope, selection }), undefined, JSON.stringify(selection));
  }
});

test("rejects ambiguous region frames, zero area, fractional edges and coordinates outside the frame", () => {
  for (const bounds of [[], null, {}, { ...region.bounds, x: 0 }, { ...region.bounds, width: 750 },
    { ...region.bounds, left: 750 }, { ...region.bounds, left: 751 }, { ...region.bounds, bottom: 125 },
    { ...region.bounds, top: -1 }, { ...region.bounds, right: 1001 }, { ...region.bounds, left: -0 },
    { ...region.bounds, left: 0.5 }, { ...region.bounds, right: "750" }, { ...region.bounds, bottom: Infinity },
    { ...region.bounds, bottom: NaN }, { left: 0, top: 0, right: 200 },
  ]) {
    assert.equal(normalizeLibraryReviewNote({ ...scope, selection: { ...region, bounds } }), undefined);
  }
  for (const frame of [undefined, null, "viewport", "library-root-v2"]) {
    assert.equal(decode({ ...scope, selection: { ...region, frame } }), undefined);
  }
});

test("rejects accessors, inherited data, symbols and nonenumerable fields in raw objects", () => {
  let getterCalls = 0;
  const getter = () => { getterCalls++; return draft.comment; };
  const invalid = [Object.defineProperty({ ...note }, "comment", { get: getter }),
    Object.create(note), { ...note, [Symbol("field")]: null }, Object.defineProperty({ ...note }, "extra", { value: 1 }),
    { ...note, selection: Object.defineProperty({ ...element }, "kind", { get: getter }) },
    { ...note, selection: { ...region, bounds: Object.create(region.bounds) } },
    new Proxy(note, { ownKeys() { throw new Error("Unreadable input"); } }),
  ];
  for (const input of invalid) assert.equal(normalizeLibraryReviewNote(input), undefined);
  assert.equal(prepareLibraryReviewNote(Object.defineProperty({ ...draft }, "goal", { get: getter })), undefined);
  assert.equal(getterCalls, 0);
});

test("browser bundle prepares a Library note with browser crypto for server decoding", async t => {
  const bundle = await build({
    entryPoints: ["lib/build/review-note.ts"], bundle: true, minify: true, write: false,
    platform: "browser", format: "iife", globalName: "reviewNote", metafile: true,
  });
  assert.deepEqual(Object.keys(bundle.metafile?.inputs ?? {}).sort(), [
    "lib/build/library-pin-resolution.ts", "lib/build/review-note.ts",
  ]);
  assert.deepEqual(Object.values(bundle.metafile?.outputs ?? {}).flatMap(output => output.imports), []);
  t.diagnostic(`Minified browser bundle: ${bundle.outputFiles[0].contents.byteLength} bytes`);

  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const url = "https://review-note.fixture.invalid/studio/library";
  const requests: string[] = [];
  await context.route("**/*", route => {
    const request = route.request();
    requests.push(request.url());
    return request.method() === "GET" && request.resourceType() === "document" && request.url() === url
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Library review note fixture</title>",
        headers: { "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'" } })
      : route.abort();
  });
  const tab = await context.newPage();
  await tab.goto(url);
  await tab.addScriptTag({ content: bundle.outputFiles[0].text });
  const prepared = await tab.evaluate(input => {
    const { reviewNote } = globalThis as typeof globalThis & { reviewNote: typeof import("./review-note") };
    if (navigator.onLine || !isSecureContext) throw new Error("Expected a secure offline fixture");
    return reviewNote.prepareLibraryReviewNote(input);
  }, draft);
  assert.ok(prepared);
  assert.deepEqual(normalizeLibraryReviewNote(JSON.parse(prepared.body)), { ...decode(note), eventId: prepared.eventId });
  assert.deepEqual(requests, [url]);
});
