import type { UserRole } from "@prisma/client";

export type LocationAiKeyProvider = "openai" | "gemini";

export const MAX_MONTHLY_BUDGET_USD = 100_000;

/** Location admins in either app may manage AI settings. Impersonation is checked separately. */
export function canManageStudioAi(access: { app: "estio" | "substo"; role: UserRole }) {
  return access.role === "ADMIN";
}

/** OpenAI secret keys (project, service-account, or legacy user keys). */
export function readOpenAiKey(value: FormDataEntryValue | null): string {
  const key = typeof value === "string" ? value.trim() : "";
  if (!/^sk-[A-Za-z0-9_-]{20,300}$/.test(key)) throw new Error("Enter an OpenAI secret key that starts with sk-.");
  return key;
}
export function readGeminiKey(value: FormDataEntryValue | null) {
  const key = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9_-]{20,300}$/.test(key)) throw new Error("Enter a valid Gemini API key.");
  return key;
}

export const keyHint = (key: string) => key.slice(-4);

/** Dollars with up to two decimals → integer micro-USD. Zero disables hosted AI. */
export function readMonthlyBudget(value: FormDataEntryValue | null): number {
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) throw new Error("Enter a monthly budget in US dollars, for example 25 or 25.50.");
  const [whole, cents = ""] = text.split(".");
  const micros = Number(whole) * 1_000_000 + Number(cents.padEnd(2, "0")) * 10_000;
  if (micros > MAX_MONTHLY_BUDGET_USD * 1_000_000) throw new Error(`The monthly budget can be at most $${MAX_MONTHLY_BUDGET_USD.toLocaleString("en-US")}.`);
  return micros;
}
export function readSpendingLimits(form: FormData) {
  function optional(name: string, label: string) {
    const value = form.get(name);
    if (value === null || typeof value === "string" && !value.trim()) return null;
    try { return readMonthlyBudget(value); }
    catch { throw new Error(`Enter a valid ${label} in US dollars (0 to 100,000, with up to two decimals).`); }
  }
  return {
    monthlyMicros: readMonthlyBudget(form.get("monthlyBudget")),
    dailyMicros: optional("dailyBudget", "daily Location cap"),
    openaiMonthlyMicros: optional("openaiMonthlyBudget", "monthly OpenAI cap"),
    geminiMonthlyMicros: optional("geminiMonthlyBudget", "monthly Gemini cap"),
    paidFallbackEnabled: form.get("paidFallbackEnabled") === "on",
  };
}
export const formatUsd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

/** Confirm the key with a free read-only call before storing it. */
export async function verifyLocationAiKey(provider: LocationAiKeyProvider, key: string, fetcher: typeof fetch = fetch): Promise<"valid" | "invalid" | "unavailable"> {
  const url = provider === "gemini"
    ? "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1"
    : "https://api.openai.com/v1/models?limit=1";
  const headers: HeadersInit = provider === "gemini" ? { "x-goog-api-key": key } : { Authorization: `Bearer ${key}` };
  try {
    const response = await fetcher(url, { headers, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (response.ok) return "valid";
    if (provider === "gemini" && response.status === 400) return "invalid";
    return response.status === 401 || response.status === 403 ? "invalid" : "unavailable";
  } catch {
    return "unavailable";
  }
}
