import { z } from "zod";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "@/lib/auth/host-brand";
import { requestParams } from "@/lib/build/http";
import { ownerMemoryPage, ownerMemoryProse, ownerMemoryReceipt, ownerMemoryTarget, type OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { isOwnerMemoryConflict, ownerMemoryCommand, readOwnerMemory, writeOwnerMemory } from "@/lib/build/product-memory-store";
import { BuildForbidden, getAdminProject } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
// Two 4,000-unit fields, even if every unit uses a six-byte JSON escape.
const limit = 64 * 1024;

const ownerMemoryRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), target: ownerMemoryTarget,
    afterPosition: z.number().int().nonnegative().safe().optional() }).strict(),
  z.object({ action: z.literal("write"), target: ownerMemoryTarget,
    command: ownerMemoryCommand.refine(c => ownerMemoryProse.safeParse(c.reason).success &&
      (!("text" in c) || ownerMemoryProse.safeParse(c.text).success)) }).strict(),
]);

async function readInput(request: Request): Promise<OwnerMemoryRequest> {
  const length = request.headers.get("content-length");
  if (requestParams(request).size || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) throw new Error();
  const reader = request.body?.getReader();
  if (!reader) throw new Error();
  const bytes = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (!(part.value instanceof Uint8Array) || size + part.value.byteLength > limit) {
      void reader.cancel().catch(() => {});
      throw new Error();
    }
    bytes.set(part.value, size);
    size += part.value.byteLength;
  }
  if (length !== null && size !== Number(length)) throw new Error();
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  const input = ownerMemoryRequest.parse(JSON.parse(source));
  // JSON.parse keeps the last duplicate. Every colon outside a JSON string
  // must correspond to one field of the strict envelope, target or command.
  const fields = Object.keys(input).length + Object.keys(input.target).length +
    (input.action === "write" ? Object.keys(input.command).length : 0);
  if (source.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1 !== fields) throw new Error();
  return input;
}

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    const actor = await getAdminProject(request);
    const host = request.headers.get("host");
    const site = request.headers.get("sec-fetch-site");
    const origin = getHostOrigin(host);
    if (!actor || resolveHostBrand(host, getHostBrandConfig()) !== "estio" || !origin ||
        origin !== request.headers.get("origin") || (site !== null && site !== "same-origin")) throw new BuildForbidden();
    if (process.env.DEARBUILD_OWNER_MEMORY_ENABLED !== "1") return failure(404, "Product memory disabled");

    let input;
    try { input = await readInput(request); }
    catch { return failure(400, "Invalid product memory request"); }
    const result = input.action === "read"
      ? ownerMemoryPage.parse(await readOwnerMemory({ ...input.target, afterPosition: input.afterPosition }, actor))
      : ownerMemoryReceipt.parse(await writeOwnerMemory(request, { target: input.target, command: input.command }, actor));
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    if (isOwnerMemoryConflict(error)) return failure(409, "Product memory conflict");
    return failure(503, "Product memory unavailable");
  }
}
