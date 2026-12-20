import { z } from "zod";
import { id, primaryArea, productName } from "./contract";
import type { ProductMap } from "./features";

export type ProductTarget = { kind: "job" | "subject"; id: string };
export type ProductFragment = ProductTarget | { kind: "legacy"; id: string };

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

// Omit app for the initial unfiltered view. "both" is stored scope, never a lookup edition.
const app = z.enum(["estio", "substo"]).optional();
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

// Only the title and ledger state travel with the exact ID. A revoked job is
// dropped from Product, but remains readable without a second request.
const state = z.enum([
  "proposed", "approved", "working", "stopping", "revoked", "review", "done", "failed",
  "waiting-for-capacity", "blocked-configuration", "blocked-stale-approval", "blocked-lease-expired",
  "external-working", "external-blocked", "external-review", "external-done", "external-failed",
]);
export const productLinkResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("job"), id, title: z.string().min(1).max(4000), state }).strict(),
  z.object({ kind: z.literal("subject"), id, primaryArea }).strict(),
  z.object({ kind: z.literal("display"), id: id.or(displayKey) }).strict(),
  z.object({ kind: z.literal("choose-app") }).strict(),
  z.object({ kind: z.literal("review") }).strict(),
  z.object({ kind: z.literal("unknown") }).strict(),
]);
export type ProductLinkResult = z.infer<typeof productLinkResult>;

/** Check the complete, unfiltered map before using a raw display key. This
 * can veto a destination, never authorize one. byId alone collapses duplicates. */
export function productDisplayKey(map: ProductMap, key: string) {
  if (map.byJob.has(key)) return "conflict";
  if (map.features.some(entry => entry.storyKey === key && entry.id !== key)) return "conflict";
  const exact = map.features.filter(entry => entry.id === key);
  // A formerly unique process may have split. The old key is still occupied.
  if (/^process:[^:]*$/.test(key) && map.features.some(entry =>
    entry.kind === "process" && !entry.nodeId && entry.id.startsWith(key + ":"))) return "conflict";
  if (exact.length > 1) return "conflict";
  return exact.length ? "present" : "absent";
}
