"use server";

import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, updateCommand, type UpdateCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeUpdateCommand, screenActionResult } from "@/lib/studio/knowledge-screen-mutations";

export async function submitUpdateCommand(expectedLocationId: string, input: UpdateCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    return executeUpdateCommand(locationId, parseScreenCommand(updateCommand, input));
  });
}
