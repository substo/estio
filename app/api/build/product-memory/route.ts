import { z } from "zod";
import { ownerRequestActor, readOwnerRequest } from "@/lib/build/owner-request";
import { ownerMemoryPage, ownerMemoryProse, ownerMemoryReceipt, ownerMemoryTarget, type OwnerMemoryRequest } from "@/lib/build/product-memory-api";
import { isOwnerMemoryConflict, ownerMemoryCommand, readOwnerMemory, writeOwnerMemory } from "@/lib/build/product-memory-store";
import { BuildForbidden } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

const ownerMemoryRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), target: ownerMemoryTarget,
    afterPosition: z.number().int().nonnegative().safe().optional() }).strict(),
  z.object({ action: z.literal("write"), target: ownerMemoryTarget,
    command: ownerMemoryCommand.refine(c => ownerMemoryProse.safeParse(c.reason).success &&
      (!("text" in c) || ownerMemoryProse.safeParse(c.text).success)) }).strict(),
]);

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    const actor = await ownerRequestActor(request);
    if (process.env.DEARBUILD_OWNER_MEMORY_ENABLED !== "1") return failure(404, "Product memory disabled");

    let input: OwnerMemoryRequest;
    try { input = await readOwnerRequest(request, ownerMemoryRequest); }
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
