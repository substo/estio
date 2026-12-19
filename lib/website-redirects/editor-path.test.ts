import assert from "node:assert/strict";
import test from "node:test";
import { editorUrlChange, normalizeEditorSlug } from "./editor-path";

test("the checkbox uses canonical page and post paths and hides for drafts or unchanged addresses", () => {
  const previous = { slug: "old-title", published: true };
  const next = { slug: normalizeEditorSlug(" New Title! "), published: true };
  for (const kind of ["page", "post"] as const) {
    const prefix = kind === "page" ? "/" : "/blog/";
    const source = prefix + "old-title";
    const destination = prefix + "new-title";
    assert.deepEqual(editorUrlChange(kind, "estio", previous, next), {
      source, destination, consent: JSON.stringify([source, destination]),
    });
    assert.equal(editorUrlChange(kind, "estio", previous, previous), null);
    assert.equal(editorUrlChange(kind, "estio", previous, { ...next, published: false }), null);
    assert.equal(editorUrlChange(kind, "estio", { ...previous, published: false }, next), null);
    assert.equal(editorUrlChange(kind, "estio", null, next), null);
  }
});

test("Substo uses the canonical homepage and leaves the root available", () => {
  const home = { slug: "home", published: true };
  const page = { slug: "about", published: true };
  assert.equal(editorUrlChange("page", "substo", page, home)?.destination, "/");
  assert.equal(editorUrlChange("page", "substo", home, page), null);
  assert.equal(editorUrlChange("page", "estio", home, page)?.source, "/home");
  assert.equal(editorUrlChange("post", "substo", home, page)?.source, "/blog/home");
});
