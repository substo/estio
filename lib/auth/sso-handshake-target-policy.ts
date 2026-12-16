/** Pure rules for the SSO handshake target. No database access, so tests run without DATABASE_URL. */

const PRIMARY_HOSTNAMES = new Set(["estio.co", "www.estio.co"]);

/**
 * Parse a raw redirect URL. Return the URL only when it is a plain https
 * satellite-domain URL: absolute, no credentials, default port, not the primary domain.
 */
export function parseSsoHandshakeTarget(rawRedirectUrl: string): URL | null {
    let url: URL;
    try {
        url = new URL(rawRedirectUrl);
    } catch {
        return null;
    }
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port) return null;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!hostname || PRIMARY_HOSTNAMES.has(hostname)) return null;
    return url;
}
