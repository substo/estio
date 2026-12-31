/**
 * Studio Trends phase 3: the OAuth start, callback and remove handlers for Meta and TikTok, modeled on the YouTube profile flow
 * (lib/google/profile-youtube-oauth.ts): Origin check, consent form, sealed state cookie bound to the session, state consumed
 * once in SQL, no tokens in logs or redirects. Everything outside is injected (profile, database, fetcher, environment), so tests run
 * the full flow on fakes. The routes bind it in oauth-routes.ts. Redirects carry only a short status word, never provider text.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { StudioDb } from "../../db";
import { decryptStudioSecret, encryptStudioSecret, hasStudioSecretsKey } from "../../secrets";
import type { TrendsApp } from "../contract";
import { readProviderClient, trendsCallbackPath, trendsConnectionContext, providerAppSummary, type ProviderClient, type TrendsProvider } from "./config";
import { readAccessTokenForRevoke } from "./credentials";
import { exchangeMetaCode, metaAuthorizeUrl, readMetaGrant } from "./meta";
import { createProviderHttp, ProviderConnectionError, type ProviderFetcher, type ProviderHttp } from "./provider-http";
import { clearTrendsConnection, trendsOAuthRpc, type CommitConnection } from "./store";
import { exchangeTiktokCode, readTiktokAccount, revokeTiktokToken, tiktokAuthorizeUrl } from "./tiktok";

export interface TrendsOAuthProfile { brand: TrendsApp; userId: string; sessionId: string; origin: string }
export interface TrendsOAuthDeps {
  getProfile(): Promise<TrendsOAuthProfile | null>;
  db: Pick<StudioDb, "call" | "rows">;
  fetcher?: ProviderFetcher;
  http?: (provider: TrendsProvider) => ProviderHttp;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  random?: (bytes: number) => Buffer;
}

const COOKIE: Record<TrendsProvider, string> = { meta: "platform-meta-trends-oauth", tiktok: "platform-tiktok-trends-oauth" };
const MAX_FORM_BYTES = 16_384;
const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sameState = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a), "hex"), Buffer.from(hash(b), "hex"));

function cookieHeader(provider: TrendsProvider, value: string, maxAge: number, origin: string): string {
  return `${COOKIE[provider]}=${value}; Path=${trendsCallbackPath(provider)}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${origin.startsWith("https:") ? "; Secure" : ""}`;
}
function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
const back = (profile: TrendsOAuthProfile, provider: TrendsProvider, status: string) =>
  redirect(new URL(`/settings/connections/social?trends=${provider}-${status}`, profile.origin).href, cookieHeader(provider, "", 0, profile.origin));

/** Reads the form body with a hard size bound (the same bound as the YouTube start). */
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

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

function readState(raw: string | undefined, profile: TrendsOAuthProfile, provider: TrendsProvider, params: URLSearchParams, now: number, env?: Record<string, string | undefined>): string | null {
  try {
    if (!raw || raw.length > 4096 || params.getAll("state").length !== 1) return null;
    const sealed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const value = JSON.parse(decryptStudioSecret(sealed, trendsConnectionContext(profile.brand, profile.userId, provider, "oauth"), env));
    if (value.provider !== provider || value.brand !== profile.brand || value.userId !== profile.userId || value.sessionId !== profile.sessionId || value.origin !== profile.origin
      || typeof value.expires !== "number" || value.expires <= now || value.expires > now + 600_000
      || typeof value.state !== "string" || !STATE_PATTERN.test(value.state) || !sameState(value.state, params.get("state")!)) return null;
    return value.state;
  } catch { return null; }
}

export function createTrendsOAuthFlow(deps: TrendsOAuthDeps) {
  const now = () => deps.now?.() ?? new Date();
  const httpFor = (provider: TrendsProvider) => deps.http?.(provider) ?? createProviderHttp(provider, deps.fetcher);
  const redirectUri = (profile: TrendsOAuthProfile, provider: TrendsProvider) => `${profile.origin}${trendsCallbackPath(provider)}/callback`;
  const who = (profile: TrendsOAuthProfile) => ({ app: profile.brand, userId: profile.userId, sessionHash: hash(profile.sessionId) });

  async function start(provider: TrendsProvider, request: Request): Promise<Response> {
    const profile = await deps.getProfile();
    if (!profile) return new Response("Unauthorized", { status: 401 });
    if (request.headers.get("origin") !== profile.origin) return new Response("Forbidden", { status: 403 });
    const client = readProviderClient(profile.brand, provider, deps.env);
    if (!client || !hasStudioSecretsKey(deps.env)) return back(profile, provider, "not-configured");
    let form: URLSearchParams;
    try { form = await readForm(request); } catch { return back(profile, provider, "consent-required"); }
    if (form.getAll("consent").length !== 1 || form.get("consent") !== "yes") return back(profile, provider, "consent-required");
    const state = (deps.random ?? randomBytes)(32).toString("base64url");
    try { if (!await trendsOAuthRpc(deps.db, who(profile), provider, "begin", hash(state))) return back(profile, provider, "invalid-state"); }
    catch { return back(profile, provider, "not-connected"); }
    const sealed = encryptStudioSecret(JSON.stringify({ provider, brand: profile.brand, userId: profile.userId, sessionId: profile.sessionId, origin: profile.origin, state, expires: now().getTime() + 600_000 }),
      trendsConnectionContext(profile.brand, profile.userId, provider, "oauth"), deps.env);
    const target = provider === "meta" ? metaAuthorizeUrl(client, redirectUri(profile, provider), state) : tiktokAuthorizeUrl(client, redirectUri(profile, provider), state);
    return redirect(target, cookieHeader(provider, Buffer.from(JSON.stringify(sealed)).toString("base64url"), 600, profile.origin));
  }

  async function connection(provider: TrendsProvider, client: ProviderClient, profile: TrendsOAuthProfile, code: string): Promise<CommitConnection | null> {
    const http = httpFor(provider);
    const productAccess = providerAppSummary(profile.brand, provider, deps.env).productAccess;
    const redirectTo = redirectUri(profile, provider);
    if (provider === "meta") {
      const token = await exchangeMetaCode(http, client, code, redirectTo, now());
      const grant = await readMetaGrant(http, client.graphVersion, token.accessToken);
      if (!grant.scopes.length) return null;
      return { clientId: client.clientId, accessToken: token.accessToken, refreshToken: null, scopes: grant.scopes, productAccess, accountTypes: grant.accountTypes,
        accounts: grant.accounts, providerUserId: grant.providerUserId, expiresAt: token.expiresAt, refreshExpiresAt: null };
    }
    const grant = await exchangeTiktokCode(http, client, code, redirectTo, now());
    if (!grant.scopes.length) return null;
    const account = await readTiktokAccount(http, grant.accessToken, grant.openId).catch(() => ({ platform: "tiktok" as const, id: grant.openId, name: null, username: null, pageId: null }));
    return { clientId: client.clientId, accessToken: grant.accessToken, refreshToken: grant.refreshToken, scopes: grant.scopes, productAccess, accountTypes: ["tiktok_user"],
      accounts: [account], providerUserId: grant.openId, expiresAt: grant.expiresAt, refreshExpiresAt: grant.refreshExpiresAt };
  }

  async function finish(provider: TrendsProvider, request: Request): Promise<Response> {
    const profile = await deps.getProfile();
    if (!profile) return new Response("Unauthorized", { status: 401 });
    try {
      const client = readProviderClient(profile.brand, provider, deps.env);
      const params = new URL(request.url).searchParams;
      const state = readState(readCookie(request, COOKIE[provider]), profile, provider, params, now().getTime(), deps.env);
      if (!client || !state) return back(profile, provider, "invalid-state");
      if (!await trendsOAuthRpc(deps.db, who(profile), provider, "consume", hash(state))) return back(profile, provider, "invalid-state");
      const code = params.get("code");
      if (params.has("error") || params.getAll("code").length !== 1 || !code || code.length > 4096) return back(profile, provider, "not-connected");
      const stored = await connection(provider, client, profile, code);
      if (!stored) return back(profile, provider, "consent-missing");
      if (!await trendsOAuthRpc(deps.db, who(profile), provider, "commit", hash(state), stored, deps.env)) return back(profile, provider, "invalid-state");
      return back(profile, provider, "connected");
    } catch (error) {
      return back(profile, provider, error instanceof ProviderConnectionError && error.code === "unavailable" ? "unavailable" : "not-connected");
    }
  }

  async function remove(provider: TrendsProvider, request: Request): Promise<Response> {
    const profile = await deps.getProfile();
    if (!profile) return new Response("Unauthorized", { status: 401 });
    if (request.headers.get("origin") !== profile.origin) return new Response("Forbidden", { status: 403 });
    const client = readProviderClient(profile.brand, provider, deps.env);
    if (provider === "tiktok" && client) {
      // Best effort: the owner's TikTok grant is revoked when TikTok is reachable. Local deletion never waits on it.
      try {
        const token = await readAccessTokenForRevoke({ db: deps.db, env: deps.env }, profile.brand, profile.userId, provider);
        if (token) await revokeTiktokToken(httpFor(provider), client, token);
      } catch { /* ignored */ }
    }
    try { await clearTrendsConnection(deps.db, profile.brand, profile.userId, provider); } catch { return back(profile, provider, "not-removed"); }
    return back(profile, provider, "removed");
  }

  return { start, finish, remove };
}
