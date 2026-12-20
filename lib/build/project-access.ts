import { timingSafeEqual } from "node:crypto";
import { getHostBrandConfig, resolveHostBrand } from "../auth/host-brand";
import { id, sameOrigin } from "./contract";
import { inventoryRepository } from "./inventory-evidence";

// This is a scope, never an authorization grant. Only server entry points select it.
// Object identity also rejects JSON, spreads and casts that reproduce the pilot ID.
const brand = Symbol("Build project");
const pilot = Object.freeze({ projectId: "estio-pilot", [brand]: true } as const);
export type BuildProjectContext = typeof pilot;

export function projectIdOf(project: BuildProjectContext) {
  if (project !== pilot) throw new Error("Invalid Build project context");
  return project.projectId;
}

export function controlKey(project: BuildProjectContext) {
  return { projectId_id: { projectId: projectIdOf(project), id: "build" } };
}

// Only an exact server opt-in may open trial reads. A typo must not
// fall back to the unrestricted workspace, even with writing flags set.
export function ownerMode() {
  const setting = process.env.DEARBUILD_OWNER_LOOKUP_ONLY;
  if (setting === undefined || setting === "0") return "normal";
  return setting === "1" ? "lookup" : "closed";
}

// Only the request gate can issue an actor. A read may run workspace housekeeping,
// but cannot authorize a command. Copies (even with a genuine project) fail closed.
export class BuildForbidden extends Error {
  constructor() { super("Operator required"); }
}
export type BuildAdmin = Readonly<{ project: BuildProjectContext; internalUserId: string; clerkUserId: string }>;
const issued = new WeakMap<BuildAdmin, "read" | "write" | "lookup">();

export function adminProject(actor: BuildAdmin, access: "read" | "write") {
  const grant = issued.get(actor);
  if (!grant || (access === "write" && grant !== "write") ||
      ownerMode() !== (grant === "lookup" ? "lookup" : "normal")) throw new BuildForbidden();
  return actor.project;
}

/** Load Next/Clerk only for interactive requests. CLI and worker code share this module. */
async function issueAdmin(grant: "read" | "write" | "lookup", writeRequest?: Request) {
  const { getDearBuildAdminContext } = await import("./access");
  const actor = await getDearBuildAdminContext();
  if (!actor || (writeRequest && (writeRequest.method !== "POST" || !sameOrigin(writeRequest)))) return null;
  const admin = Object.freeze({ ...actor, project: pilot });
  issued.set(admin, grant);
  return admin;
}

export async function getAdminProject(writeRequest?: Request) {
  if (ownerMode() !== "normal") return null;
  return issueAdmin(writeRequest ? "write" : "read", writeRequest);
}

// Recheck only an already issued lookup. No other reader gets a trial grant.
export async function refreshReadAdmin(actor: BuildAdmin) {
  adminProject(actor, "read");
  if (issued.get(actor) !== "lookup") return getAdminProject();
  const { getDearBuildAdminContext } = await import("./access");
  const fresh = await getDearBuildAdminContext();
  if (!fresh || fresh.internalUserId !== actor.internalUserId || fresh.clerkUserId !== actor.clerkUserId)
    throw new BuildForbidden();
  return actor;
}

export async function withOwnerLookup<T>(request: Request, method: "GET" | "POST",
  read: (actor: BuildAdmin, check: () => Promise<void>) => Promise<T>) {
  if (request.method !== method || ownerMode() !== "lookup") throw new BuildForbidden();
  const { pinOwnerLookup } = await import("./owner-lookup");
  const { actor, check } = await pinOwnerLookup(request, () => issueAdmin("lookup"));
  try {
    return await read(actor, check);
  } finally {
    await check();
  }
}

/** Provision 32 independent random bytes per role, encoded as lowercase hex. */
export function validBuildCredential(value: string | undefined): value is string {
  return value !== undefined && /^[a-f0-9]{64}$/.test(value);
}

function bearerMatches(request: Request, role: "worker" | "external") {
  if (ownerMode() !== "normal") return false;
  if (resolveHostBrand(request.headers.get("host"), getHostBrandConfig()) !== "estio") return false;
  const worker = process.env.BUILD_WORKER_HTTP_SECRET;
  const external = process.env.BUILD_EXTERNAL_SECRET;
  const secret = role === "worker" ? worker : external;
  // The retired shared server credential can only disqualify a reused value.
  if (!validBuildCredential(secret) || worker === external || secret === process.env.BUILD_WORKER_SECRET) return false;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  return Buffer.byteLength(supplied) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

/** One server-selected pilot. No default ID, client-selected repository or execution grant. */
export function getWorkerBinding(request: Request) {
  if (!bearerMatches(request, "worker")) return null;
  const workerId = id.safeParse(process.env.BUILD_WORKER_ID);
  if (!workerId.success) return null;
  return Object.freeze({ project: pilot, repository: inventoryRepository, workerId: workerId.data });
}

export function getExternalProject(request: Request) {
  return bearerMatches(request, "external") ? pilot : null;
}

/** Only for an operator CLI already executing with direct database authority. */
export function projectForDatabaseOperator(): BuildProjectContext {
  return pilot;
}
