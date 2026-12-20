import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { BuildForbidden } from "./project-access";
import { BuildConflict } from "./store";

class ProjectOverride extends Error {}

// Check every key before command parsing. A duplicated JSON selector still leaves
// its key after JSON.parse, regardless of which value wins (including null).
function isProjectSelector(key: string) {
  return /^x?(?:dearbuild|build)?project(?:id|key|slug|context)?$/i.test(key.replace(/[-_.[\]]/g, ""));
}

export function requestParams(request: Request) {
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) if (isProjectSelector(key)) throw new ProjectOverride();
  for (const key of request.headers.keys()) if (isProjectSelector(key)) throw new ProjectOverride();
  return params;
}

export async function body(request: Request) {
  requestParams(request);
  // Bound streamed bodies as well as declared length, never log credentials or bodies.
  const reader = request.body?.getReader();
  if (!reader) throw new BuildConflict("Body required");
  let size = 0; const chunks: Uint8Array[] = [];
  while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 4 * 1024 * 1024) { await reader.cancel(); throw new BuildConflict("Body too large"); } chunks.push(part.value); }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (input && typeof input === "object" && Object.keys(input).some(isProjectSelector)) throw new ProjectOverride();
  return input;
}
export function response(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } }); }
// Strict validation can include caller-controlled keys and values in Zod messages.
export function bearerFailure(error: unknown) {
  return error instanceof ZodError ? response({ error: "Invalid Build command" }, 400) : failure(error);
}
export function failure(error: unknown) {
  if (error instanceof BuildForbidden) return response({ error: "Forbidden" }, 403);
  if (error instanceof ProjectOverride) return response({ error: "Project selection is unavailable" }, 400);
  if (error instanceof ZodError) return response({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
  if (error instanceof BuildConflict) return response({ error: error.message }, 409);
  if (error instanceof SyntaxError) return response({ error: "Invalid JSON" }, 400);
  return response({ error: "Build request failed; check database readiness and reload" }, 500);
}
