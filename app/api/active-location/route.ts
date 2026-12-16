import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { APP_URL } from "@/lib/app-config";
import db from "@/lib/db";
import { isAllowedRequestOrigin } from "@/lib/auth/request-origin-policy";
import {
  ACTIVE_LOCATION_COOKIE,
  ACTIVE_LOCATION_COOKIE_OPTIONS,
  validateActiveLocationSelection,
} from "@/lib/auth/active-location";

function safeReturnTo(value: unknown): string {
  const candidate = typeof value === "string" ? value : "";
  return candidate === "/admin" || candidate.startsWith("/admin/") ? candidate : "/admin";
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!isAllowedRequestOrigin({
    origin,
    requestOrigin: request.nextUrl.origin,
    appUrl: APP_URL,
    host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  })) {
    return NextResponse.json({ ok: false, error: "Invalid request origin." }, { status: 403 });
  }

  const isJson = request.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await request.json() : Object.fromEntries(await request.formData());
  const locationId = typeof body.locationId === "string" ? body.locationId : "";
  const returnTo = safeReturnTo(body.returnTo);
  const resolution = await validateActiveLocationSelection(locationId);

  const location = resolution.location;
  if (resolution.status !== "authorized" || !location || location.id !== locationId) {
    const status = resolution.status === "unauthenticated" ? 401 : 403;
    return isJson
      ? NextResponse.json({ ok: false, error: "You do not have access to that location." }, { status })
      : NextResponse.redirect(new URL(`/select-location?error=access`, request.url), 303);
  }

  // A platform administrator opening a Location they are not a member of is recorded.
  if (location.access === "platform" && resolution.user) {
    await db.platformLocationAccessAudit.create({ data: { actorUserId: resolution.user.id, locationId: location.id } });
  }

  revalidatePath("/admin", "layout");
  const response = isJson
    ? NextResponse.json({ ok: true })
    : NextResponse.redirect(new URL(returnTo, request.url), 303);
  response.cookies.set(ACTIVE_LOCATION_COOKIE, location.id, ACTIVE_LOCATION_COOKIE_OPTIONS);
  return response;
}
