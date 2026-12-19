/**
 * Studio Trends phase 3: Meta (Facebook Login) connection calls. One connection serves Instagram professional accounts
 * (reached through a Facebook Page) and Facebook Pages. Only the token exchange, the granted permission list and the
 * account list are fetched here. Pure over an injected `ProviderHttp`: no environment, no database, no network of its own.
 * The server-side web flow has no PKCE at Meta; the sealed, session-bound, single-use state protects the callback.
 */
import { PROVIDER_DIALOG_HOSTS, ProviderConnectionError, type ProviderHttp } from "./provider-http";
import type { ProviderClient } from "./config";

export interface ExternalAccount { platform: "facebook" | "instagram" | "tiktok"; id: string; name: string | null; username: string | null; pageId: string | null }
export interface MetaGrant { scopes: string[]; providerUserId: string | null; accounts: ExternalAccount[]; accountTypes: Array<"instagram_professional" | "facebook_page">; truncated: boolean }
export interface TokenGrant { accessToken: string; expiresAt: Date | null }

const MAX_TOKEN = 8192;
const MAX_ACCOUNTS = 100;
const NUMERIC_ID = /^\d{1,32}$/;
const SCOPE = /^[a-z][a-z0-9_]{0,63}$/;

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown, max = 200): string | null => {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return cleaned || null;
};
const graph = (version: string, path: string) => `https://graph.facebook.com/${version}${path}`;

export function metaAuthorizeUrl(client: ProviderClient, redirectUri: string, state: string): string {
  const url = new URL(`https://${PROVIDER_DIALOG_HOSTS.meta}/${client.graphVersion}/dialog/oauth`);
  url.search = new URLSearchParams({ client_id: client.clientId, redirect_uri: redirectUri, state, response_type: "code", scope: client.scopes.join(",") }).toString();
  return url.href;
}

function tokenFrom(value: unknown, now: Date): TokenGrant {
  const body = record(value);
  const token = body?.access_token;
  if (!body || typeof token !== "string" || !token || token.length > MAX_TOKEN || body.error) throw new ProviderConnectionError("invalid_response");
  const seconds = typeof body.expires_in === "number" ? body.expires_in : typeof body.expires_in === "string" ? Number(body.expires_in) : NaN;
  return { accessToken: token, expiresAt: Number.isFinite(seconds) && seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null };
}

/** Code for a short-lived token, then the short-lived token for a long-lived one (about 60 days). Bodies go in POST forms, never URLs. */
export async function exchangeMetaCode(http: ProviderHttp, client: ProviderClient, code: string, redirectUri: string, now = new Date()): Promise<TokenGrant> {
  const short = tokenFrom(await http.json(graph(client.graphVersion, "/oauth/access_token"), { method: "POST", form: {
    client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: redirectUri, code } }), now);
  return refreshMetaToken(http, client, short.accessToken, now);
}

/** Exchanges a still-valid token for a fresh long-lived one. */
export async function refreshMetaToken(http: ProviderHttp, client: ProviderClient, accessToken: string, now = new Date()): Promise<TokenGrant> {
  return tokenFrom(await http.json(graph(client.graphVersion, "/oauth/access_token"), { method: "POST", form: {
    grant_type: "fb_exchange_token", client_id: client.clientId, client_secret: client.clientSecret, fb_exchange_token: accessToken } }), now);
}

/** The permissions the user granted (from the provider, not from the request) and the Pages and Instagram professional accounts they hold. */
export async function readMetaGrant(http: ProviderHttp, version: string, accessToken: string): Promise<MetaGrant> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const permissions = record(await http.json(graph(version, "/me/permissions?limit=200"), { headers }));
  if (!permissions || !Array.isArray(permissions.data)) throw new ProviderConnectionError("invalid_response");
  const scopes = [...new Set(permissions.data.flatMap(entry => {
    const item = record(entry);
    return item && item.status === "granted" && typeof item.permission === "string" && SCOPE.test(item.permission) ? [item.permission] : [];
  }))].slice(0, 100);
  const me = record(await http.json(graph(version, "/me?fields=id"), { headers }));
  const providerUserId = typeof me?.id === "string" && NUMERIC_ID.test(me.id) ? me.id : null;
  const pages = record(await http.json(graph(version, `/me/accounts?fields=${encodeURIComponent("id,name,instagram_business_account{id,username,name}")}&limit=${MAX_ACCOUNTS}`), { headers }));
  if (!pages || !Array.isArray(pages.data)) throw new ProviderConnectionError("invalid_response");
  const accounts: ExternalAccount[] = [];
  for (const entry of pages.data.slice(0, MAX_ACCOUNTS)) {
    const page = record(entry);
    if (!page || typeof page.id !== "string" || !NUMERIC_ID.test(page.id)) continue;
    accounts.push({ platform: "facebook", id: page.id, name: text(page.name), username: null, pageId: page.id });
    const ig = record(page.instagram_business_account);
    if (ig && typeof ig.id === "string" && NUMERIC_ID.test(ig.id)) accounts.push({ platform: "instagram", id: ig.id, name: text(ig.name), username: text(ig.username, 100), pageId: page.id });
  }
  const accountTypes: MetaGrant["accountTypes"] = [];
  if (accounts.some(a => a.platform === "instagram")) accountTypes.push("instagram_professional");
  if (accounts.some(a => a.platform === "facebook")) accountTypes.push("facebook_page");
  const truncated = Boolean(record(pages.paging)?.next);
  return { scopes, providerUserId, accounts, accountTypes, truncated };
}
