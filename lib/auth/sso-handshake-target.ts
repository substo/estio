import "server-only";
import { isPublicSiteDomainAuthorized } from "@/lib/public-site-domains/service";
import { parseSsoHandshakeTarget } from "./sso-handshake-target-policy";

/**
 * Return the redirect URL only when it points to a verified tenant public-site domain.
 * Return null for anything else, so the handshake never issues a ticket to an unknown origin.
 */
export async function resolveSsoHandshakeTarget(rawRedirectUrl: string): Promise<URL | null> {
    const url = parseSsoHandshakeTarget(rawRedirectUrl);
    if (!url) return null;
    if (!(await isPublicSiteDomainAuthorized(url.hostname))) return null;
    return url;
}
