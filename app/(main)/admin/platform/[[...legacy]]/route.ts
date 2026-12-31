import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { platformPageMoves } from "@/lib/platform/page-moves";

// The two legacy Build addresses have their own handlers.
export async function GET(request: Request) {
  const { pathname, search } = new URL(request.url);
  const target = platformPageMoves.get(pathname.replace(/\/$/, ""));
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (!target || !await getPlatformAdminContext()) return new Response(null, { status: 404, headers });
  // No fragment in Location, so the browser retains the original anchor.
  headers.set("Location", target + search);
  return new Response(null, { status: 307, headers });
}
