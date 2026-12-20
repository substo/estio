import { z } from "zod";

export const publicationEdition = z.enum(["estio", "substo"]);
export type PublicationEdition = z.infer<typeof publicationEdition>;

// Only the confirmed display name is free text. Withhold technical labels
// rather than rewriting the observed name or using an alias.
export const publicationName = z.string().min(1).max(160).refine(name =>
  name === name.trim() && !/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(name) &&
  !/(?:\b(?:app|components|lib)\/|dearbuild-v1:|[a-f0-9]{24,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/i.test(name));

const evidence = z.object({
  source: z.enum(["page", "dependency"]),
  link: z.enum(["owner-described", "verified-link"]),
}).strict();
const observedFeature = z.object({
  name: publicationName,
  revision: z.number().int().positive().max(2147483647),
  evidence: z.array(evidence).min(1).max(4).refine(items =>
    new Set(items.map(item => item.source + item.link)).size === items.length),
}).strict();
export type ObservedFeature = z.infer<typeof observedFeature>;

const gap = z.enum(["trace-limit", "uncertain-imports", "stylesheet", "no-page-path", "page-unknown",
  "link-unknown", "link-limit", "ambiguous", "no-edition-link"]);
export type PublicationGap = z.infer<typeof gap>;
const observation = z.object({
  observedAt: z.string().datetime({ precision: 6 }),
  gaps: z.array(gap).max(gap.options.length).refine(items => new Set(items).size === items.length),
}).strict();

const scope = {
  edition: publicationEdition, deployment: z.literal("unknown"), behavior: z.literal("unknown"),
  linksAtPublication: z.literal("unknown"), ownerIntent: z.literal("unassessed"),
};
const comparison = z.object({
  ...scope, status: z.enum(["possible-impact", "incomplete", "no-source-change"]),
  earlier: observation, later: observation,
  // At most 64 page paths per observation. Equal names can belong to distinct features.
  features: z.array(z.object({
    earlier: observedFeature.nullable(), later: observedFeature.nullable(),
  }).strict().refine(row => !!row.earlier || !!row.later)).max(128),
}).strict().refine(({ status, earlier, later, features }) => {
  if (earlier.observedAt >= later.observedAt) return false;
  const incomplete = earlier.gaps.length > 0 || later.gaps.length > 0;
  if (incomplete) return status === "incomplete";
  return status === (features.length ? "possible-impact" : "no-source-change");
});

const summary = z.union([z.object({ ...scope, status: z.literal("missing-comparison") }).strict(), comparison]);
export type PublicationSummary = z.infer<typeof summary>;

export function publicationSummaryFor(edition: PublicationEdition) {
  return summary.refine(value => value.edition === edition);
}
