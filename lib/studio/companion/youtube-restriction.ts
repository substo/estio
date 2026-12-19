import { PlatformRestriction } from "./automation-guard";

export function youtubeRestriction(stderr: string): PlatformRestriction | undefined {
  const verification = /sign in to confirm you.?re not a bot|confirm you.?re not a bot|\bcaptcha\b/i.test(stderr);
  const rateLimited = /HTTP (?:Error |[0-9.]+ )?429\b|\bToo Many Requests\b/i.test(stderr);
  if (!verification && !rateLimited) return undefined;
  const hint = rateLimited ? /^.*?\bRetry-After\s*:\s*([^\r\n]+)$/im.exec(stderr)?.[1] : undefined;
  return new PlatformRestriction(verification ? "verification" : "rate_limit", hint, rateLimited);
}
