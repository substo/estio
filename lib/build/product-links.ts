import { z } from "zod";
import { id, productName } from "./contract";
import type { ProductMap } from "./features";

export type ProductTarget = { kind: "job" | "subject"; id: string };
export type ProductFragment = ProductTarget | { kind: "legacy"; id: string };
export type ProductLinkResult = ProductTarget | { kind: "display"; id: string } | { kind: "unknown" | "review" };

// Generated page/job keys can include an entire 120-character record ID.
// Split processes append a file ID. Never widen the permanent ID grammar.
export const displayKey = z.string().max(512).regex(/^(?:area|process|page|job|tech):[a-zA-Z0-9._:-]*$/);

export function productHash(target: ProductTarget) {
  if (target.kind !== "job" && target.kind !== "subject") throw new Error("Invalid product target");
  return `#!${target.kind}/${id.parse(target.id)}`;
}

/** Pass location.hash unchanged. Decode exactly once. A valid raw ID cannot start with '!'. */
export function parseProductHash(hash: string): ProductFragment | null {
  if (!hash.startsWith("#") || hash.length > 1 + 3 * 512) return null;
  let key: string;
  try { key = decodeURIComponent(hash.slice(1)); } catch { return null; }
  for (const kind of ["job", "subject"] as const) {
    const prefix = `!${kind}/`;
    if (!key.startsWith(prefix)) continue;
    const value = key.slice(prefix.length);
    return id.safeParse(value).success ? { kind, id: value } : null;
  }
  return id.safeParse(key).success || displayKey.safeParse(key).success ? { kind: "legacy", id: key } : null;
}

const app = z.enum(["estio", "substo"]);
const hash = z.string().transform((value, ctx) => {
  const fragment = parseProductHash(value);
  if (fragment) return fragment;
  ctx.addIssue({ code: "custom", message: "Invalid product fragment" });
  return z.NEVER;
});
export const productLinkQuery = z.union([
  z.object({ app, hash }).strict(),
  z.object({ app, alias: z.string().max(160).pipe(productName) }).strict(),
]);
export type ProductLinkQuery = z.input<typeof productLinkQuery>;

/** Check the complete, unfiltered map before using a raw display key. This
 * can veto a destination, never authorize one. byId alone collapses duplicates. */
export function productDisplayKey(map: ProductMap, key: string) {
  if (map.byJob.has(key)) return "conflict";
  const exact = map.features.filter(entry => entry.id === key);
  // A formerly unique process may have split. The old key is still occupied.
  if (/^process:[^:]*$/.test(key) && map.features.some(entry =>
    entry.kind === "process" && !entry.nodeId && entry.id.startsWith(key + ":"))) return "conflict";
  if (exact.length > 1) return "conflict";
  return exact.length ? "present" : "absent";
}
