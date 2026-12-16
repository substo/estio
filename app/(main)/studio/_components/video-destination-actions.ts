"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveTenantContext } from "@/lib/auth/tenant-context";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { videoDestinationConfirmation, type VideoDestinationConfirmation } from "@/lib/studio/video-destination-policy";
import { authorizeVideoAllowance, confirmVideoDestination, searchVideoDestinations, unlinkVideoDestination } from "@/lib/studio/video-destinations";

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
  return screenActionResult(async () => {
    const result = await confirmVideoDestination(await activeLocation(location), record.parse(sourceId), videoDestinationConfirmation.parse(input));
    revalidatePath("/studio/knowledge", "layout");
    return result;
  });
}

export async function removeVideoDestination(location: string, sourceId: string, bindingId: string, confirmationId: string) {
  return screenActionResult(async () => {
    const result = await unlinkVideoDestination(await activeLocation(location), record.parse(sourceId),
      record.parse(bindingId), record.parse(confirmationId));
    revalidatePath("/studio/knowledge", "layout");
    revalidatePath(`/studio/library/${sourceId}`);
    return result;
  });
}

export async function renewVideoAllowance(location: string, sourceId: string, bindingId: string, version: string, requestId: string) {
  return screenActionResult(async () => {
    const context = await resolveTenantContext();
    if (!context?.locationId) throw new StudioCommandError("Sign in to your authorized workspace account.", 403);
    if (context.locationId !== location) throw new StudioCommandError("The selected workspace changed. Reload this page.", 409);
    return authorizeVideoAllowance(context.locationId, record.parse(sourceId), record.parse(bindingId),
      z.string().regex(/^[a-f0-9]{64}$/).parse(version), record.parse(requestId));
  });
}
