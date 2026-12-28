// Shared by middleware and the Node handler. This only rejects requests.
// The request-bound Review service owns all authentication and authorization.
import { reviewPath } from "./host-routing-policy";
export const reportHeader = "x-dearbuild-review-report";
export const reportFormat = /^library-save-v1:[0-9a-f]{64}$/;
export const launchHeader = "x-dearbuild-review-launch";
export const cookiePrefix = "__Secure-DearBuild-Review-";
export const reviewHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

const actionHeader = "x-dearbuild-review-action";
const proofHeader = "x-dearbuild-review-proof";
const referenceHeader = "x-dearbuild-review-document";
const allowed = [actionHeader, proofHeader, launchHeader, referenceHeader, reportHeader];
const selector = /^[a-f0-9]{32}$/;
const credential = /^[gs]\.[a-f0-9]{64}$/;
const maxLaunches = 8;
const maxCookieBytes = 8192;
const newCookieBytes = "; ".length + cookiePrefix.length + 32 + "=g.".length + 64;

// Only the signed loopback probe can use this configuration. No browser
// history, launch key or capture grant is needed to verify closure.
export function closedReviewCheckOnly() {
  return process.env.DEARBUILD_REVIEW_CHECK_ONLY === "1" &&
    process.env.DEARBUILD_OWNER_LOOKUP_ONLY === "1" &&
    process.env.DEARBUILD_REVIEW_ENVIRONMENT === "production" && reportedReviewMode() === "reported" &&
    !process.env.DEARBUILD_REVIEW_ENABLED && !process.env.DEARBUILD_OWNER_REPORTED_ENABLED &&
    !process.env.DEARBUILD_OWNER_HISTORY_ENABLED && !process.env.DEARBUILD_REPORTED_LAUNCH_KEY;
}

// A separate, explicit grant for the original owner's reported flow. It
// cannot enable ordinary Review, Product memory writes or operator commands.
export function ownerReviewEnabled() {
  if (process.env.DEARBUILD_REVIEW_CHECK_ONLY !== undefined) return false;
  return process.env.DEARBUILD_OWNER_LOOKUP_ONLY === "1" &&
    process.env.DEARBUILD_OWNER_REPORTED_ENABLED === "1" &&
    process.env.DEARBUILD_OWNER_HISTORY_ENABLED === "1" &&
    process.env.DEARBUILD_REVIEW_ENABLED === "1" && process.env.DEARBUILD_REVIEW_ENVIRONMENT === "production" &&
    reportedReviewMode() === "reported";
}

export function reviewEnabled() {
  if (process.env.DEARBUILD_REVIEW_CHECK_ONLY !== undefined) return false;
  if (ownerReviewEnabled()) return true;
  const trial = process.env.DEARBUILD_OWNER_LOOKUP_ONLY;
  return (trial === undefined || trial === "0") &&
    process.env.DEARBUILD_REVIEW_ENABLED === "1" && process.env.DEARBUILD_REVIEW_ENVIRONMENT === "production";
}

// Next's cookie map can silently keep only the last copy. Inspect the wire
// representation before Clerk and again on the original handler request.
function reviewCookies(raw: string, tenant: string) {
  if (!raw || raw.length > maxCookieBytes || /[^\x20-\x7e]|,/.test(raw)) return null;
  const launches = new Map<string, string>();
  const credentials = new Set<string>();
  let selected = false, session = false;
  for (const pair of raw.split(/; */)) {
    const split = pair.indexOf("=");
    const name = pair.slice(0, split), value = pair.slice(split + 1);
    if (split < 1 || !/^[\w!#$%&'*+.^`|~-]+$/.test(name)) return null;
    if (name === "active_location_id") {
      if (selected || value !== tenant) return null;
      selected = true;
    } else if (/^__session(?:_|$)/.test(name)) {
      if (session || !value) return null;
      session = true;
    } else if (name.toLowerCase().startsWith(cookiePrefix.toLowerCase())) {
      const key = name.slice(cookiePrefix.length);
      if (!name.startsWith(cookiePrefix) || !selector.test(key) || !credential.test(value) ||
          launches.has(key) || credentials.has(value.slice(2)) || launches.size >= maxLaunches) return null;
      launches.set(key, value);
      credentials.add(value.slice(2));
    }
  }
  return selected ? launches : null;
}

// Reservation actions select no credential. Other tabs can still have cookies.
export function validReviewRequestCookies(raw: string, tenant: string) {
  return reviewCookies(raw, tenant) !== null;
}

// Review credentials are scoped to the POST path. A document has no use for one.
export function validReviewDocumentCookies(raw: string, tenant: string) {
  return reviewCookies(raw, tenant)?.size === 0;
}

function validReviewNames(h: Headers, reported: boolean) {
  const report = h.get(reportHeader);
  const requiresReport = reported && h.get(actionHeader) === "note";
  if (requiresReport ? !report || !reportFormat.test(report) : report !== null) return false;
  for (const name of h.keys()) {
    const normalized = name.replace(/[^a-z0-9]/g, "");
    if (/^x?(dearbuild|build|review)/.test(normalized) && !allowed.includes(name)) return false;
    if (/^x?(action|tabproof|grant|granttoken|sessiontoken|launch|launchid|document|documentreference)$/.test(normalized)) return false;
    if (/^x?estio(dearbuild|build|review).*report/.test(normalized)) return false;
    if (normalized === "xstudiotenant" && name !== "x-studio-tenant") return false;
    if (normalized.startsWith("xmiddlewarerequestxdearbuildreview")) return false;
  }
  return true;
}

// Do not accept navigation, Flight, forwarded actions, identity hints or
// evidence supplied by the fetch caller. Check normalized aliases too.
const canonical = ["host", "origin", "referer", "cookie", "content-type", "content-length", "sec-fetch-mode",
  "sec-fetch-site", "sec-fetch-dest", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for"];
const controls = /^(?:x?middleware|nextrouter|nextaction|nexturl|rsc|xnextjs|purpose|secpurpose|xpurpose|xmoz|secfetchuser|xestioinitialdocument|xestioactionhop)/;
const overrides = /^(?:x?original|x?rewrite|xhost|xrealhost|xurlscheme|xhttpmethod|xmethodoverride|xactionforwarded|proxyauthorization|authorization|forwarded|contentencoding|transferencoding)/;
const claims = /^x?(?:estio)?(?:seed|commitment|generation|publication|render|reserved|reservation|proof|credential|reference|user|reviewer|release|revision|slot|sourcefingerprint|fingerprint|build|project|environment|edition|realm|origin|location|actor|session|target|route)(?:id|key|slug|context|template)?$/;
const credentials = /^x?(?:estio)?(?:review|mode|protocol|action|tabproof|grant|sessiontoken|launch|document|bearer)/;

export function reservedReviewHeaders(h: Headers) {
  for (const name of h.keys()) {
    const key = name.replace(/[^a-z0-9]/g, "");
    if (controls.test(key) || overrides.test(key) || credentials.test(key) || key.includes("prefetch") ||
        (name !== "origin" && claims.test(key)) ||
        (key.startsWith("xforwarded") && !canonical.includes(name)) ||
        canonical.some(field => key === field.replaceAll("-", "") && name !== field)) return false;
  }
  return !h.get("accept")?.toLowerCase().includes("text/x-component");
}

// Only a server-selected protocol can admit a report. Middleware and all
// existing callers retain the original closed classifier.
export function reviewPostInput(req: Request, reported = false) {
  const h = req.headers;
  const action = h.get(actionHeader), proof = h.get(proofHeader), launch = h.get(launchHeader);
  const reference = h.get(referenceHeader);
  const opener = action === "issue" || action === "begin" || action === "cancel";
  // Headers joins repeated fields with a comma. Never split or select one.
  if (reference !== null && (action !== "exchange" || !/^[0-9a-f]{64}$/.test(reference))) return null;
  const tenant = h.get("x-studio-tenant");
  const raw = h.get("cookie") ?? "";
  if (req.method !== "POST" || req.url !== new URL(req.url).origin + reviewPath ||
      h.get("host") !== "estio.co" || h.get("origin") !== "https://estio.co" ||
      h.get("sec-fetch-site") !== "same-origin" || h.get("sec-fetch-mode") !== "same-origin" ||
      h.get("sec-fetch-dest") !== "empty" || h.has("authorization") || h.has("forwarded") ||
      (h.has("x-forwarded-host") && h.get("x-forwarded-host") !== "estio.co") ||
      (h.has("x-forwarded-proto") && h.get("x-forwarded-proto") !== "https") ||
      (h.has("x-forwarded-port") && h.get("x-forwarded-port") !== "443") ||
      h.has("next-action") || h.has("x-action-forwarded") || h.has("x-http-method-override") ||
      h.has("proxy-authorization") || h.has("x-middleware-set-cookie") || h.has("x-middleware-override-headers") ||
      h.get("referer") !== (opener ? "https://estio.co/dearbuild" : "https://estio.co/studio/library") ||
      !tenant || !/^[A-Za-z0-9_-]{1,255}$/.test(tenant)) return null;
  if (!validReviewNames(h, reported)) return null;
  const cookies = reviewCookies(raw, tenant);
  if (!cookies) return null;
  if (action === "begin" || action === "cancel" || action === "collect") {
    if (proof !== null || launch !== null || !reservedReviewHeaders(h) ||
        h.get("content-type") !== "text/plain;charset=UTF-8" ||
        h.get("content-length") !== (action === "collect" ? "97" : "75")) return null;
    return { action, reservation: true } as const;
  }
  if (!proof || !/^[0-9a-f]{64}$/.test(proof)) return null;
  if (action === "issue") {
    if (launch !== null || cookies.size >= maxLaunches || raw.length + newCookieBytes > maxCookieBytes) return null;
    return { action, proof, cookies } as const;
  }
  if (action !== "exchange" && action !== "check" && action !== "end" && action !== "note") return null;
  if (!launch || !selector.test(launch)) return null;
  const value = cookies.get(launch);
  if (!value || value[0] !== (action === "exchange" ? "g" : "s")) return null;
  return { action, proof, launch, secret: value.slice(2), reference } as const;
}

// The document service and existing ticket callers accept credentials only.
export function reviewInput(req: Request, reported = false) {
  const input = reviewPostInput(req, reported);
  return input && !("reservation" in input) ? input : null;
}

export function sameReviewHeaders(req: Headers, ambient: Headers, reported = false) {
  return validReviewNames(ambient, reported) && [...allowed, "cookie", "referer", "sec-fetch-mode", "sec-fetch-dest"].every(
    name => req.get(name) === ambient.get(name));
}

// A malformed protocol switch must never restore legacy session behavior.
export function reportedReviewMode() {
  const flag = process.env.DEARBUILD_REPORTED_SELECTION_ENABLED;
  return flag === undefined || flag === "0" ? "legacy" : flag === "1" ? "reported" : "closed";
}
