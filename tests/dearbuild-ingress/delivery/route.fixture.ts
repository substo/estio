import { cookiePrefix, launchHeader, reviewHeaders, reviewInput } from "@/lib/auth/dearbuild-review-http";
import { hash, hex, local, openerAuthority, reserve, scope, take } from "./store.fixture";

// Tiny mock for the existing ticket transactions. Never use as an authority provider.
const documents = new Map<string, string>();
const grants = new Map<string, string>();
const sessions = new Map<string, string>();
export async function POST(request: Request) {
  const deny = () => new Response(null, { status: 403, headers: reviewHeaders });
  const h = request.headers, owner = scope(h);
  const observation = local.getStore();
  if (!owner || observation?.path !== "/api/build/review" || observation.scope !== owner ||
      h.get("origin") !== "https://estio.co" || h.get("x-studio-tenant") !== "alpha" ||
      h.get("sec-fetch-site") !== "same-origin" || h.get("sec-fetch-mode") !== "same-origin" ||
      h.get("sec-fetch-dest") !== "empty") return deny();
  const action = h.get("x-dearbuild-review-action");
  const begin = action === "begin" || action === "cancel";
  if (begin || action === "collect") {
    if (h.get("referer") !== "https://estio.co" + (begin ? "/dearbuild" : "/studio/library") ||
        h.get("content-length") !== (begin ? "75" : "97") ||
        h.has(launchHeader) || h.has("x-dearbuild-review-proof") || h.has("x-dearbuild-review-document") ||
        (begin && h.get("content-type") !== "text/plain;charset=UTF-8")) return deny();
    const body = await request.text();
    if (begin) return openerAuthority(h) && reserve(body, owner, action === "cancel")
      ? new Response(null, { status: 204, headers: reviewHeaders }) : deny();
    const reference = take(body, owner);
    if (!reference) return deny();
    documents.set(hash(reference), owner);
    return new Response(reference, { headers: { ...reviewHeaders, "Content-Type": "text/plain" } });
  }
  const body = await request.text();
  const input = reviewInput(request);
  if (!input || body !== '{"routeTemplate":"/studio/library"}') return deny();
  const response = new Headers(reviewHeaders);
  function cookie(id: string, value: string) {
    response.set("Set-Cookie", cookiePrefix + id + "=" + value + "; Path=/api/build/review; HttpOnly; Secure; SameSite=Strict");
  }
  if (input.action === "issue") {
    const id = "8" + hex(16).slice(1), grant = hex(); // Synthetic selector in the reserved range.
    grants.set(hash(id + grant), owner + input.proof);
    cookie(id, "g." + grant);
    response.set(launchHeader, id);
  } else {
    const { launch, secret, proof, reference } = input;
    const key = hash(launch + secret);
    if (input.action === "exchange") {
      if (!reference || documents.get(hash(reference)) !== owner ||
          grants.get(key) !== owner + hash("dearbuild.review.document.v1:" + reference + ":" + proof)) return deny();
      documents.delete(hash(reference));
      grants.delete(key);
      const session = hex();
      sessions.set(hash(launch + session), owner + proof);
      cookie(launch, "s." + session);
    } else if (input.action !== "check" || sessions.get(key) !== owner + proof) return deny();
  }
  return new Response(null, { status: 204, headers: response });
}
