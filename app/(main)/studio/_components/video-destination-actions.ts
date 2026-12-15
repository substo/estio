"use server";

import { z } from "zod";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { videoDestinationConfirmation, type VideoDestinationConfirmation } from "@/lib/studio/video-destination-policy";
import { confirmVideoDestination, searchVideoDestinations, stopVideoDestination } from "@/lib/studio/video-destinations";

async function activeLocation(expected: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  if (locationId !== expected) throw new StudioCommandError("The selected workspace changed. Reload this page.", 409);
  return locationId;
}

const record = z.string().uuid();
const search = z.string().trim().max(160);

const duplicateCheck = z.object({ name: z.string().trim().min(1).max(120), parentId: record.nullable() }).strict();

export async function findVideoDestinations(location: string, query: string, sourceId: string | null,
  duplicate?: z.infer<typeof duplicateCheck>) {
  return screenActionResult(async () =>
    searchVideoDestinations(await activeLocation(location), search.parse(query), record.nullable().parse(sourceId), duplicateCheck.optional().parse(duplicate)));
}

export async function saveVideoDestination(location: string, sourceId: string, input: VideoDestinationConfirmation) {
  return screenActionResult(async () =>
    confirmVideoDestination(await activeLocation(location), record.parse(sourceId), videoDestinationConfirmation.parse(input)));
}

export async function removeVideoDestination(location: string, sourceId: string, bindingId: string) {
  return screenActionResult(async () =>
    stopVideoDestination(await activeLocation(location), record.parse(sourceId), record.parse(bindingId)));
}
