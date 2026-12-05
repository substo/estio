import React from "react";import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
(globalThis as { React?: typeof React }).React = React;
const load = async () => ({
  ...await import("../../app/(main)/studio/(tenant)/knowledge/reading-bullet"),
});

test("bold labels and sub-bullets render, and everything else is escaped", async () => {
  const { ReadingBulletText } = await load();
  const html = renderToStaticMarkup(<ReadingBulletText text={"**Keep is instant:** <img src=x> applies.\n- Sub one.\n- Sub **two**"} />);
  assert.match(html, /<strong>Keep is instant:<\/strong>/);
  assert.equal((html.match(/<li/g) ?? []).length, 2);
  assert.ok(!html.includes("<img"));
});
test("bold state carries across parts of a diff", async () => {
  const { boldText } = await load();
  const state = { bold: false };
  const html = renderToStaticMarkup(<p>{boldText("• **Old ", state)}{boldText("name", state)}{boldText(":** text", state)}</p>);
  assert.match(html, /<strong>Old <\/strong>/);
  assert.match(html, /<strong>name<\/strong>/);
  assert.ok(!html.includes("**"));
});
