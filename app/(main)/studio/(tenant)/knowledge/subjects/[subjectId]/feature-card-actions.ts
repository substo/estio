"use server";

import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import { StudioCommandError } from "@/lib/studio/command-error";
import { cancelKnowledgeFeatureCards, decideKnowledgeFeatureCard, requestKnowledgeFeatureCard } from "@/lib/studio/knowledge-feature-cards";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams } from "@/lib/studio/route-context";

async function location(expected: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  if (locationId !== expected) throw new StudioCommandError("The selected workspace changed. Reload before continuing.", 409);
  return locationId;
}
const childId = (requestId: string, areaId: string) => {
  const hex = createHash("sha256").update(`${requestId}:${areaId}`).digest("hex");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
};

export async function buildFeatureCardAction(expectedLocationId: string, areaId: string, requestId: string) {
  return screenActionResult(async () => {
    const result = await requestKnowledgeFeatureCard(await location(expectedLocationId), areaId, requestId);
    if (result.outcome === "route_unavailable") throw new StudioCommandError("No ready Codex or Claude subscription is available on your paired Mac. Check AI settings and Computer.", 409);
    revalidatePath("/studio/knowledge", "layout"); return result;
  });
}

export async function buildAllFeatureCardsAction(expectedLocationId: string, areaIds: string[], requestId: string) {
  return screenActionResult(async () => {
    const locationId = await location(expectedLocationId);
    if (!areaIds.length || areaIds.length > 100) throw new StudioCommandError("Choose a current Knowledge map.");
    let queued = 0;
    for (const areaId of areaIds) {
      const result = await requestKnowledgeFeatureCard(locationId, areaId, childId(requestId, areaId));
      if (result.outcome === "queued" || result.outcome === "already_queued") queued++;
      if (result.outcome === "route_unavailable") break;
    }
    revalidatePath("/studio/knowledge", "layout"); return { queued };
  });
}

export async function reviewFeatureCardAction(expectedLocationId: string, input: { requestId: string; areaId: string; action: "keep" | "skip"; card?: unknown }) {
  return screenActionResult(async () => {
    const result = await decideKnowledgeFeatureCard(await location(expectedLocationId), input);
    revalidatePath("/studio/knowledge", "layout"); return result;
  });
}

export async function cancelFeatureCardsAction(expectedLocationId: string, subjectId: string) {
  return screenActionResult(async () => {
    const cancelled = await cancelKnowledgeFeatureCards(await location(expectedLocationId), subjectId);
    revalidatePath("/studio/knowledge", "layout"); return { cancelled };
  });
}
