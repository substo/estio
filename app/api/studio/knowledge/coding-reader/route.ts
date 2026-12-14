import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { handleKnowledgeCodingRead } from "@/lib/studio/knowledge-coding-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const app = resolveHostBrand(request.headers.get("host"), getHostBrandConfig());
  if (app === "tenant") return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return handleKnowledgeCodingRead(request, app);
}
