import { auth } from "@clerk/nextjs/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { getRuntimeBuildId } from "@/lib/runtime/build-id";

export const dynamic = "force-dynamic";

// Same-origin comparison for the signed-in shell only. Do not expose release
// metadata, health or the Estio version endpoint to the Substo realm.
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store, no-transform" };
  const host = resolveHostBrand(request.headers.get("host"), getHostBrandConfig());
  if (host === "tenant") return new Response(null, { status: 404, headers });
  if (!(await auth()).userId) return new Response(null, { status: 401, headers });

  const baseline = request.headers.get("x-app-build");
  if (!baseline || !/^[A-Za-z0-9_-]{1,128}$/.test(baseline)) {
    return new Response(null, { status: 400, headers });
  }
  const build = await getRuntimeBuildId();
  const published = await readFile(join(process.cwd(), ".next", "estio-published"), "utf8").catch(() => "");
  if (!build || !/^[a-f0-9]{40}$/.test(published.trim()) || published.trim() !== process.env.ESTIO_WEB_REVISION) {
    return new Response(null, { status: 204, headers });
  }
  return Response.json({ update: build !== baseline }, { headers });
}
