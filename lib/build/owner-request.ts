import "server-only";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "../auth/host-brand";
import { requestParams } from "./http";
import { adminProject, BuildForbidden, getAdminProject, type BuildAdmin } from "./project-access";

export async function ownerRequestActor(request: Request, issued?: BuildAdmin) {
  const actor = await getAdminProject(request);
  const host = request.headers.get("host");
  const site = request.headers.get("sec-fetch-site");
  const origin = getHostOrigin(host);
  if (!actor || resolveHostBrand(host, getHostBrandConfig()) !== "estio" || !origin ||
      origin !== request.headers.get("origin") || (site !== null && site !== "same-origin")) throw new BuildForbidden();
  if (!issued) return actor;
  // A fresh session may veto the entry actor, never replace it.
  if (adminProject(issued, "write") !== actor.project || issued.internalUserId !== actor.internalUserId ||
      issued.clerkUserId !== actor.clerkUserId) throw new BuildForbidden();
  return issued;
}

function fieldCount(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  let count = Array.isArray(value) ? 0 : Object.keys(value).length;
  for (const child of Object.values(value)) count += fieldCount(child);
  return count;
}

const ownerLimit = 64 * 1024;
// A completed Ask AI answer can contain 32,000 UTF-16 units. The relay
// serializes it as JSON, with up to six bytes per unit plus report fields.
const finishLimit = 256 * 1024;

// Preserve the original wire bytes for operations with byte-exact retry identity.
// Each caller still needs its own strict UTF-8, duplicate and shape checks.
export function readOwnerRequestBytes(request: Request) {
  return boundedBytes(request,ownerLimit);
}

async function boundedBytes(request:Request, limit:number) {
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
  return bytes.subarray(0, size);
}

export async function readOwnerRequest<T>(request: Request, schema: { parse(value: unknown): T },
  channel?: "authenticated-relay"): Promise<T> {
  const bytes = await boundedBytes(request,channel === "authenticated-relay" ? finishLimit : ownerLimit);
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const input = schema.parse(JSON.parse(source));
  if (bytes.length > ownerLimit && (!input || typeof input !== "object" || !("action" in input) ||
    (input.action !== "finish" && input.action !== "sync-result" && input.action !== "tracked-result"))) throw new Error();
  // JSON.parse retains the last duplicate. Count every colon outside strings
  // against the validated fields. Both strict schemas have bounded depth and
  // neither adds defaults nor removes fields.
  const fields = fieldCount(input);
  if (source.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1 !== fields) throw new Error();
  return input;
}
