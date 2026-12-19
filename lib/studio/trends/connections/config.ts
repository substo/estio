/**
 * Studio Trends phase 3: per-app provider configuration for Meta (Facebook Login) and TikTok (Login Kit / Display API).
 *
 * Read from the server environment only. Product access, scopes and approval are declared here, never taken from the client.
 * Missing app id/secret is "not configured": the connect button does not appear and no connection can load as working.
 *
 *   STUDIO_TRENDS_META_<APP>_APP_ID, _APP_SECRET            required (APP = ESTIO or SUBSTO)
 *   STUDIO_TRENDS_META_<APP>_PRODUCT_ACCESS                 optional, comma list, e.g. page_public_content_access
 *   STUDIO_TRENDS_META_<APP>_SCOPES                         optional, comma list, a subset of META_ALLOWED_SCOPES
 *   STUDIO_TRENDS_META_<APP>_APPROVAL                       "approved" once Meta app review passed; anything else is pending
 *   STUDIO_TRENDS_META_GRAPH_VERSION                        optional, e.g. v24.0
 *   STUDIO_TRENDS_TIKTOK_<APP>_CLIENT_KEY, _CLIENT_SECRET   required
 *   STUDIO_TRENDS_TIKTOK_<APP>_PRODUCT_ACCESS               optional, e.g. display_api (declared once the product is approved)
 *   STUDIO_TRENDS_TIKTOK_<APP>_APPROVAL                     "approved" once TikTok approved the app; anything else is pending
 *
 * Secrets are returned only by the `*Secret` readers used by the OAuth modules. The summary type never carries one.
 */
import { DEFAULT_META_GRAPH_VERSION, assertGraphVersion } from "../http/read-only-fetch";
import type { TrendsApp } from "../contract";

type Env = Record<string, string | undefined>;
export type TrendsProvider = "meta" | "tiktok";

/** Scopes Studio may ask for. A configured override must stay inside this list. */
export const META_ALLOWED_SCOPES = [
  "public_profile", "instagram_basic", "pages_show_list", "pages_read_engagement", "instagram_manage_insights", "read_insights",
] as const;
export const META_DEFAULT_SCOPES: readonly string[] = ["instagram_basic", "pages_show_list", "pages_read_engagement"];
export const TIKTOK_SCOPES: readonly string[] = ["user.info.basic", "video.list"];
const PRODUCT_ACCESS_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const TOKEN = /^[\x21-\x7e]{1,512}$/;

const upper = (app: TrendsApp) => app.toUpperCase();
const clean = (value: string | undefined) => (typeof value === "string" ? value.trim() : "");
const list = (value: string | undefined) => [...new Set(clean(value).split(",").map(part => part.trim()).filter(Boolean))];

export interface ProviderAppSummary {
  provider: TrendsProvider;
  app: TrendsApp;
  configured: boolean;
  clientId: string | null;
  scopes: readonly string[];
  productAccess: readonly string[];
  approval: "approved" | "pending";
  graphVersion: string | null;
}

export function providerAppSummary(app: TrendsApp, provider: TrendsProvider, env: Env = process.env): ProviderAppSummary {
  const base = `STUDIO_TRENDS_${provider.toUpperCase()}_${upper(app)}`;
  const clientId = clean(env[provider === "meta" ? `${base}_APP_ID` : `${base}_CLIENT_KEY`]);
  const secret = clean(env[provider === "meta" ? `${base}_APP_SECRET` : `${base}_CLIENT_SECRET`]);
  const productAccess = list(env[`${base}_PRODUCT_ACCESS`]).filter(value => PRODUCT_ACCESS_PATTERN.test(value));
  let scopes: readonly string[] = provider === "tiktok" ? TIKTOK_SCOPES : META_DEFAULT_SCOPES;
  if (provider === "meta") {
    const requested = list(env[`${base}_SCOPES`]);
    if (requested.length && requested.every(scope => (META_ALLOWED_SCOPES as readonly string[]).includes(scope))) scopes = requested;
  }
  let graphVersion: string | null = null;
  if (provider === "meta") {
    try { graphVersion = assertGraphVersion(clean(env.STUDIO_TRENDS_META_GRAPH_VERSION) || DEFAULT_META_GRAPH_VERSION); } catch { graphVersion = DEFAULT_META_GRAPH_VERSION; }
  }
  const configured = TOKEN.test(clientId) && TOKEN.test(secret);
  return {
    provider, app, configured, clientId: configured ? clientId : null, scopes, productAccess,
    approval: clean(env[`${base}_APPROVAL`]).toLowerCase() === "approved" ? "approved" : "pending", graphVersion,
  };
}

/** For the connection source: the client id and product access, or null when not configured. */
export function readProviderAppConfig(app: TrendsApp, provider: TrendsProvider, env: Env = process.env) {
  const summary = providerAppSummary(app, provider, env);
  return summary.configured && summary.clientId ? { clientId: summary.clientId, productAccess: summary.productAccess } : null;
}

export interface ProviderClient { clientId: string; clientSecret: string; scopes: readonly string[]; graphVersion: string }
/** The OAuth client including its secret. Server code in the OAuth modules only. */
export function readProviderClient(app: TrendsApp, provider: TrendsProvider, env: Env = process.env): ProviderClient | null {
  const summary = providerAppSummary(app, provider, env);
  if (!summary.configured || !summary.clientId) return null;
  const base = `STUDIO_TRENDS_${provider.toUpperCase()}_${upper(app)}`;
  return { clientId: summary.clientId, clientSecret: clean(env[provider === "meta" ? `${base}_APP_SECRET` : `${base}_CLIENT_SECRET`]), scopes: summary.scopes, graphVersion: summary.graphVersion ?? DEFAULT_META_GRAPH_VERSION };
}

/** The encryption context binds a token to its app, user, provider and purpose. */
export const trendsConnectionContext = (app: TrendsApp, userId: string, provider: TrendsProvider, purpose: "access" | "refresh" | "oauth") =>
  `platform:trends:${provider}:${app}:${userId}:${purpose}`;

export const trendsCallbackPath = (provider: TrendsProvider) => `/account/connections/${provider}-trends`;
