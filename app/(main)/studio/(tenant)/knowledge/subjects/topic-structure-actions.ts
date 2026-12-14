"use server";

import { revalidatePath } from "next/cache";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, splitStatementPage, topicStructureDecision, topicStructureProposal, type SplitStatementPage, type TopicStructureDecision, type TopicStructureProposal } from "@/lib/studio/knowledge-screen-commands";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { decideTopicStructure, listSplitStatements, previewTopicStructure } from "@/lib/studio/knowledge-topic-structure";
import { studioRouteParams } from "@/lib/studio/route-context";

async function ownLocation(expectedLocationId: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
  return locationId;
}

export async function previewSubjectTopicChange(expectedLocationId: string, input: TopicStructureProposal) {
  return screenActionResult(async () =>
    previewTopicStructure(await ownLocation(expectedLocationId), parseScreenCommand(topicStructureProposal, input)));
}

export async function submitSubjectTopicChange(expectedLocationId: string, input: TopicStructureDecision) {
  return screenActionResult(async () => {
    const result = await decideTopicStructure(await ownLocation(expectedLocationId), parseScreenCommand(topicStructureDecision, input));
    revalidatePath("/studio/knowledge", "layout");
    return result;
  });
}

export async function loadSplitStatements(expectedLocationId: string, input: SplitStatementPage) {
  return screenActionResult(async () =>
    listSplitStatements(await ownLocation(expectedLocationId), parseScreenCommand(splitStatementPage, input)));
}
