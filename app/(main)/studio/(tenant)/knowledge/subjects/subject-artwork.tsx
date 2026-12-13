import type { CSSProperties } from "react";
import { ARTWORK_BOX, artworkFor, artworkHash, type ArtworkShape, type ArtworkSpec, type ArtworkTone } from "@/lib/studio/knowledge-artwork";

const fill = (tone: ArtworkTone, part: "face" | "side" | "hi") => `var(--a${tone === "a" ? 1 : 2}-${part})`;

/** Both modes ship as variables. `knowledge-form.css` picks the set by the `dark` class, so the SVG itself stays one markup. */
function toneVars(spec: ArtworkSpec): CSSProperties {
  const vars: Record<string, string> = {};
  for (const mode of ["light", "dark"] as const) {
    const key = mode === "light" ? "l" : "d";
    const set = spec.colors[mode];
    vars[`--a-card1-${key}`] = set.card[0];
    vars[`--a-card2-${key}`] = set.card[1];
    for (const [name, tones] of [["a1", set.a], ["a2", set.b]] as const) {
      vars[`--${name}-face-${key}`] = tones.face;
      vars[`--${name}-side-${key}`] = tones.side;
      vars[`--${name}-hi-${key}`] = tones.hi;
    }
  }
  return vars as CSSProperties;
}

function Shape({ shape, id }: { shape: ArtworkShape; id: string }) {
  switch (shape.kind) {
    case "slab": {
      const { x, y, w, h, rot, depth, tone } = shape;
      const radius = Math.min(h / 2, 11);
      return <g transform={`rotate(${rot} ${x + w / 2} ${y + h / 2})`}>
        <rect x={x} y={y + depth} width={w} height={h} rx={radius} fill={fill(tone, "side")} />
        <rect x={x} y={y} width={w} height={h} rx={radius} fill={fill(tone, "face")} />
        <rect x={x + 5} y={y + 3} width={w - 10} height={h * 0.34} rx={h * 0.17} fill={fill(tone, "hi")} opacity="0.55" />
      </g>;
    }
    case "arch": {
      const { x, base, w, h, depth, tone } = shape;
      const r = w / 2;
      const outer = (dx: number, dy: number) => `M${x + dx} ${base + dy}V${base - h + r + dy}A${r} ${r} 0 0 1 ${x + w + dx} ${base - h + r + dy}V${base + dy}Z`;
      const inner = (dx: number, dy: number) => {
        const iw = w * 0.46, ix = x + (w - iw) / 2 + dx, ir = iw / 2, top = base - h * 0.62 + dy;
        return `M${ix} ${base + dy}V${top + ir}A${ir} ${ir} 0 0 1 ${ix + iw} ${top + ir}V${base + dy}Z`;
      };
      return <g>
        <path d={`${outer(depth * 0.7, depth * 0.4)} ${inner(depth * 0.7, depth * 0.4)}`} fillRule="evenodd" fill={fill(tone, "side")} />
        <path d={`${outer(0, 0)} ${inner(0, 0)}`} fillRule="evenodd" fill={fill(tone, "face")} />
        <path d={`M${x + 5} ${base - h + r + 3}A${r - 5} ${r - 5} 0 0 1 ${x + w - 5} ${base - h + r + 3}`} fill="none" stroke={fill(tone, "hi")} strokeWidth="5" strokeLinecap="round" opacity="0.6" />
      </g>;
    }
    case "cylinder": {
      const { x, base, w, h, tone } = shape;
      const rx = w / 2, ry = w * 0.17, top = base - h;
      return <g>
        <path d={`M${x} ${top}V${base}A${rx} ${ry} 0 0 0 ${x + w} ${base}V${top}Z`} fill={`url(#${id}-cyl-${tone})`} />
        <ellipse cx={x + rx} cy={top} rx={rx} ry={ry} fill={fill(tone, "hi")} />
        <ellipse cx={x + rx} cy={top} rx={rx * 0.62} ry={ry * 0.58} fill={fill(tone, "face")} opacity="0.38" />
      </g>;
    }
    case "sphere": {
      const { x, y, r, tone } = shape;
      return <circle cx={x} cy={y} r={r} fill={`url(#${id}-ball-${tone})`} />;
    }
    case "ring": {
      const { x, y, r, rot, tone } = shape;
      const rx = r * 1.62, ry = r * 0.5;
      // The ring wraps the sphere: the back half is drawn first (here), the sphere covers it, and the front half is drawn after.
      return <g transform={`rotate(${rot} ${x} ${y})`}>
        <path d={`M${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}`} fill="none" stroke={fill(tone, "side")} strokeWidth="7" strokeLinecap="round" />
      </g>;
    }
  }
}

function RingFront({ shape }: { shape: Extract<ArtworkShape, { kind: "ring" }> }) {
  const { x, y, r, rot, tone } = shape;
  const rx = r * 1.62, ry = r * 0.5;
  return <g transform={`rotate(${rot} ${x} ${y})`}>
    <path d={`M${x - rx} ${y}A${rx} ${ry} 0 0 0 ${x + rx} ${y}`} fill="none" stroke={fill(tone, "face")} strokeWidth="7" strokeLinecap="round" />
    <path d={`M${x - rx * 0.7} ${y + ry * 0.7}A${rx} ${ry} 0 0 0 ${x + rx * 0.2} ${y + ry * 0.99}`} fill="none" stroke={fill(tone, "hi")} strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
  </g>;
}

/**
 * The generated artwork of one subject: a soft 3D shape on a pale tinted tile. It is decoration only (`aria-hidden`).
 * `size` "header" is the subject page slot; "card" is the home card. Colours follow the `dark` class; motion stops under reduced motion.
 */
export function SubjectArtwork({ seed, size = "header" }: { seed: string; size?: "header" | "card" }) {
  const spec = artworkFor(seed);
  const id = `art-${artworkHash(seed)}`;
  const tonesUsed = [...new Set(spec.shapes.map(shape => shape.tone))];
  return <div className="kf-art" data-size={size} data-family={spec.family} aria-hidden="true" style={toneVars(spec)}>
    <svg viewBox={`0 0 ${ARTWORK_BOX.width} ${ARTWORK_BOX.height}`} preserveAspectRatio={size === "card" ? "xMaxYMax meet" : "xMidYMid meet"} focusable="false">
      <defs>
        {tonesUsed.map(tone => <g key={tone}>
          <linearGradient id={`${id}-cyl-${tone}`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={fill(tone, "side")} /><stop offset="0.38" stopColor={fill(tone, "face")} /><stop offset="0.58" stopColor={fill(tone, "hi")} />
            <stop offset="1" stopColor={fill(tone, "side")} />
          </linearGradient>
          <radialGradient id={`${id}-ball-${tone}`} cx="0.35" cy="0.3" r="0.8">
            <stop offset="0" stopColor={fill(tone, "hi")} /><stop offset="0.55" stopColor={fill(tone, "face")} /><stop offset="1" stopColor={fill(tone, "side")} />
          </radialGradient>
        </g>)}
      </defs>
      <ellipse cx="100" cy="132" rx="68" ry="8" className="kf-art-shadow" />
      {spec.shapes.map((shape, index) => <Shape key={index} shape={shape} id={id} />)}
      {spec.shapes.map((shape, index) => shape.kind === "ring" ? <RingFront key={`front-${index}`} shape={shape} /> : null)}
    </svg>
  </div>;
}
