import { join } from "node:path";
import { z } from "zod";
import { appOrigin, defaultConfigDir, privateDirectory, loadStoredConfig } from "./config";
import { createKeychainStore } from "./keychain";
import type { ProcessRunner } from "./process";

const profileId = z.string().uuid().regex(/^[a-f0-9-]+$/);
export function subscriptionOrigin(value: string) {
  const origin = appOrigin(value);
  if (!["https://estio.co", "https://substo.com"].includes(origin)) throw Error("invalid_app_origin");
  return origin;
}

// Each server-issued device ID gets its own private directory and Keychain
// service, even for two Locations on the same origin. Leave the primary intact.
export async function subscriptionProfile(id: string, root = defaultConfigDir(), run?: ProcessRunner) {
  const key = profileId.parse(id);
  const parent = join(root, "profiles");
  const dir = join(parent, key);
  for (const path of [root, parent, dir]) await privateDirectory(path);
  return { dir, store: createKeychainStore(run, undefined, key) };
}

export async function loadSubscriptionProfile(id: string, root = defaultConfigDir(), run?: ProcessRunner) {
  const { dir, store } = await subscriptionProfile(id, root, run);
  const { config, legacyToken } = await loadStoredConfig(dir);
  if (legacyToken || config.deviceId !== id || config.origin !== subscriptionOrigin(config.origin)) throw Error("not_paired");
  const token = await store.read(config.origin);
  if (!token) throw Error("device_token_missing");
  return { config, credentials: { origin: config.origin, token } };
}
