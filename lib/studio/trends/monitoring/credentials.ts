/**
 * Studio Trends phase 3: credentials for one monitor run.
 *
 * Runs only after the authority issued the grants. Reads, never stores:
 * - Meta and TikTok: `readTrendsCredential` (decrypts, refreshes, checks the connection version the grant was issued for).
 * - YouTube own channel: the owner's profile OAuth (`readProfileYoutubeAccess`), bound to the connection version.
 * - YouTube public channel: the app's API key from `YOUTUBE_DATA_API_KEY`. A missing key is "not configured": a permanent pause,
 *   never a working connection and never a silent fallback to another credential.
 *
 * Every failure is a `MonitorRunError` with a classified, text-free `MonitorFailure` (nothing from a provider or a ciphertext).
 */
import { readProfileYoutubeAccess } from "../../../google/profile-youtube-credentials";
import { YoutubeError } from "../../../google/youtube-api";
import type { StudioDb } from "../../db";
import { connectionOwnerFromId } from "../connection-sources";
import { providerAppSummary } from "../connections/config";
import { readTrendsCredential, TrendsCredentialError } from "../connections/credentials";
import { readStoredConnections } from "../connections/store";
import { MonitorRunError, PAUSE_REASONS, type MonitorFailure } from "./errors";
import type { RunRequirements } from "./adapters";
import type { MonitorRunInput } from "./types";

export interface MonitorCredentials {
  token?: string;
  apiKey?: string;
  /** Instagram: the connected professional account's own user id (the caller of Business Discovery). */
  callerAccountId?: string;
  metaGraphVersion?: string;
}

export const NOT_CONFIGURED_REASON = "not_configured";

type Env = Record<string, string | undefined>;
export interface CredentialDeps {
  db: StudioDb;
  /** Used only for token refresh calls to the provider's own token endpoint. */
  fetcher?: typeof fetch;
  now?: () => Date;
  env?: Env;
  /** Test seams. */
  readTrendsCredential?: typeof readTrendsCredential;
  readYoutubeAccess?: typeof readProfileYoutubeAccess;
}

const fail = (code: MonitorFailure["code"], reason: string, pauseReason: string | null, retryable = false): MonitorRunError =>
  new MonitorRunError({ code, retryable, retryAfterSeconds: null, pauseReason, calls: 0, reason });

/** Resolve the credential for a run. Throws `MonitorRunError`. `requirements` comes from `grantRequirements(monitor)`. */
export async function resolveMonitorCredentials(deps: CredentialDeps, monitor: MonitorRunInput, requirements: RunRequirements): Promise<MonitorCredentials> {
  const env = deps.env ?? process.env;
  if (requirements.credential === "apiKey") {
    const key = env.YOUTUBE_DATA_API_KEY?.trim();
    // Not configured is permanent until an operator sets the key and an admin resumes the monitor.
    if (!key) throw fail("auth", "api_key_not_configured", NOT_CONFIGURED_REASON);
    return { apiKey: key };
  }
  const owner = monitor.connectionId ? connectionOwnerFromId(monitor.connectionId) : null;
  if (!owner || owner.app !== monitor.app || owner.platform !== monitor.platform) throw fail("auth", "connection_missing", PAUSE_REASONS.connection);

  if (monitor.platform === "youtube") {
    try {
      const read = deps.readYoutubeAccess ?? readProfileYoutubeAccess;
      const access = await read(deps.db, { brand: monitor.app, userId: owner.ownerUserId }, monitor.connectionVersion ?? undefined, deps.fetcher ?? fetch);
      return { token: access.token };
    } catch (error) {
      if (error instanceof MonitorRunError) throw error;
      if (error instanceof YoutubeError && ["google_reconnect", "youtube_not_connected", "profile_key_unavailable"].includes(error.code)) {
        throw fail("auth", "reconnect_required", PAUSE_REASONS.connection);
      }
      throw fail("transient", "credential_unavailable", null, true);
    }
  }

  try {
    let callerAccountId: string | undefined;
    if (monitor.scope === "own_account" || requirements.needsCallerAccountId) {
      const provider = monitor.platform === "tiktok" ? "tiktok" : "meta";
      const stored = (await readStoredConnections(deps.db, monitor.app, owner.ownerUserId)).find(
        row => row.provider === provider && row.status === "active" && row.version === monitor.connectionVersion,
      );
      const accounts = stored?.accounts.filter(account => account?.platform === monitor.platform) ?? [];
      const target = monitor.scope === "rival_public" ? accounts[0] : accounts.find(account =>
        account.id === monitor.externalAccountId || (monitor.platform === "instagram" && typeof account.username === "string" &&
          account.username.toLowerCase() === monitor.externalAccountId.toLowerCase()),
      );
      if (!target) throw fail("permission", "connection_account_mismatch", "connection_account_mismatch");
      if (monitor.platform === "instagram") {
        if (!/^\d{1,30}$/.test(target.id)) throw fail("auth", "no_instagram_account", PAUSE_REASONS.connection);
        callerAccountId = target.id;
      }
    }
    const read = deps.readTrendsCredential ?? readTrendsCredential;
    const credential = await read(
      { db: deps.db, ...(deps.fetcher ? { fetcher: deps.fetcher } : {}), ...(deps.now ? { now: deps.now } : {}), env },
      { app: monitor.app, ownerUserId: owner.ownerUserId, platform: monitor.platform, expectedVersion: monitor.connectionVersion },
    );
    const metaGraphVersion = monitor.platform !== "tiktok" ? providerAppSummary(monitor.app, "meta", env).graphVersion ?? undefined : undefined;
    return { token: credential.accessToken, metaGraphVersion, callerAccountId };
  } catch (error) {
    if (error instanceof MonitorRunError) throw error;
    if (error instanceof TrendsCredentialError) {
      if (error.code === "not_configured") throw fail("auth", "provider_not_configured", NOT_CONFIGURED_REASON);
      if (error.code === "needs_reconnect") throw fail("auth", "reconnect_required", PAUSE_REASONS.connection);
      if (error.code === "version_changed") throw fail("auth", "connection_changed", "connection_changed");
      throw fail("transient", "credential_unavailable", null, true);
    }
    throw fail("transient", "credential_unavailable", null, true);
  }
}
