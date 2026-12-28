import { ownerFeedbackEnabled } from "@/lib/build/owner-filing-access";
import { guidanceAvailable } from "@/lib/build/review-guidance-runtime";
import { reviewDocument } from "@/app/(main)/_review/document";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDearBuildAdminContext } from "@/lib/build/access";
import { atlasEnabled, pageFeaturesEnabled, libraryLinksEnabled, pilotSetupEnabled, productRulesEnabled } from "@/lib/build/pilot/setup-gate";
import BuildWorkspace from "./workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "DearBuild" }, robots: { index: false, follow: false } };

export default async function DearBuildPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await getDearBuildAdminContext();
  if (!actor) notFound();
  const guidance = await guidanceAvailable(actor) ? {authority:"owner" as const} : undefined;
  const entry = await reviewDocument({ path: "/dearbuild", searchParams: await searchParams });
  return <BuildWorkspace libraryFeedback={ownerFeedbackEnabled()} pageFeatures={pageFeaturesEnabled()} guidance={guidance} atlas={atlasEnabled()} pilotSetup={pilotSetupEnabled()} libraryLinks={libraryLinksEnabled()} productRules={productRulesEnabled()}>{entry}</BuildWorkspace>;
}
