import { associationPath } from "./host-routing-policy";

export const associationUrl = "https://estio.co" + associationPath;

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
export function associationCandidate(request: Request) {
  const { method, url, headers } = request;
  if (method !== "POST" || !associationAuthority(headers)) return false;
  if (url === associationUrl) return true;
  const { port } = new URL(url);
  return !!port && url === "https://localhost:" + port + associationPath &&
    headers.get("x-forwarded-port") === "443";
}
