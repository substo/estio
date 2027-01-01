import { z } from "zod";
import { libraryAreas, libraryDraftLabels, type LibraryTargetKey } from "./library-draft";
import { isPlacementKey } from "./library-pin-resolution";
import { isLibraryReviewEventId, isLibraryReviewProse, type LibraryReviewSelection } from "./review-note";

export const feedbackPath = "/api/build/library-feedback";
const target = z.custom<LibraryTargetKey>(key => typeof key === "string" && Object.hasOwn(libraryDraftLabels, key));
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const base = z.object({ page: digest, target }).strict();
export const feedbackOffer = z.object({
  name: z.string().min(1).max(160), fingerprint: digest, verified: z.boolean(),
  differentRelease: z.literal(true).optional(),
}).strict().nullable();
// No page content is collected. Reject common accidental pastes in both
// free-text fields before transmission and again when parsing the request.
export function privateFeedbackText(value: string) {
  const text=value.normalize("NFKC").replace(/\p{Cf}/gu,"");
  return isLibraryReviewProse(value) &&
    !/(?:\S@\S|:\/\/|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|\b(?:user|org|sess)_[\da-z]{10,})/i.test(text) &&
    !/(?:\bbearer\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_|eyJ[\w-]+\.)[\w-]{8,}|-----BEGIN .*PRIVATE KEY)/i.test(text) &&
    !/(?:\b(?:api[_ -]?key|authorization|cookie|secret|password|token|(?:customer|location|contact|user)[_ -]?id)\s*[:=]|<\/?[a-z][^>]*>)/i.test(text);
}
const prose=z.string().refine(privateFeedbackText);
export const feedbackDraft = base.extend({
  eventId: z.string().refine(isLibraryReviewEventId), viewport: z.enum(["narrow","wide"]),
  comment: prose, goal: prose.optional(),
  filing: digest.nullable(),
});
export const feedbackIntent = z.object({ expires: z.number().int().safe(), proof: digest }).strict();
export const feedbackRequest = z.discriminatedUnion("action", [
  base.pick({page:true}).extend({ action: z.literal("inspect") }),
  feedbackDraft.extend({ action: z.literal("prepare") }),
  feedbackDraft.extend({ action: z.literal("save"), intent: feedbackIntent }),
]);
export type FeedbackRequest = z.infer<typeof feedbackRequest>;
export type FeedbackDraft = z.infer<typeof feedbackDraft>;
export type FeedbackOffer = z.infer<typeof feedbackOffer>;

export function feedbackSelection(target: LibraryTargetKey, viewportClass: FeedbackDraft["viewport"]): LibraryReviewSelection {
  const page = { routeTemplate: "/studio/library", viewportClass } as const;
  if (isPlacementKey(target)) return { kind: "element", placement: {
    ...page, key: target, version: 1, position: { x: 0.5, y: 0.5 },
  }};
  if (target === "studio.library") return { ...page, kind: "page" };
  const index = Object.keys(libraryAreas).indexOf(target);
  const x = index % 3, y = Math.floor(index / 3);
  const edge = (n: number) => Math.round(n * 1000 / 3);
  return { ...page, kind: "region", frame: "library-root-v1",
    bounds: { left: edge(x), right: edge(x+1), top: edge(y), bottom: edge(y+1) } };
}

// Only exact grid presets have a navigation label. Do not round a legacy
// free-form selection to a nearby tile or put coordinates in a link.
export function feedbackArea(selection: Extract<LibraryReviewSelection,{kind:"region"}>) {
  return (Object.keys(libraryAreas) as (keyof typeof libraryAreas)[]).find(key=>{
    const preset=feedbackSelection(key,selection.viewportClass);
    return preset.kind==="region" && (["left","right","top","bottom"] as const)
      .every(edge=>preset.bounds[edge]===selection.bounds[edge]);
  });
}
