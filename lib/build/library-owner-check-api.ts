import { z } from "zod";
import type { OwnerBriefingPreview } from "./briefing-preview-api";
import type { OwnerOverview } from "./product-overview-api";
import { libraryCheck, matchesLibraryRule, type LibraryCheck } from "./library-check-api";

// Existing callers use strict shapes. Only a client that requests the paired
// observation can receive an envelope, and it can still read older responses.
export const libraryReadHeader = "x-dearbuild-library-read";
export type OwnerRead = OwnerOverview | OwnerBriefingPreview;
export type CheckedRead<T extends OwnerRead> = { guidance:T; check?:LibraryCheck };
const sample = z.object({
  feature:z.literal("pilot-20261220-studio-source-import"),
  revision:z.number().int().positive(), check:libraryCheck,
}).strict();
const response = z.object({guidance:z.unknown(),sample}).strict();

type Rule = OwnerOverview["scopes"][number]["accepted"][number];
export function checkedRule(unit:Rule, check:LibraryCheck) {
  return unit.feedbackCitation.app===check.scope && matchesLibraryRule(check,{
    app:unit.citation.app, kind:unit.kind, decision:unit.citation, feedback:unit.feedbackCitation,
  });
}

export function pairedRule(read:OwnerRead, observation:z.infer<typeof sample>) {
  if (read.status!=="found" && read.status!=="advisory") return;
  const {subject,scopes}=read;
  const {feature,revision,check}=observation;
  if (subject.kind!=="feature" || subject.id!==feature || subject.revision!==revision ||
      subject.app!==check.edition || scopes.some(s=>s.omitted) ||
      Object.values(check.criteria).every(v=>v==="unspecified")) return;
  const matches=scopes.flatMap(s=>s.accepted).filter(unit=>checkedRule(unit,check));
  if (matches.length===1) return matches[0];
}

export function readWithLibraryCheck<T extends OwnerRead>(schema:{parse:(input:unknown)=>T}, input:unknown):CheckedRead<T> {
  const result=response.safeParse(input);
  if (!result.success) return {guidance:schema.parse(input)};
  const guidance=schema.parse(result.data.guidance);
  if (!pairedRule(guidance,result.data.sample)) throw Error("Library check does not match the approved decision");
  return {guidance,check:result.data.sample.check};
}
