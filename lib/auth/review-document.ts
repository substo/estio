import { type NextRequest, NextResponse } from "next/server";
import { reviewEnabled } from "./dearbuild-review-http";
import { documentHeader, reviewNavigation } from "./review-navigation";

// Only a trusted adapter that has checked the ORIGINAL request may attach
// this own data property. Stock Next strips query and Flight information.
// Neither a wire header nor a normalized NextURL can supply this evidence.
const original = Symbol.for("estio.verified-document.v1");
const overrides = "x-middleware-override-headers";
const marker = "x-middleware-request-" + documentHeader;

export function initialReviewDocument(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if ((path !== "/dearbuild" && path !== "/studio/library") || !reviewEnabled() ||
      req.method !== "GET" || req.url !== "https://estio.co" + path || req.nextUrl.href !== req.url ||
      Object.getOwnPropertyDescriptor(req, original)?.value !== "GET " + req.url ||
      !reviewNavigation(path, req.headers)) return null;
  for (const name of req.headers.keys()) {
    const key = name.replace(/[^a-z0-9]/g, "");
    if (key === "xestioinitialdocument" || key.startsWith("xclerk") || key.startsWith("xnext")) return null;
  }
  return path;
}

// Next replaces the complete request header set when overrides are present.
// Retain Clerk's exact list (including its signed auth fields) and change only
// the private request marker. Never set the marker as a response header.
export function finishReviewDocument(req: NextRequest, response: Response, candidate: string | null) {
  const h = response.headers;
  const rewrite = h.get("x-middleware-rewrite");
  if (response.status !== 200 || h.has("location") || (rewrite === null && h.get("x-middleware-next") !== "1")) return;
  if (req.headers.get("host") === "estio.co" && (req.nextUrl.pathname === "/dearbuild" || req.nextUrl.pathname === "/studio/library")) {
    h.set("Cache-Control", "private, no-store");
  }
  const admit = candidate && (rewrite === null || rewrite === req.url);
  if (!admit && !req.headers.has(documentHeader) && !h.has(marker)) return;

  if (!h.has(overrides)) {
    const copy = NextResponse.next({ request: { headers: req.headers } });
    copy.headers.forEach((value, name) => {
      if (name.startsWith("x-middleware-request-") || name === overrides) h.set(name, value);
    });
  }
  const names = (h.get(overrides) ?? "").split(",").filter(name => name.trim().toLowerCase() !== documentHeader);
  h.delete(marker);
  if (admit) {
    names.push(documentHeader);
    h.set(marker, candidate);
  }
  h.set(overrides, names.join(","));
}
