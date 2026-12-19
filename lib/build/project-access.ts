import { timingSafeEqual } from "node:crypto";
import { getHostBrandConfig, resolveHostBrand } from "../auth/host-brand";
import { sameOrigin } from "./contract";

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

/** Load Next/Clerk only for interactive requests. CLI and worker code share this module. */
export async function getAdminProject(writeRequest?: Request) {
  const { getDearBuildAdminContext } = await import("./access");
  const actor = await getDearBuildAdminContext();
  if (!actor || (writeRequest && !sameOrigin(writeRequest))) return null;
  return { ...actor, project: pilot };
}

export function workerAuthorized(request: Request, secret = process.env.BUILD_WORKER_SECRET) {
  if (resolveHostBrand(request.headers.get("host"), getHostBrandConfig()) !== "estio") return false;
  if (!secret || Buffer.byteLength(secret) < 32) return false;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  return Buffer.byteLength(supplied) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

export function getWorkerProject(request: Request) {
  return workerAuthorized(request) ? pilot : null;
}

/** Only for an operator CLI already executing with direct database authority. */
export function projectForDatabaseOperator(): BuildProjectContext {
  return pilot;
}
