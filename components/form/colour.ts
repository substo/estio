/** Colour helpers for showing and checking token values. Pure, unit-tested in tokens.test.ts. */

/** A browser-computed colour ("rgb(…)", "rgba(…)", "color(srgb …)" or hex) as #rrggbb, with " · NN%" when translucent. */
export function toHex(value: string): string {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(v)) {
    const h = v.length === 4 ? "#" + [...v.slice(1)].map(c => c + c).join("") : v;
    return h.slice(0, 7);
  }
  let parts: number[] | null = null, alpha = 1;
  const rgb = v.match(/^rgba?\(([^)]+)\)$/);
  const srgb = v.match(/^color\(srgb ([^)]+)\)$/);
  if (rgb) {
    const p = rgb[1].split(/[\s,/]+/).filter(Boolean).map(x => x.endsWith("%") ? parseFloat(x) / 100 * 255 : parseFloat(x));
    parts = p.slice(0, 3); if (p.length > 3) alpha = rgb[1].includes("%") && p[3] > 1 ? p[3] / 255 : p[3];
  } else if (srgb) {
    const p = srgb[1].split(/[\s/]+/).filter(Boolean).map(parseFloat);
    parts = p.slice(0, 3).map(x => x * 255); if (p.length > 3) alpha = p[3];
  }
  if (!parts || parts.some(n => Number.isNaN(n))) return value.trim();
  const hex = "#" + parts.map(n => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("");
  return alpha < 1 ? `${hex} · ${Math.round(alpha * 100)}%` : hex;
}

/** "#101114" → [h, s, l] with s and l in percent, as the shadcn `--x: h s% l%` triplets use. */
export function hexToHsl(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map(c => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l * 100];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s * 100, l * 100];
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
