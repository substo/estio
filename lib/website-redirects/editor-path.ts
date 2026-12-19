import type { RedirectRealm } from "./policy";

export function normalizeEditorSlug(slug: string) {
  return slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export function editorUrlChange(
  kind: "page" | "post",
  realm: RedirectRealm,
  previous: { slug: string; published: boolean } | null,
  next: { slug: string; published: boolean },
) {
  if (!previous?.published || !next.published || !next.slug || previous.slug === next.slug) return null;
  const prefix = kind === "post" ? "/blog/" : "/";
  // Substo's homepage keeps serving "/" even if its custom content moves.
  if (kind === "page" && realm === "substo" && previous.slug === "home") return null;
  const source = prefix + previous.slug;
  const destination = kind === "page" && realm === "substo" && next.slug === "home" ? "/" : prefix + next.slug;
  return { source, destination, consent: JSON.stringify([source, destination]) };
}
