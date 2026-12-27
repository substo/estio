import { NextResponse, type NextRequest } from "next/server";

// Only in the isolated build. No credentials or external calls.
export const createRouteMatcher = () => () => false;
export function createClerkClient(): never { throw new Error("Offline Clerk"); }
export function clerkMiddleware(callback: (auth: object, req: NextRequest) => Promise<Response>) {
  return async (req: NextRequest) => {
    const mode = req.headers.get("user-agent");
    const userId = mode === "anonymous" ? null : mode === "second" ? "second" : "clerk";
    const response = await callback(Object.assign(async () => ({ userId }), {
      protect() { if (!userId) throw new Error("Denied"); },
    }), req);
    if (!response.headers.has("x-middleware-next")) return response;
    const headers = new Headers(req.headers);
    headers.set("x-clerk-auth-status", "simulated");
    switch (req.headers.get("user-agent")) {
      case "redirect": return NextResponse.redirect(new URL("/other", req.url));
      case "changed": return NextResponse.rewrite(req.url + "?other=1");
      case "identical": return NextResponse.rewrite(req.url, { request: { headers } });
      case "remove-operation":
        headers.delete("x-dearbuild-routing");
        return NextResponse.next({ request: { headers } });
      case "replace-operation":
        headers.set("x-dearbuild-routing", headers.get("x-dearbuild-routing") === "pin-v1" ? "audit-v1" : "pin-v1");
        return NextResponse.next({ request: { headers } });
      default: return NextResponse.next({ request: { headers } });
    }
  };
}
export async function auth() {
  const h = await (await import("next/headers")).headers();
  const mode = h.get("user-agent");
  return { isAuthenticated: h.get("x-clerk-auth-status") === "simulated" && mode !== "anonymous",
    sessionStatus: "active", tokenType: "session_token", actor: mode === "acting" ? {} : null,
    userId: mode === "second" ? "second" : "clerk", sessionId: "fixture" };
}
