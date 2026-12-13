import assert from "node:assert/strict";
import { test } from "node:test";
import { ARTWORK_LUMINANCE, artworkColors, artworkFor, contrastRatio, hslLuminance, type ArtworkFamily, type ArtworkMode, type ArtworkSpec } from "./knowledge-artwork";

const ids = Array.from({ length: 120 }, (_, index) => `72627b67-3bb2-4298-ba88-${String(index).padStart(12, "0")}`);

/** Reads "hsl(214 62% 40.1%)" back into numbers, so the test checks the CSS the page really gets. */
function luminanceOf(css: string) {
  const match = /^hsl\((\d+) (\d+)% ([\d.]+)%\)$/.exec(css);
  assert.ok(match, `unexpected colour ${css}`);
  return hslLuminance(Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100);
}

test("the same subject always gets the same shape", () => {
  for (const seed of ["Estio", ids[0], "Real estate in Cyprus"]) {
    assert.deepEqual(artworkFor(seed), artworkFor(seed));
    assert.equal(JSON.stringify(artworkFor(seed)), JSON.stringify(artworkFor(seed)));
  }
});

test("three example seeds give three visibly different shapes", () => {
  const specs = ["Estio", "Real estate in Cyprus", "Competitor pricing"].map(artworkFor);
  assert.equal(new Set(specs.map(spec => JSON.stringify(spec.shapes))).size, 3);
  assert.equal(new Set(specs.map(spec => spec.hue)).size, 3);
});

test("many subjects give different shapes, spread over every family and the colour wheel", () => {
  const specs = ids.map(artworkFor);
  assert.equal(new Set(specs.map(spec => JSON.stringify([spec.shapes, spec.hue]))).size, ids.length);
  const families = new Set<ArtworkFamily>(specs.map(spec => spec.family));
  assert.deepEqual([...families].sort(), ["arches", "orbit", "pillars", "stack"]);
  assert.ok(new Set(specs.map(spec => Math.floor(spec.hue / 30))).size >= 10);
  // Two subjects rarely look alike even in colour: no hue holds more than a sixth of them.
  const byHue = new Map<number, number>();
  for (const spec of specs) byHue.set(Math.floor(spec.hue / 30), (byHue.get(Math.floor(spec.hue / 30)) ?? 0) + 1);
  assert.ok(Math.max(...byHue.values()) <= ids.length / 6);
});

test("every shape stays inside the 200 x 150 tile", () => {
  for (const spec of ids.map(artworkFor)) for (const shape of spec.shapes) {
    const [left, right] = shape.kind === "slab" || shape.kind === "arch" || shape.kind === "cylinder" ? [shape.x, shape.x + shape.w]
      : [shape.x - shape.r * (shape.kind === "ring" ? 1.62 : 1), shape.x + shape.r * (shape.kind === "ring" ? 1.62 : 1)];
    assert.ok(left >= 0 && right <= 200, `${spec.family} ${JSON.stringify(shape)}`);
    const top = shape.kind === "arch" ? shape.base - shape.h : shape.kind === "cylinder" ? shape.base - shape.h - shape.w * 0.17 : shape.kind === "slab" ? shape.y - 12 : shape.y - shape.r;
    assert.ok(top >= 0, `${spec.family} top ${JSON.stringify(shape)}`);
  }
});

test("shapes keep their contrast against the tile in light and dark mode, for every hue", () => {
  const checkMode = (spec: Pick<ArtworkSpec, "hue" | "colors">, mode: ArtworkMode) => {
    const colors = spec.colors[mode];
    const cardLuminance = colors.card.map(luminanceOf);
    for (const tones of [colors.a, colors.b]) {
      const face = luminanceOf(tones.face), side = luminanceOf(tones.side), hi = luminanceOf(tones.hi);
      for (const card of cardLuminance) {
        assert.ok(contrastRatio(face, card) >= 1.9, `${mode} face on card ${spec.hue}`);
        assert.ok(contrastRatio(side, card) >= (mode === "light" ? 2.2 : 1.6), `${mode} side on card ${spec.hue}`);
        assert.ok(contrastRatio(hi, card) >= 1.35, `${mode} highlight on card ${spec.hue}`);
      }
      // The lit face reads against its own shaded side, so the shape keeps its depth.
      assert.ok(contrastRatio(face, side) >= 1.25, `${mode} face on side ${spec.hue}`);
    }
  };
  for (const spec of [...ids.map(artworkFor), ...Array.from({ length: 360 }, (_, hue) => ({ hue, colors: artworkColors(hue, (hue + 40) % 360, 0.55 + (hue % 24) / 100) }))]) {
    checkMode(spec, "light");
    checkMode(spec, "dark");
  }
});

test("the luminance targets keep light cards pale and dark cards dark", () => {
  assert.ok(ARTWORK_LUMINANCE.light.card.every(value => value > 0.8));
  assert.ok(ARTWORK_LUMINANCE.dark.card.every(value => value < 0.05));
});
