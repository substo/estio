import type { StudioDeviceSummary } from "@/lib/studio/devices";

export const buttonClass = "fm-btn";
export const primaryButtonClass = "fm-btn fm-btn--primary";
export const inputClass = "fm-field mt-1";
export const endpoint = "/api/studio/settings/devices";
export type Provider = "codex" | "claude";
export type ProviderReport = { installed?: boolean; authenticated?: boolean; ready?: boolean; version?: string; models?: string[]; loginMethod?: string };
export const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function providerReport(device: StudioDeviceSummary, provider: Provider): ProviderReport { return record(device.capabilities[provider]) as ProviderReport; }
