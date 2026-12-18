/**
 * Studio Trends phase 2: request guards shared by the Trends API routes.
 *
 * The Origin check is the shared proxy-aware policy that the Library import route uses (voices/route-origin.ts).
 * The body bound matches that route: 8 KiB, enforced while reading, so chunked bodies are bounded too.
 */
import { originVerified } from "@/lib/studio/voices/route-origin";
import type { TrendsFailure } from "./inbox-policy";

export const MAX_BODY_BYTES = 8192;
const HEADERS = { "Cache-Control": "no-store" } as const;

export function respond(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/** `{ error, reason }` plus `linkReason` or `current` when the failure carries them. */
export function respondFailure(failure: TrendsFailure): Response {
  return respond({
    error: failure.message, reason: failure.code,
    ...(failure.linkReason ? { linkReason: failure.linkReason } : {}),
    ...(failure.current ? { current: failure.current } : {}),
  }, failure.status);
}

export const originBlocked = () => respond({ error: "This request was blocked because its origin could not be verified. Reload Studio and try again.", reason: "origin_blocked" }, 403);
export const unavailable = () => respond({ error: "Trends could not finish this request. Try again later.", reason: "unavailable" }, 503);

/** Null when the request may continue, else the refusal to return. */
export function guardMutation(request: Request): Response | null {
  return originVerified(request) ? null : originBlocked();
}

export async function readBoundedJson(request: Request, max = MAX_BODY_BYTES): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, response: respond({ error: "Send the request details.", reason: "invalid_request" }, 400) };
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > max) { await reader.cancel(); return { ok: false, response: respond({ error: "This request is too large.", reason: "too_large" }, 413) }; }
      chunks.push(part.value);
    }
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, response: respond({ error: "Send the request details as JSON.", reason: "invalid_request" }, 400) };
  }
}
