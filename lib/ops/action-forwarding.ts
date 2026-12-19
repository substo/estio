import type { IncomingMessage, ServerResponse } from "node:http";

// Next forwards a Server Action to the page that owns it. A routing mismatch
// can otherwise keep allocating local HTTP requests until headers time out.
// A marker can only refuse work. It never grants access or bypasses Clerk.
const hop = "x-estio-action-hop";
export const maxForwardedActions = 32;

export function createForwardingGuard() {
  let active = 0;
  let loops = 0;
  let busy = 0;
  return {
    observe(request: IncomingMessage, response: ServerResponse) {
      if (request.method !== "POST" || !request.headers["x-action-forwarded"] || !request.headers["next-action"]) return false;
      if (request.headers[hop] !== undefined) {
        request.headers[hop] = "loop";
        loops++;
      } else if (active >= maxForwardedActions) {
        request.headers[hop] = "busy";
        busy++;
      } else {
        request.headers[hop] = "first";
        active++;
        response.once("close", () => { active--; });
      }
      return true;
    },
    sample() {
      const counts = { active, loops, busy };
      loops = busy = 0;
      return counts;
    },
  };
}

export function forwardingRejection(method: string, headers: Headers) {
  if (method !== "POST" || !headers.has("x-action-forwarded") || !headers.has("next-action")) return null;
  switch (headers.get(hop)) {
    case "loop": return 508;
    case "busy": return 503;
    default: return null;
  }
}
