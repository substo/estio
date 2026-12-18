import { guardMutation, originBlocked, readBoundedJson, respond } from "../../route-guard";
import { deviceFailure, type DeviceDenialCode } from "../policy";
import { interactiveCommand } from "./interactive-protocol";
import type { BrowserOwner, createInteractiveBrowser } from "./interactive-session";

function denied(code: DeviceDenialCode) {
  const error = deviceFailure(code);
  return respond({ error: error.message, reason: error.code }, error.status);
}

export function createInteractiveBrowserRoute(deps: {
  authenticate(locationId: string): Promise<BrowserOwner | null>;
  browser: Pick<ReturnType<typeof createInteractiveBrowser>, "command">;
}) {
  return async (request: Request, locationId: string): Promise<Response> => {
    try {
      const blocked = guardMutation(request);
      if (blocked) return blocked;
      if (!request.headers.get("origin")?.startsWith("https://") || request.headers.get("sec-fetch-site") !== "same-origin") return originBlocked();
      const owner = await deps.authenticate(locationId);
      if (!owner || owner.locationId !== locationId) return denied("not_member");
      const body = await readBoundedJson(request, 2048);
      if (!body.ok) return body.response;
      const parsed = interactiveCommand.safeParse(body.value);
      if (!parsed.success) return denied("invalid_request");
      const result = await deps.browser.command(owner, parsed.data, request.signal);
      if (!result.ok) return denied(result.error.code);
      if (result.data instanceof Uint8Array) {
        return new Response(new Uint8Array(result.data), { headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, no-store",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Content-Type-Options": "nosniff",
        } });
      }
      return respond(result.data);
    } catch { return denied("unavailable"); }
  };
}
