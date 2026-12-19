import { isEstioAppPath, isEstioWebsiteSessionPath } from "@/lib/auth/estio-public-site-policy";
import { skipsLegacyEstioMiddleware, substoPlatformSiteRewrite } from "@/lib/auth/host-routing-policy";

export type RedirectRealm = "estio" | "substo";
export type RedirectRule = { source: string; destination: string; status: number; enabled: boolean };

export class RedirectValidationError extends Error {}

function localPath(path: string) {
  return path.length <= 512 && /^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?$/.test(path)
    && !path.split("/").some(segment => segment === "." || segment === "..");
}

function reserved(path: string) {
  const lower = path.toLowerCase();
  const root = lower.split("/")[1];
  return isEstioAppPath(lower) || isEstioWebsiteSessionPath(lower) || skipsLegacyEstioMiddleware(lower)
    || /^(?:admin|sso|api)/.test(root)
    || ["sites", "trpc", "device-tunnel", "viewings-live-relay"].includes(root)
    || root.startsWith(".") || /\.(?:avif|bmp|json|map|mp[34]|pdf|txt|wasm|woff2?)$/.test(lower);
}

export function redirectSource(path: string, realm: RedirectRealm) {
  if (!localPath(path) || reserved(path) || path === "/" || path === "/blog" || path === "/sitemap.xml") return null;
  if (realm === "estio" && /^\/(?:properties|property|search|favorites|submissions)(?:\/|$)/i.test(path)) return null;
  if (realm === "substo" && !substoPlatformSiteRewrite("GET", path)) return null;
  return path;
}

export function isRedirectRequest(method: string, path: string, realm: RedirectRealm) {
  return (method === "GET" || method === "HEAD") && redirectSource(path, realm) !== null;
}

function hostnameKey(hostname: string) {
  return hostname.toLowerCase().replace(/\.$/, "");
}

export function ownRedirectPath(destination: string, hostnames: ReadonlySet<string>) {
  const url = new URL(destination, "https://redirect.invalid");
  return destination.startsWith("/") || hostnames.has(hostnameKey(url.hostname)) ? url.pathname : null;
}

export function validateRedirectDestination(value: string) {
  if (!value || value.length > 2048 || /[\s\\\x00-\x1f\x7f]/.test(value) || /%(?![\da-f]{2})/i.test(value)) {
    throw new RedirectValidationError("Enter a local path or a full HTTP or HTTPS URL.");
  }
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (/^https?:\/\/[^/]/i.test(value)) {
    try {
      const url = new URL(value);
      if (!url.username && !url.password && !/^https?:\/\/[^/?#]*@/i.test(value) && url.href.length <= 2048) return value;
    } catch { /* Report the validation error below. */ }
  }
  throw new RedirectValidationError("Enter a local path or a full HTTP or HTTPS URL without credentials.");
}

export function validateLocalRedirectTarget(destination: string, hostnames: ReadonlySet<string>) {
  if (ownRedirectPath(destination, hostnames) === null) return;
  const rawPath = destination.replace(/^https?:\/\/[^/?#]+/i, "").split(/[?#]/)[0] || "/";
  if (!localPath(rawPath) || reserved(rawPath)) throw new RedirectValidationError("Choose an unreserved website destination.");
}

export function serializeRedirectDestination(destination: string) {
  const relative = destination.startsWith("/");
  const base = "https://redirect.invalid";
  const url = new URL(destination, base);
  return relative ? url.href.slice(base.length) : url.href;
}

export function hasRedirectCycle(start: string, rules: readonly RedirectRule[], hostnames: ReadonlySet<string>) {
  const destinations = new Map(rules.filter(rule => rule.enabled).map(rule => [rule.source, rule.destination]));
  const seen = new Set<string>();
  let path: string | null = start;
  while (path !== null) {
    if (seen.has(path)) return true;
    seen.add(path);
    const destination = destinations.get(path);
    path = destination ? ownRedirectPath(destination, hostnames) : null;
  }
  return false;
}
