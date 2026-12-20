import "server-only";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";

/** Tenant satellites share the Estio Clerk realm. Require the first-party host as well. */
export async function getDearBuildAdminContext() {
  const host = (await headers()).get("host");
  if (resolveHostBrand(host, getHostBrandConfig()) !== "estio") return null;
  return getPlatformAdminContext();
}

/** A real HTTP redirect bypasses CRM layout resolution. Browsers inherit the original fragment. */
export async function redirectLegacyBuild(request: Request, path: "/dearbuild" | "/dearbuild/design") {
  const responseHeaders = new Headers({ "Cache-Control": "private, no-store" });
  if (!await getDearBuildAdminContext()) return new Response(null, { status: 404, headers: responseHeaders });
  responseHeaders.set("Location", path + new URL(request.url).search);
  return new Response(null, { status: 307, headers: responseHeaders });
}
