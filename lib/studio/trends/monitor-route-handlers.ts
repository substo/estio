import { monitorCommandSchema } from "./monitor-policy";
import type { createMonitorService, MonitorResult } from "./monitor-service";
import { guardMutation, readBoundedJson, respond, unavailable } from "./route-guard";

const answer = (result: MonitorResult<unknown>) => result.ok
  ? respond(result.data)
  : respond({ error: result.error.message, reason: result.error.code }, result.error.status);

export function createMonitorRouteHandlers(service: ReturnType<typeof createMonitorService>) {
  return {
    async list(_request: Request, locationId: string) {
      try { return answer(await service.list(locationId)); } catch { return unavailable(); }
    },
    async command(request: Request, locationId: string) {
      const blocked = guardMutation(request);
      if (blocked) return blocked;
      const body = await readBoundedJson(request);
      if (!body.ok) return body.response;
      const command = monitorCommandSchema.safeParse(body.value);
      if (!command.success) return respond({ error: "Check the monitor details and try again.", reason: "invalid_request" }, 400);
      try { return answer(await service.command(locationId, command.data)); } catch { return unavailable(); }
    },
  };
}
