/**
 * Studio Trends phase 3: TikTok (Login Kit / Display API) connection calls: authorization URL, token exchange, refresh,
 * the open_id and display name, and best-effort revocation. Pure over an injected `ProviderHttp`.
 * TikTok documents PKCE for desktop and mobile only; the web flow here relies on the sealed, session-bound, single-use state
 * and the server-held client secret.
 */
import { PROVIDER_DIALOG_HOSTS, ProviderConnectionError, type ProviderHttp } from "./provider-http";
import type { ProviderClient } from "./config";
import type { ExternalAccount } from "./meta";

export interface TiktokGrant {
  accessToken: string; refreshToken: string | null; expiresAt: Date | null; refreshExpiresAt: Date | null; scopes: string[]; openId: string;
}

const MAX_TOKEN = 8192;
const OPEN_ID = /^[A-Za-z0-9_.-]{1,128}$/;
const SCOPE = /^[a-z][a-z0-9_.]{0,63}$/;
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
const seconds = (value: unknown) => (typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN);
const at = (now: Date, value: unknown) => { const s = seconds(value); return Number.isFinite(s) && s > 0 ? new Date(now.getTime() + s * 1000) : null; };

export function tiktokAuthorizeUrl(client: ProviderClient, redirectUri: string, state: string): string {
  const url = new URL(`https://${PROVIDER_DIALOG_HOSTS.tiktok}/v2/auth/authorize/`);
  url.search = new URLSearchParams({ client_key: client.clientId, scope: client.scopes.join(","), response_type: "code", redirect_uri: redirectUri, state }).toString();
  return url.href;
}

function grantFrom(value: unknown, now: Date): TiktokGrant {
  const body = record(value);
  // TikTok answers 200 with { error, error_description } on a bad code or token.
  if (!body || body.error) throw new ProviderConnectionError("rejected");
  const { access_token: accessToken, refresh_token: refreshToken, open_id: openId } = body;
  if (typeof accessToken !== "string" || !accessToken || accessToken.length > MAX_TOKEN || typeof openId !== "string" || !OPEN_ID.test(openId)
    || (refreshToken !== undefined && (typeof refreshToken !== "string" || !refreshToken || refreshToken.length > MAX_TOKEN))) throw new ProviderConnectionError("invalid_response");
  const scopes = typeof body.scope === "string" ? [...new Set(body.scope.split(",").map(s => s.trim()).filter(s => SCOPE.test(s)))].slice(0, 100) : [];
  return { accessToken, refreshToken: typeof refreshToken === "string" ? refreshToken : null, expiresAt: at(now, body.expires_in), refreshExpiresAt: at(now, body.refresh_expires_in), scopes, openId };
}

export async function exchangeTiktokCode(http: ProviderHttp, client: ProviderClient, code: string, redirectUri: string, now = new Date()): Promise<TiktokGrant> {
  return grantFrom(await http.json(TOKEN_URL, { method: "POST", form: { client_key: client.clientId, client_secret: client.clientSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri } }), now);
}

export async function refreshTiktokToken(http: ProviderHttp, client: ProviderClient, refreshToken: string, now = new Date()): Promise<TiktokGrant> {
  return grantFrom(await http.json(TOKEN_URL, { method: "POST", form: { client_key: client.clientId, client_secret: client.clientSecret, grant_type: "refresh_token", refresh_token: refreshToken } }), now);
}

/** The user's open_id and display name. Needs user.info.basic. */
export async function readTiktokAccount(http: ProviderHttp, accessToken: string, fallbackOpenId: string): Promise<ExternalAccount> {
  const body = record(await http.json("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", { headers: { Authorization: `Bearer ${accessToken}` } }));
  const user = record(record(body?.data)?.user);
  const openId = typeof user?.open_id === "string" && OPEN_ID.test(user.open_id) ? user.open_id : fallbackOpenId;
  const name = typeof user?.display_name === "string" ? user.display_name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200) || null : null;
  return { platform: "tiktok", id: openId, name, username: null, pageId: null };
}

/** Best effort: local deletion must succeed when TikTok is offline. */
export async function revokeTiktokToken(http: ProviderHttp, client: ProviderClient, token: string): Promise<void> {
  try { await http.json("https://open.tiktokapis.com/v2/oauth/revoke/", { method: "POST", form: { client_key: client.clientId, client_secret: client.clientSecret, token } }); } catch { /* ignored */ }
}
