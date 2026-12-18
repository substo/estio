/**
 * Studio Trends phase 3: the only way connection code reaches a provider. A fixed host list per provider, https only, no
 * redirects, a timeout and a response size bound. The fetcher is injected so tests use fakes and never touch the network.
 * Errors carry a code and never the URL, request body, response body or a token.
 */
export type ProviderFetcher = (url: string, init: { method: "GET" | "POST" | "DELETE"; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect: "error"; cache: "no-store" }) => Promise<Response>;

export const PROVIDER_HOSTS = { meta: ["graph.facebook.com"], tiktok: ["open.tiktokapis.com"] } as const;
/** Hosts the browser is sent to (never fetched by the server). */
export const PROVIDER_DIALOG_HOSTS = { meta: "www.facebook.com", tiktok: "www.tiktok.com" } as const;
const MAX_RESPONSE_BYTES = 262_144;

export type ProviderErrorCode = "unreachable" | "rejected" | "unavailable" | "invalid_response" | "blocked";
export class ProviderConnectionError extends Error {
  constructor(public readonly code: ProviderErrorCode, public readonly status: number | null = null) { super(`Provider request failed (${code}).`); this.name = "ProviderConnectionError"; }
}

export const defaultProviderFetcher: ProviderFetcher = (url, init) => fetch(url, init);

export interface ProviderHttp { json(url: string, init?: { method?: "GET" | "POST" | "DELETE"; headers?: Record<string, string>; form?: Record<string, string> }): Promise<unknown> }

export function createProviderHttp(provider: keyof typeof PROVIDER_HOSTS, fetcher: ProviderFetcher = defaultProviderFetcher): ProviderHttp {
  return {
    async json(rawUrl, init = {}) {
      let url: URL;
      try { url = new URL(rawUrl); } catch { throw new ProviderConnectionError("blocked"); }
      if (url.protocol !== "https:" || url.username || url.password || url.port || !(PROVIDER_HOSTS[provider] as readonly string[]).includes(url.hostname)) throw new ProviderConnectionError("blocked");
      const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
      let body: string | undefined;
      if (init.form) { body = new URLSearchParams(init.form).toString(); headers["Content-Type"] = "application/x-www-form-urlencoded"; }
      let response: Response;
      try {
        response = await fetcher(url.href, { method: init.method ?? (body ? "POST" : "GET"), headers, ...(body ? { body } : {}), signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store" });
      } catch { throw new ProviderConnectionError("unreachable"); }
      let text: string;
      try { text = await response.text(); } catch { throw new ProviderConnectionError("invalid_response", response.status); }
      if (text.length > MAX_RESPONSE_BYTES) throw new ProviderConnectionError("invalid_response", response.status);
      if (response.status >= 500) throw new ProviderConnectionError("unavailable", response.status);
      let value: unknown;
      try { value = JSON.parse(text); } catch { throw new ProviderConnectionError(response.ok ? "invalid_response" : "rejected", response.status); }
      // Both providers can answer 200 with an error object; callers read it, but a non-2xx is always a rejection.
      if (!response.ok) throw new ProviderConnectionError(response.status === 429 ? "unavailable" : "rejected", response.status);
      return value;
    },
  };
}
