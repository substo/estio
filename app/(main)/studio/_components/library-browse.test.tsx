import React from "react";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
Object.assign(globalThis, { React });
// Auto-enrichment requires Next's router; SSR closed collection layout is tested
// through the local browser harness, while disclosure trigger is pure SSR.
// Next replaces server actions with client references. The Node renderer has
// no such transform. A closed dialog must never call the destination lookup.
let LibraryAddDialog: typeof import("./library-add-dialog").LibraryAddDialog;
before(async () => {
  const action = require.resolve("./video-destination-actions");
  const previous = require.cache[action];
  require.cache[action] = { exports: {
    findVideoDestinations: () => assert.fail("Unexpected destination lookup"),
  } } as NodeModule;
  try {
    ({ LibraryAddDialog } = await import("./library-add-dialog"));
  } finally {
    if (previous) require.cache[action] = previous;
    else delete require.cache[action];
  }
});

test("add source is initially a compact action, with no automatically opened form", () => {
  const html = renderToStaticMarkup(<LibraryAddDialog locationId="test" />);
  assert.doesNotMatch(html, /data-dearbuild-placement/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /data-state="closed"/);
  assert.ok(html.includes("Add source"));
  assert.ok(!html.includes("<form"));
  assert.ok(!html.includes("<input"));
});
test("empty-state disclosure is user initiated with a distinct call to action", () => {
  const html = renderToStaticMarkup(<LibraryAddDialog locationId="test" empty />);
  assert.doesNotMatch(html, /data-dearbuild-placement/);
  assert.ok(html.includes("Add your first source"));
  assert.match(html, /aria-expanded="false"/);
  assert.ok(!html.includes('role="dialog"'));
});

test("Library entry points expose only their placement and version on the closed trigger", () => {
  for (const [empty, key] of [[false, "studio.library.add-source"], [true, "studio.library.add-source-empty"]] as const) {
    const html = renderToStaticMarkup(<LibraryAddDialog locationId="private-location" empty={empty} libraryPlacement={key} />);
    assert.deepEqual(html.match(/data-dearbuild-[^=]+="[^"]*"/g)?.sort(), [
      'data-dearbuild-placement-version="1"', `data-dearbuild-placement="${key}"`,
    ]);
    assert.doesNotMatch(html, /private-location|<form|<input/);
  }
});
