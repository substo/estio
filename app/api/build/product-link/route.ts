import { getHostOrigin } from "@/lib/auth/host-brand";
import { sameOrigin } from "@/lib/build/contract";
import { requestParams } from "@/lib/build/http";
import { InvalidProductLink, readProductLink } from "@/lib/build/product-links.server";
import { BuildForbidden, getAdminProject, ownerMode, withOwnerLookup } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const limit = 4096;

async function readQuery(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (requestParams(request).size || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) throw new InvalidProductLink();
  const reader = request.body?.getReader();
  if (!reader) throw new InvalidProductLink();
  const bytes = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (size + part.value.length > limit) {
      await reader.cancel();
      throw new InvalidProductLink();
    }
    bytes.set(part.value, size);
    size += part.value.length;
  }
  if (length !== null && size !== Number(length)) throw new InvalidProductLink();
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
}

export async function POST(request: Request) {
  try {
    if (ownerMode() !== "normal") {
      return await withOwnerLookup(request, "POST", async (actor, check) => {
        let input: unknown;
        try { input = await readQuery(request); }
        catch { throw new InvalidProductLink(); }
        await check();
        return Response.json(await readProductLink(actor, input), { headers });
      });
    }
    // POST protects the selector from URL logs. Issue only read authority.
    const actor = await getAdminProject();
    const origin = getHostOrigin(request.headers.get("host"));
    const site = request.headers.get("sec-fetch-site");
    if (!actor || request.method !== "POST" || !origin || request.headers.get("origin") !== origin ||
        (site !== null && site !== "same-origin") || !sameOrigin(request)) throw new BuildForbidden();
    let input: unknown;
    try { input = await readQuery(request); }
    catch { throw new InvalidProductLink(); }
    return Response.json(await readProductLink(actor, input), { headers });
  } catch (error) {
    if (error instanceof BuildForbidden) return Response.json({ error: "Forbidden" }, { status: 403, headers });
    if (error instanceof InvalidProductLink) return Response.json({ error: "Invalid product link" }, { status: 400, headers });
    return Response.json({ error: "Product link unavailable" }, { status: 503, headers });
  }
}
