import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { colourTokens, motionTokens, radiusTokens, shadowTokens, spaceTokens, typeScale } from "./tokens";
import { contrast, hexToHsl, toHex } from "./colour";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8").replace(/\/\*[^]*?\*\//g, "");
const block = (selector: RegExp) => { const m = css.match(new RegExp(selector.source + String.raw`\s*\{([^}]*)\}`)); assert.ok(m, `block ${selector}`); return m![1]; };
const declared = (body: string) => Object.fromEntries([...body.matchAll(/(--form-[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const light = declared(block(/:root,\s*\.form-light/)), dark = declared(block(/\.dark,\s*\.form-dark/));
const derived = declared(block(/:root,\s*\.dark,\s*\.form-light,\s*\.form-dark/));
const base = declared(block(/(?<![,\w-]\s*):root(?!,)/));

test("every listed colour token has a light and a dark value (or is derived per theme)", () => {
  for (const { name } of colourTokens.flatMap(g => g.tokens)) {
    if (derived[name]) continue;
    assert.ok(light[name], `${name} light`);
    assert.ok(dark[name], `${name} dark`);
  }
  assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort(), "light and dark declare the same tokens");
});

test("the shadcn HSL triplets match their hex values in both themes", () => {
  for (const values of [light, dark]) {
    for (const [name, triplet] of Object.entries(values).filter(([n]) => n.endsWith("-hsl"))) {
      const hex = values[name.replace(/-hsl$/, "")];
      assert.ok(hex, `${name} has a hex partner`);
      const [h, s, l] = triplet.split(/\s+/).map(parseFloat), [eh, es, el] = hexToHsl(hex);
      assert.ok(Math.abs(s - es) < 0.6 && Math.abs(l - el) < 0.6 && (es < 1 || Math.abs(h - eh) < 1.5), `${name}: ${triplet} vs ${hex}`);
    }
  }
});

test("type, space, radius, shadow and motion tokens exist", () => {
  for (const name of [...typeScale.map(t => t.name), ...spaceTokens, ...radiusTokens.map(t => t.name), ...motionTokens.map(t => t.name)]) assert.ok(base[name], name);
  for (const { name } of shadowTokens) assert.ok(light[name] && dark[name], name);
});

test("reduced motion zeroes every duration, distance and press scale, by media query and by class", () => {
  const media = declared(block(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root/));
  const klass = declared(block(/\.form-reduce-motion/));
  for (const values of [media, klass]) {
    for (const name of Object.keys(base).filter(n => n.startsWith("--form-duration"))) assert.equal(values[name], "0s", name);
    assert.equal(values["--form-press-scale"], "1"); assert.equal(values["--form-lift"], "0px"); assert.equal(values["--form-travel"], "0px");
  }
});

test("tokens load no fonts or files and leave the app-wide colour scheme alone", () => {
  assert.doesNotMatch(css, /@font-face|@import|url\(|googleapis|data:/);
  assert.doesNotMatch(block(/:root,\s*\.form-light/), /color-scheme/);
  assert.doesNotMatch(block(/\.dark,\s*\.form-dark/), /color-scheme/);
});

test("ink and muted text keep readable contrast on the canvas and soft fills", () => {
  for (const raw of [light, dark]) {
    const v = Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, toHex(x)]));
    assert.ok(contrast(v["--form-ink"], v["--form-canvas"]) >= 7);
    assert.ok(contrast(v["--form-muted"], v["--form-canvas"]) >= 4.5);
    assert.ok(contrast(v["--form-muted"], v["--form-soft"]) >= 4.5);
    assert.ok(contrast(v["--form-accent"], v["--form-canvas"]) >= 4.5);
  }
});

test("toHex reads what browsers return for computed colours", () => {
  assert.equal(toHex("rgb(16, 17, 20)"), "#101114");
  assert.equal(toHex("rgba(0, 0, 0, 0.5)"), "#000000 · 50%");
  assert.equal(toHex("color(srgb 1 1 1)"), "#ffffff");
  assert.equal(toHex("#FFF"), "#ffffff");
  assert.equal(toHex("transparent"), "transparent");
});
