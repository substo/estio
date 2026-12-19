import { NextResponse, type NextRequest } from "next/server";
import { reviewNavigation } from "@/lib/auth/review-navigation";

// The body is a public commitment. Never treat a request header as its source.
// In the app, preserve the complete Clerk override list on continuation.
export default async function middleware(req: NextRequest) {
  const h = new Headers(req.headers);
  const marker = "x-fixture-form";
  const supplied = h.has(marker);
  h.delete(marker);
  if (!supplied && req.method === "POST" && req.nextUrl.pathname === "/studio/library" &&
      !req.nextUrl.search && h.get("origin") === "https://estio.co" &&
      h.get("content-type") === "text/plain" && h.get("content-length") === "73" &&
      reviewNavigation("/studio/library", h)) {
    const match = /^review=([a-f0-9]{64})\r\n$/.exec(await req.clone().text());
    if (match) h.set(marker, match[1]);
  }
  return NextResponse.next({ request: { headers: h } });
}
