import { associationPath, guidancePath, sharePath, type OwnerPostPath } from "./host-routing-policy";

export const associationUrl = "https://estio.co" + associationPath;

export const shareUrl = "https://estio.co" + sharePath;
export const guidanceUrl = "https://estio.co" + guidancePath;

export function associationAuthority(h: Headers) {
  return h.get("host") === "estio.co" && h.get("origin") === "https://estio.co" &&
    h.get("sec-fetch-site") === "same-origin" && h.get("x-forwarded-host") === "estio.co" &&
    h.get("x-forwarded-proto") === "https" && (!h.has("x-forwarded-port") || h.get("x-forwarded-port") === "443") &&
    (!h.has("sec-fetch-mode") || h.get("sec-fetch-mode") === "same-origin") &&
    (!h.has("sec-fetch-dest") || h.get("sec-fetch-dest") === "empty") &&
    !h.has("forwarded") && !h.has("authorization") && !h.has("proxy-authorization");
}

// Edge can only nominate the stock Next listener URL. Node must bind it to
// this request's socket and the exact target observed before normalization.
export function associationCandidate(request: Request, path: OwnerPostPath = associationPath) {
  const { method, url, headers } = request;
  if (method !== "POST" || !associationAuthority(headers)) return false;
  if (path !== associationPath && headers.get("x-forwarded-port") !== "443") return false;
  if (url === "https://estio.co" + path) return true;
  const { port } = new URL(url);
  return !!port && url === "https://localhost:" + port + path &&
    headers.get("x-forwarded-port") === "443";
}
