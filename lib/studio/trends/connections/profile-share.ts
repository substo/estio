/**
 * Studio Trends phase 3: the account page's share and unshare form (POST /account/connections/trends-sharing). The owner is the
 * signed-in profile (never an impersonation); the SQL command re-checks ownership, the Location membership and that the connection is
 * live. Origin checked, bounded form, 303 back with a short status word. Not "server-only" so tests inject fakes.
 */
import type { StudioDb } from "../../db";
import type { TrendsApp } from "../contract";
import { connectionOwnerFromId } from "../connection-sources";
import { setConnectionShare } from "./store";

export interface ProfileShareDeps {
  getProfile(): Promise<{ brand: TrendsApp; userId: string; origin: string } | null>;
  db: Pick<StudioDb, "call">;
}
const MAX_FORM_BYTES = 4096;

async function readForm(request: Request): Promise<URLSearchParams> {
  const reader = request.body?.getReader();
  if (!reader) return new URLSearchParams();
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_FORM_BYTES) { await reader.cancel(); throw new Error("too_large"); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  return new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

export function createProfileShareHandler(deps: ProfileShareDeps) {
  return async function handle(request: Request): Promise<Response> {
    const profile = await deps.getProfile();
    if (!profile) return new Response("Unauthorized", { status: 401 });
    if (request.headers.get("origin") !== profile.origin) return new Response("Forbidden", { status: 403 });
    const back = (status: string) => new Response(null, { status: 303, headers: {
      Location: new URL(`/settings/connections/social?trends=${status}#trends-sharing`, profile.origin).href, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
    let form: URLSearchParams;
    try { form = await readForm(request); } catch { return back("share-failed"); }
    const connectionId = form.get("connectionId") ?? "", locationId = form.get("locationId") ?? "", share = form.get("share");
    const owner = connectionOwnerFromId(connectionId);
    if (form.getAll("connectionId").length !== 1 || form.getAll("locationId").length !== 1 || (share !== "yes" && share !== "no") || !locationId || locationId.length > 255
      || !owner || owner.app !== profile.brand || owner.ownerUserId !== profile.userId) return back("share-failed");
    try {
      await setConnectionShare(deps.db, { locationId, app: profile.brand, userId: profile.userId, connectionId, share: share === "yes" });
      return back(share === "yes" ? "shared" : "unshared");
    } catch { return back("share-failed"); }
  };
}
