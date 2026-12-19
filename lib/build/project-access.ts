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

// Only the request gate can issue an actor. A read may run workspace housekeeping,
// but cannot authorize a command. Copies (even with a genuine project) fail closed.
export class BuildForbidden extends Error {
  constructor() { super("Operator required"); }
}
export type BuildAdmin = Readonly<{ project: BuildProjectContext; internalUserId: string; clerkUserId: string }>;
const issued = new WeakMap<BuildAdmin, "read" | "write">();

export function adminProject(actor: BuildAdmin, access: "read" | "write") {
  const grant = issued.get(actor);
  if (!grant || (access === "write" && grant !== "write")) throw new BuildForbidden();
  return actor.project;
}

/** Load Next/Clerk only for interactive requests. CLI and worker code share this module. */
export async function getAdminProject(writeRequest?: Request) {
  const { getDearBuildAdminContext } = await import("./access");
  const actor = await getDearBuildAdminContext();
  if (!actor || (writeRequest && (writeRequest.method !== "POST" || !sameOrigin(writeRequest)))) return null;
  const admin = Object.freeze({ ...actor, project: pilot });
  issued.set(admin, writeRequest ? "write" : "read");
  return admin;
}

/** Provision 32 independent random bytes per role, encoded as lowercase hex. */
export function validBuildCredential(value: string | undefined): value is string {
  return value !== undefined && /^[a-f0-9]{64}$/.test(value);
}

function bearerMatches(request: Request, role: "worker" | "external") {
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
