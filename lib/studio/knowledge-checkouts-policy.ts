import { CONFIG_REPOSITORY_PATH_MAX, type StudioDeviceConfig } from "./devices-policy";

export const MAX_ALLOWED_CHECKOUTS = 20;
export interface ProjectCandidateView { path: string; name: string; lastActiveAt: string; githubRepo?: string }
export type CheckoutAvailability = "ready" | "no_mac" | "offline" | "update_needed";

/** Next allowlist for the saved Mac setup. Reported checkouts are kept so a hand-edited repositories.json is never silently dropped. */
export function nextCheckoutAllowlist(input: { config: readonly string[] | undefined; reported: readonly string[]; candidates: readonly string[];
  change: { allow: string } | { remove: string } }): { ok: true; paths: string[] } | { ok: false; error: string } {
  const current = [...new Set([...(input.config ?? []), ...input.reported])];
  if ("remove" in input.change) {
    const { remove } = input.change;
    return { ok: true, paths: current.filter(path => path !== remove) };
  }
  const { allow } = input.change;
  if (current.includes(allow)) return { ok: true, paths: current };
  if (!input.candidates.includes(allow)) return { ok: false, error: "Choose a project your Mac found. Refresh the list if it is missing." };
  if (allow.length > CONFIG_REPOSITORY_PATH_MAX) return { ok: false, error: "This project path is too long to allow from here." };
  if (current.length >= MAX_ALLOWED_CHECKOUTS) return { ok: false, error: "You can allow up to 20 projects. Remove one first." };
  return { ok: true, paths: [...current, allow] };
}

export function withCheckoutAllowlist(config: StudioDeviceConfig, paths: string[]): StudioDeviceConfig {
  return { ...config, knowledgeRepositories: paths };
}

export function checkoutAvailability(device: { online: boolean; manageVersion: boolean } | null): CheckoutAvailability {
  return !device ? "no_mac" : !device.online ? "offline" : !device.manageVersion ? "update_needed" : "ready";
}
