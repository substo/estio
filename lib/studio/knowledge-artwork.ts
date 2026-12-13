/**
 * Generated subject artwork (Knowledge v2, slice 1.7d). Every subject gets one abstract shape that is drawn in code from its ID.
 * The same ID always gives the same shape. No image files, no AI call, no cost.
 *
 * `artworkFor` is pure: it returns plain data (a family, shapes in a 200 x 150 box and two tone sets). The renderer
 * (`subject-artwork.tsx`) draws it as SVG. Tones come from a target luminance, so the contrast against the tile is true
 * by construction in light and dark mode, for every hue.
 */

export const ARTWORK_BOX = { width: 200, height: 150 } as const;

export type ArtworkFamily = "stack" | "arches" | "pillars" | "orbit";
/** Which of the two tone sets a shape uses. */
export type ArtworkTone = "a" | "b";

export type ArtworkShape =
  | { kind: "slab"; x: number; y: number; w: number; h: number; rot: number; depth: number; tone: ArtworkTone }
  | { kind: "arch"; x: number; base: number; w: number; h: number; depth: number; tone: ArtworkTone }
  | { kind: "cylinder"; x: number; base: number; w: number; h: number; tone: ArtworkTone }
  | { kind: "sphere"; x: number; y: number; r: number; tone: ArtworkTone }
  | { kind: "ring"; x: number; y: number; r: number; rot: number; tone: ArtworkTone };

export type ArtworkMode = "light" | "dark";
/** CSS colours of one tone set in one mode. `face` is the lit surface, `side` the shaded depth, `hi` the soft highlight. */
export type ArtworkTones = { face: string; side: string; hi: string };
export type ArtworkColors = Record<ArtworkMode, { card: [string, string]; a: ArtworkTones; b: ArtworkTones }>;

export type ArtworkSpec = {
  seed: string;
  family: ArtworkFamily;
  hue: number;
  hue2: number;
  shapes: ArtworkShape[];
  colors: ArtworkColors;
};

// ---- Seeded random numbers ----

/** FNV-1a, 32 bit. The same text always gives the same number. */
function hashSeed(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: a small seeded generator that returns numbers in [0, 1). */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const artworkHash = (seed: string) => hashSeed(seed).toString(36);

// ---- Colour ----

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}

/** WCAG relative luminance of an HSL colour (h in degrees, s and l in 0..1). */
export function hslLuminance(h: number, s: number, l: number) {
  const [r, g, b] = hslToRgb(((h % 360) + 360) % 360, s, l).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two luminances. */
export const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The lightness at which this hue and saturation reach the target luminance. Luminance rises with lightness, so a search finds it. */
function lightnessFor(h: number, s: number, luminance: number) {
  let low = 0, high = 1;
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (hslLuminance(h, s, mid) < luminance) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

/** Luminance targets. Light faces sit well below a near-white card; dark faces sit well above a near-black card. */
export const ARTWORK_LUMINANCE = {
  light: { card: [0.93, 0.86], face: 0.36, side: 0.2, hi: 0.62 },
  dark: { card: [0.014, 0.03], face: 0.2, side: 0.09, hi: 0.36 },
} as const;

const css = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${(l * 100).toFixed(1)}%)`;

function tones(mode: ArtworkMode, hue: number, sat: number): ArtworkTones {
  const target = ARTWORK_LUMINANCE[mode];
  const at = (luminance: number, s: number) => css(hue, s, lightnessFor(hue, s, luminance));
  return { face: at(target.face, sat), side: at(target.side, sat), hi: at(target.hi, sat * 0.8) };
}

/** The two tone sets and the tile colours for a pair of hues. Exported so a test can sweep every hue. */
export function artworkColors(hue: number, hue2: number, sat: number): ArtworkColors {
  const mode = (name: ArtworkMode) => ({
    card: [0, 1].map(index => css(hue, name === "light" ? 0.55 : 0.4, lightnessFor(hue, name === "light" ? 0.55 : 0.4, ARTWORK_LUMINANCE[name].card[index]))) as [string, string],
    a: tones(name, hue, sat),
    b: tones(name, hue2, sat * 0.9),
  });
  return { light: mode("light"), dark: mode("dark") };
}

// ---- Shapes ----

const round = (value: number) => Math.round(value * 10) / 10;

type Rand = () => number;
const between = (rand: Rand, low: number, high: number) => low + rand() * (high - low);
const pick = <T,>(rand: Rand, items: readonly T[]) => items[Math.min(items.length - 1, Math.floor(rand() * items.length))];

function stack(rand: Rand): ArtworkShape[] {
  const count = 3 + Math.floor(rand() * 2);
  const shapes: ArtworkShape[] = [];
  let width = between(rand, 108, 128);
  let top = 112;
  for (let index = 0; index < count; index++) {
    const h = between(rand, 20, 27);
    const x = 100 - width / 2 + between(rand, -12, 12);
    shapes.push({ kind: "slab", x: round(x), y: round(top - h), w: round(width), h: round(h), rot: round(between(rand, -13, 13)), depth: round(between(rand, 7, 11)), tone: index % 2 ? "b" : "a" });
    top -= h * between(rand, 0.55, 0.8);
    width *= between(rand, 0.74, 0.88);
  }
  if (rand() > 0.35) shapes.push({ kind: "sphere", x: round(between(rand, 128, 160)), y: round(between(rand, 28, 52)), r: round(between(rand, 11, 17)), tone: "b" });
  return shapes;
}

function arches(rand: Rand): ArtworkShape[] {
  const count = 2 + Math.floor(rand() * 2);
  const shapes: ArtworkShape[] = [];
  const widths = Array.from({ length: count }, () => between(rand, 38, 54));
  const total = widths.reduce((sum, width) => sum + width, 0) + (count - 1) * 8;
  let x = 100 - total / 2;
  widths.forEach((w, index) => {
    shapes.push({ kind: "arch", x: round(x), base: round(between(rand, 118, 124)), w: round(w), h: round(between(rand, 64, 100)), depth: round(between(rand, 6, 10)), tone: index % 2 ? "b" : "a" });
    x += w + 8;
  });
  if (rand() > 0.3) shapes.push({ kind: "sphere", x: round(between(rand, 30, 170)), y: round(between(rand, 24, 44)), r: round(between(rand, 9, 15)), tone: pick(rand, ["a", "b"] as const) });
  return shapes;
}

function pillars(rand: Rand): ArtworkShape[] {
  const count = 3 + Math.floor(rand() * 2);
  const shapes: ArtworkShape[] = [{ kind: "slab", x: 28, y: 112, w: 144, h: 18, rot: round(between(rand, -3, 3)), depth: 8, tone: "b" }];
  const gap = 6;
  const width = between(rand, 26, 34);
  let x = 100 - (count * width + (count - 1) * gap) / 2;
  for (let index = 0; index < count; index++) {
    shapes.push({ kind: "cylinder", x: round(x), base: round(between(rand, 110, 114)), w: round(width), h: round(between(rand, 36, 82)), tone: index % 2 ? "b" : "a" });
    x += width + gap;
  }
  return shapes;
}

function orbit(rand: Rand): ArtworkShape[] {
  const r = between(rand, 28, 36);
  const x = between(rand, 84, 116);
  const y = between(rand, 66, 80);
  return [
    { kind: "slab", x: round(between(rand, 28, 52)), y: round(between(rand, 98, 108)), w: round(between(rand, 62, 84)), h: 20, rot: round(between(rand, -14, -4)), depth: 8, tone: "b" },
    { kind: "ring", x: round(x), y: round(y), r: round(r), rot: round(between(rand, -26, -10)), tone: "b" },
    { kind: "sphere", x: round(x), y: round(y), r: round(r), tone: "a" },
    { kind: "sphere", x: round(between(rand, 142, 168)), y: round(between(rand, 28, 46)), r: round(between(rand, 8, 13)), tone: "b" },
  ];
}

const builders: Record<ArtworkFamily, (rand: Rand) => ArtworkShape[]> = { stack, arches, pillars, orbit };
const families = Object.keys(builders) as ArtworkFamily[];

/** The artwork of one subject. Pass the subject ID (it stays the same when the subject is renamed). */
export function artworkFor(seed: string): ArtworkSpec {
  const rand = random(hashSeed(seed));
  const family = pick(rand, families);
  const hue = Math.floor(rand() * 360);
  const hue2 = (hue + pick(rand, [-48, -32, 28, 44, 150])) % 360;
  const sat = between(rand, 0.55, 0.78);
  return { seed, family, hue, hue2: (hue2 + 360) % 360, shapes: builders[family](rand), colors: artworkColors(hue, (hue2 + 360) % 360, sat) };
}
