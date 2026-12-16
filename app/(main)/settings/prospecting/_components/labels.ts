/** Plain words for the stored codes on the prospecting settings pages. Unknown codes read as words, never raw. */
const words = (code: string) => code.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());

const PLATFORMS: Record<string, string> = {
    bazaraki: "Bazaraki",
    facebook_marketplace: "Facebook Marketplace",
    instagram: "Instagram",
    spitogatos: "Spitogatos",
    custom: "Custom site",
};
export const PLATFORM_OPTIONS = Object.entries(PLATFORMS).map(([value, label]) => ({ value, label }));
export const platformLabel = (code: string | null | undefined) => (code ? PLATFORMS[code] ?? words(code) : "Unknown");

export const FREQUENCY_OPTIONS = [
    { value: "hourly", label: "Every hour" },
    { value: "every_6h", label: "Every 6 hours" },
    { value: "daily", label: "Every day" },
    { value: "weekly", label: "Every week" },
];
export const frequencyLabel = (code: string | null | undefined) => FREQUENCY_OPTIONS.find((o) => o.value === code)?.label ?? (code ? words(code) : "Not set");

export const EXTRACTION_OPTIONS = [
    { value: "css_selectors", label: "Strict CSS selectors" },
    { value: "ai_extraction", label: "AI extraction" },
    { value: "hybrid", label: "Hybrid (CSS first, AI as backup)" },
];
export const extractionLabel = (code: string | null | undefined) => EXTRACTION_OPTIONS.find((o) => o.value === code)?.label ?? (code ? words(code) : "Not set");

export const STRATEGY_OPTIONS = [
    { value: "shallow_duplication", label: "Shallow (safe)" },
    { value: "deep_extraction", label: "Deep (opens each listing, heavier)" },
];

export const SELLER_OPTIONS = [
    { value: "individual", label: "Private sellers" },
    { value: "agency", label: "Agencies" },
    { value: "all", label: "All sellers" },
];

export const CREDENTIAL_STATUS_OPTIONS = [
    { value: "active", label: "Active (in rotation)" },
    { value: "rate_limited", label: "Rate limited (cooling down)" },
    { value: "banned", label: "Banned (do not use)" },
    { value: "locked", label: "Locked" },
    { value: "needs_auth", label: "Needs sign-in (session expired)" },
];
const CREDENTIAL_STATUS: Record<string, { label: string; tone: "ok" | "warn" | "neutral" }> = {
    active: { label: "Active", tone: "ok" },
    rate_limited: { label: "Cooling down", tone: "warn" },
    banned: { label: "Banned", tone: "warn" },
    locked: { label: "Locked", tone: "warn" },
    needs_auth: { label: "Needs sign-in", tone: "warn" },
};
export const credentialStatus = (code: string | null | undefined) => CREDENTIAL_STATUS[code ?? ""] ?? { label: code ? words(code) : "Unknown", tone: "neutral" as const };

export const syncStatusLabel = (code: string | null | undefined) =>
    code === "success" ? "worked" : code === "failed" || code === "error" ? "failed" : code ? words(code).toLowerCase() : "unknown";
