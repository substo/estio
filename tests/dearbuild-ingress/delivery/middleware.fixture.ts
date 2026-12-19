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
      !req.nextUrl.search && h.get("origin") === "https://estio.co" && h.get("content-type") === "text/plain") {
    const length = h.get("content-length");
    // Use the common document exclusions, then require the exact Library
    // initiator. Only the reserved form may omit the optional activation field.
    const reserved = length === "75" && reviewNavigation("/dearbuild", h) &&
      h.get("sec-fetch-site") === "same-origin" && h.get("referer") === "https://estio.co/dearbuild" &&
      (!h.has("sec-fetch-user") || h.get("sec-fetch-user") === "?1");
    if (reserved || (length === "73" && reviewNavigation("/studio/library", h))) {
      const match = /^(review|reserved)=[a-f0-9]{64}\r\n$/.exec(await req.clone().text());
      if (match && match[1] === (reserved ? "reserved" : "review")) h.set(marker, match[0].slice(0, -2));
    }
  }
  return NextResponse.next({ request: { headers: h } });
}
