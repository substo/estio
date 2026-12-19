/**
 * Studio Trends phase 5 (subtask 2): the companion's dedicated Trends browser profile.
 *
 * One folder under the companion's application-support area, separate from the user's own Chrome profile and from the YouTube search profile.
 * The user signs in to platforms directly in the window that opens on it. The companion never copies cookies or another profile into it, never
 * reads its cookie store and never types a credential. A random id kept in the folder identifies this profile to the server: when the folder
 * is deleted or replaced, the id changes, and the server ends the active lease and asks the user to approve again.
 */
import { constants, readFileSync } from "node:fs";
import { lstat, mkdir, open, realpath, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { isProfileId, type TrendsBrowserProfileState } from "../trends/devices/companion";

export const PROFILE_IDENTITY_FILE = "estio-trends-profile.json";
export const CONTROL_SOCKET_FILE = "estio-control.sock";

export function trendsBrowserProfile(home = homedir(), env: Record<string, string | undefined> = process.env): string {
  return env.STUDIO_TRENDS_PROFILE?.trim() || join(home, "Library", "Application Support", "Estio Studio", "trends-browser");
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/**
 * The profile must be its own folder. It may not be, or sit inside, the user's Chrome or Chromium folders or the YouTube profile, and no
 * such folder may sit inside it. (Chrome also refuses remote debugging on its default folder: the correct boundary.)
 */
export function assertSafeTrendsProfile(dir: string, options: { home?: string; youtubeProfile?: string } = {}): string {
  const home = options.home ?? homedir();
  const target = resolve(dir);
  const forbidden = [
    join(home, "Library", "Application Support", "Google", "Chrome"),
    join(home, "Library", "Application Support", "Google", "Chrome Beta"),
    join(home, "Library", "Application Support", "Chromium"),
    join(home, "Library", "Application Support", "Microsoft Edge"),
    join(home, "Library", "Application Support", "BraveSoftware"),
    options.youtubeProfile ?? join(home, "Library", "Application Support", "Estio Studio", "youtube-browser"),
  ].map(path => resolve(path));
  if (target === resolve(home) || target === resolve("/") || forbidden.some(path => inside(target, path) || inside(path, target))) throw new Error("unsafe_trends_profile");
  return target;
}

export interface ProfileIdentity { state: TrendsBrowserProfileState; id: string | null }
const MISSING: ProfileIdentity = { state: "missing", id: null };

/** Sync and tiny on purpose: the heartbeat reads it. A missing or malformed file reports `missing`. */
export function readProfileIdentitySync(dir: string): ProfileIdentity {
  try {
    const raw = readFileSync(join(dir, PROFILE_IDENTITY_FILE), "utf8");
    if (raw.length > 512) return MISSING;
    const value = JSON.parse(raw) as { version?: unknown; id?: unknown };
    return value.version === 1 && isProfileId(value.id) ? { state: "ready", id: value.id } : MISSING;
  } catch { return MISSING; }
}

async function privateFolder(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) throw new Error("unsafe_trends_profile");
}

/** Creates the folder and its identity on first use. Keeps the id when it exists. Never reads inside Chrome's own files. */
export async function ensureProfileIdentity(dir: string, options: { home?: string; youtubeProfile?: string } = {}): Promise<ProfileIdentity & { id: string }> {
  const target = assertSafeTrendsProfile(dir, options);
  await privateFolder(target);
  const existing = readProfileIdentitySync(target);
  if (existing.state === "ready" && existing.id) return { state: "ready", id: existing.id };
  const id = randomUUID();
  const temp = join(target, `.pending-${randomUUID()}`);
  try {
    const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await file.writeFile(JSON.stringify({ version: 1, id, createdAt: new Date().toISOString() })); await file.sync(); } finally { await file.close(); }
    await rename(temp, join(target, PROFILE_IDENTITY_FILE));
  } finally { await rm(temp, { force: true }); }
  return { state: "ready", id };
}

/** A resolved path with symlinks removed, for callers that compare folders. */
export const profilePath = async (dir: string) => realpath(dir).catch(() => resolve(dir));
