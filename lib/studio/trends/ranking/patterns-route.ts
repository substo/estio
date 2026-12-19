import { guardMutation, readBoundedJson, respond, respondFailure, unavailable } from "../route-guard";
import type { createRankingPatternService } from "./patterns-service";

export function createRankingPatternSplitHandler(service: Pick<ReturnType<typeof createRankingPatternService>, "split">) {
  return async (request: Request, locationId: string) => {
    const blocked = guardMutation(request);
    if (blocked) return blocked;
    const body = await readBoundedJson(request);
    if (!body.ok) return body.response;
    try {
      // The service validates the full command before resolving access or touching the database.
      const result = await service.split(locationId, body.value);
      return result.ok ? respond(result.data) : respondFailure(result.error);
    } catch {
      return unavailable();
    }
  };
}
