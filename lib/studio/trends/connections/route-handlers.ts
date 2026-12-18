/**
 * Studio Trends phase 3: request handlers for /api/studio/trends/connections. No Next.js imports, so tests inject a fake service.
 * Same guards as the phase 2 routes: Origin check, 8 KiB bound, strict zod, no-store.
 */
import { z } from "zod";
import { guardMutation, readBoundedJson, respond } from "../route-guard";
import type { ConnectionsFailure, ConnectionsService } from "./service";

const shareSchema = z.object({ connectionId: z.string().min(5).max(255), share: z.boolean() }).strict();
const respondFailure = (error: ConnectionsFailure) => respond({ error: error.message, reason: error.code }, error.status);
const unavailable = () => respond({ error: "Connections could not finish this request. Try again later.", reason: "unavailable" }, 503);

export function createConnectionsRouteHandlers(service: Pick<ConnectionsService, "list" | "setShare">) {
  const run = async (work: () => Promise<Response>): Promise<Response> => { try { return await work(); } catch { return unavailable(); } };
  return {
    list: (_request: Request, locationId: string) => run(async () => {
      const result = await service.list(locationId);
      return result.ok ? respond({ connections: result.connections }) : respondFailure(result.error);
    }),
    share: (request: Request, locationId: string) => run(async () => {
      const blocked = guardMutation(request);
      if (blocked) return blocked;
      const read = await readBoundedJson(request);
      if (!read.ok) return read.response;
      const parsed = shareSchema.safeParse(read.value);
      if (!parsed.success) return respond({ error: "Check the connection and try again.", reason: "invalid_request" }, 400);
      const result = await service.setShare(locationId, parsed.data);
      return result.ok ? respond({ shared: result.shared, changed: result.changed }) : respondFailure(result.error);
    }),
  };
}
