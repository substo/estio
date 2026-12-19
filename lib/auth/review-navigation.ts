import { getHostBrandConfig, resolveHostBrand } from "./host-brand";

export const documentHeader = "x-estio-initial-document";
const origin = "https://estio.co";
const excluded = [
  "forwarded", "authorization", "proxy-authorization", "x-http-method-override", "x-action-forwarded",
  "rsc", "next-action", "next-url", "x-nextjs-data", "purpose", "sec-purpose", "x-purpose", "x-moz",
  "x-original-url", "x-original-host", "x-rewrite-url", "x-middleware-rewrite", "x-middleware-set-cookie",
  "x-middleware-override-headers",
];
const forwarding = ["x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for"];
const alternative = /^(?:x?original|x?rewrite|xorigin|xhost|xrealhost|xurlscheme|xnextjs|xhttpmethod|xmethodoverride|forwarded)/;
const canonical = ["host", "origin", "referer", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest", "sec-fetch-user"];
const override = /^x?(estio)?(dearbuild|build|review|studiotenant|project|location|actor|session|grant|tabproof|launch|realm|edition|environment|target|route)/;

export function reviewNavigation(path: string, h: Headers) {
  const host = h.get("host");
  if (host !== "estio.co" || resolveHostBrand(host, getHostBrandConfig()) !== "estio" ||
      h.get("x-forwarded-host") !== host || h.get("x-forwarded-proto") !== "https" ||
      (h.has("x-forwarded-port") && h.get("x-forwarded-port") !== "443") ||
      (h.has("origin") && h.get("origin") !== origin) ||
      h.get("sec-fetch-mode") !== "navigate" || h.get("sec-fetch-dest") !== "document" ||
      h.get("accept")?.toLowerCase().includes("text/x-component") ||
      excluded.some(name => h.has(name))) return false;
  for (const name of h.keys()) {
    const key = name.replace(/[^a-z0-9]/g, "");
    if (canonical.some(field => key === field.replaceAll("-", "") && name !== field) ||
        key.startsWith("nextrouter") || key.includes("prefetch") || key.startsWith("xmiddleware") ||
        (key.startsWith("xforwarded") && !forwarding.includes(name)) || alternative.test(key) || override.test(key)) return false;
  }
  const site = h.get("sec-fetch-site");
  if (path === "/dearbuild") return site === "same-origin" || (site === "none" && !h.has("referer"));
  return path === "/studio/library" && site === "same-origin" && h.get("sec-fetch-user") === "?1" && h.get("referer") === origin + "/dearbuild";
}
