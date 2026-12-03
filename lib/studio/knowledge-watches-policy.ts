import { createHash } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { KnowledgeWatchSource, KnowledgeWatch } from "./knowledge-base";
import { type KnowledgeAuthority } from "./knowledge-base-policy";
import { parsePublicUrl } from "../web/fetch-public-page";
import { libraryImportTarget } from "./library-import-metadata";

import { codeRef, readCodeTarget } from "./knowledge-code-policy";
import { CONVERSATION_AGENTS, CONVERSATION_WINDOWS, type ConversationAgent, type ConversationWindow } from "./knowledge-conversations-policy";

export const WATCH_SOURCE_LABELS: Record<KnowledgeWatchSource, string> = {
  youtube_channel: "YouTube channel", web_page: "Web page", web_section: "Website section",
  rss: "RSS or Atom feed", youtube_comments: "YouTube comments", repository_docs: "Repository docs", agent_conversations: "AI coding chats", code_changes: "Code and commits",
};
export const WATCH_CADENCES = [6, 24, 168] as const;
export type WatchCadence = typeof WATCH_CADENCES[number];
export const WATCH_AUTHORITIES = ["official", "internal", "expert", "community"] as const;
export const DEFAULT_REPOSITORY_GLOBS = ["documentation/**/*.md", "README.md"];
export const MAX_WATCH_ITEMS = 200;
export const MAX_SECTION_PAGES = 25;
export const MAX_WATCH_TEXT = 40_000;

export interface WatchConfiguration {
  sourceType: KnowledgeWatchSource;
  target: KnowledgeWatch["target"];
  cadenceHours: WatchCadence;
  authority?: KnowledgeAuthority;
  trustAutoApply?: boolean;
}

export function normalizeWatchUrl(input: unknown): string {
  if (typeof input !== "string" || input.length > 2048) throw new Error("Enter a public URL.");
  const url = parsePublicUrl(input.trim());
  url.hostname = url.hostname.replace(/\.$/, "");
  if (!url.hostname.includes(".") || /^(?:\d+\.){3}\d+$|\.(?:localhost|local|internal|test|invalid|home\.arpa)$/i.test(url.hostname)) {
    throw new Error("Enter a public URL.");
  }
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_|fbclid$|gclid$|igsh$)/i.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

const channelPattern = /^UC[\w-]{22}$/;
export function defaultWatchAuthority(type: KnowledgeWatchSource): KnowledgeAuthority {
  if (type === "code_changes" || type === "agent_conversations") return "internal";
  if (type === "youtube_comments") return "community";
  return "expert";
}

export function readWatchCadence(input: unknown): WatchCadence {
  if (input === 6 || input === 24 || input === 168) return input;
  throw new Error("Choose a cadence of 6 hours, 24 hours or 7 days.");
}

function readCheckoutPath(target: WatchConfiguration["target"]) {
  const { repoPath } = target;
  if (typeof repoPath !== "string" || !repoPath.startsWith("/") || repoPath.length > 1024 ||
      /[\x00-\x1f\x7f]/.test(repoPath) || repoPath.split("/").includes("..")) {
    throw new Error("Enter the repository’s absolute path on your Mac.");
  }
  return repoPath.replace(/\/+$/, "") || "/";
}

export function readRepositoryTarget(target: WatchConfiguration["target"]) {
  const repoPath = readCheckoutPath(target);
  const includeGlobs = target.includeGlobs?.length ? target.includeGlobs : DEFAULT_REPOSITORY_GLOBS;
  if (!Array.isArray(includeGlobs) || includeGlobs.length > 12 || includeGlobs.some(glob =>
    typeof glob !== "string" || glob.length > 160 || !glob.endsWith(".md") ||
    glob.split("/").some(part => !/^[\w*?-][\w.*?-]*$/.test(part)))) {
    throw new Error("Use up to 12 relative Markdown globs, such as documentation/**/*.md.");
  }
  return { repoPath, includeGlobs: [...new Set(includeGlobs)] };
}

export function readConversationTarget(target: WatchConfiguration["target"]) {
  const repoPath = readCheckoutPath(target);
  const { agents, backfillDays } = target;
  if (!Array.isArray(agents) || agents.length < 1 || agents.length > CONVERSATION_AGENTS.length ||
      agents.some(agent => !CONVERSATION_AGENTS.includes(agent))) throw new Error("Choose at least one coding agent.");
  if (!CONVERSATION_WINDOWS.some(days => days === backfillDays)) throw new Error("Choose a backfill window.");
  const branch = target.branch;
  if (branch !== undefined && branch !== "" && !codeRef.safeParse(branch).success) throw new Error("Enter a valid branch name.");
  if (target.includeCommits !== undefined && typeof target.includeCommits !== "boolean") throw new Error("Choose whether to include commit history.");
  return { repoPath, agents: CONVERSATION_AGENTS.filter(agent => (agents as ConversationAgent[]).includes(agent)), backfillDays: backfillDays as ConversationWindow,
    ...(typeof branch === "string" && branch ? { branch } : {}), ...(target.includeCommits === undefined ? {} : { includeCommits: target.includeCommits === true }) };
}

export function readWatchConfiguration(input: WatchConfiguration) {
  const { sourceType, trustAutoApply = false } = input;
  if (!Object.hasOwn(WATCH_SOURCE_LABELS, sourceType)) throw new Error("Choose a source type.");
  const fallback = defaultWatchAuthority(sourceType);
  const authority = input.authority ?? fallback;
  if (!(WATCH_AUTHORITIES as readonly string[]).includes(authority) ||
      (["youtube_comments", "repository_docs", "agent_conversations", "code_changes"].includes(sourceType) && authority !== fallback)) {
    throw new Error("Choose a valid authority for this source.");
  }
  if (typeof trustAutoApply !== "boolean") throw new Error("Choose a valid approval mode.");
  const cadenceHours = readWatchCadence(input.cadenceHours);
  const target = readWatchTarget(sourceType, input.target);
  return { sourceType, authority, cadenceHours, trustAutoApply, target };
}

function readWatchTarget(sourceType: KnowledgeWatchSource, target: WatchConfiguration["target"]) {
  if (sourceType === "code_changes") return readCodeTarget(target);
  if (sourceType === "repository_docs") return readRepositoryTarget(target);
  if (sourceType === "agent_conversations") return readConversationTarget(target);
  if (sourceType === "youtube_channel" || sourceType === "youtube_comments") {
    const value = typeof target.url === "string" ? target.url.trim() : "";
    const channelId = target.channelId ?? (channelPattern.test(value) ? value : undefined);
    const parsed = channelId ? null : libraryImportTarget(value, "youtube");
    const id = channelId ?? (parsed?.kind === "channel" ? new URL(parsed.url).pathname.match(/^\/channel\/(UC[\w-]{22})$/)?.[1] : undefined);
    if (typeof id === "string" && channelPattern.test(id)) return { channelId: id, url: `https://www.youtube.com/channel/${id}` };
    if (sourceType === "youtube_comments" && parsed?.videoId) return { url: parsed.url, videoId: parsed.videoId };
    throw new Error("Enter an approved YouTube channel ID or /channel/ URL.");
  }
  const url = normalizeWatchUrl(target.url);
  if (sourceType !== "web_section") return { url };
  const path = new URL(url).pathname;
  const defaultPrefix = /\.xml$/i.test(path) ? "/" : path.replace(/\/$/, "") || "/";
  const requested = typeof target.includePathPrefix === "string" ? target.includePathPrefix.trim() : "";
  if (requested && (!requested.startsWith("/") || requested.startsWith("//") || /[?#\\]|%2f|%5c/i.test(requested) || requested.length > 500)) {
    throw new Error("Enter a path prefix such as /docs.");
  }
  const includePathPrefix = new URL(requested || defaultPrefix, url).pathname.replace(/\/$/, "") || "/";
  return { url, includePathPrefix };
}

export function normalizeEvidenceText(text: string) {
  return text.replace(/\u0000/g, "").normalize("NFC").split(/\r?\n/)
    .map(line => line.replace(/[^\S\n]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, MAX_WATCH_TEXT);
}

export const watchFingerprint = (text: string) => createHash("sha256").update(text).digest("hex");

export function watchDiffHint(before: string, after: string) {
  if (before === after) return null;
  let start = 0;
  let end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return {
    offset: start,
    removed: before.slice(start, before.length - end).slice(0, 500),
    added: after.slice(start, after.length - end).slice(0, 500),
  };
}

export function sectionUrl(value: string, base: string, origin: string, prefix: string): string | null {
  try {
    const url = new URL(normalizeWatchUrl(new URL(value, base).href));
    const pathname = url.pathname;
    if (url.origin !== origin || /%2f|%5c/i.test(pathname) ||
        (prefix !== "/" && pathname !== prefix && !pathname.startsWith(`${prefix}/`))) return null;
    url.search = "";
    return url.href;
  } catch { return null; }
}

const xmlParser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false, processEntities: false });
const asList = <T>(value: T | T[] | undefined): T[] => value === undefined ? [] : Array.isArray(value) ? value : [value];
function readXml(xml: string) {
  if (!xml || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) throw new Error("Invalid feed or sitemap XML.");
  return xmlParser.parse(xml);
}

export function parseWatchSitemap(xml: string) {
  const document = readXml(xml);
  const urls = (rows: unknown) => asList(rows).flatMap(row => {
    const loc = (row as { loc?: unknown } | null)?.loc;
    return typeof loc === "string" ? [loc.replace(/&amp;/g, "&")] : [];
  });
  return { pages: urls(document.urlset?.url), sitemaps: urls(document.sitemapindex?.sitemap) };
}

export function parseWatchFeed(xml: string, base: string) {
  const document = readXml(xml);
  if (!document.rss && !document.feed && !document.RDF) throw new Error("The source did not return RSS or Atom.");
  const entries = asList<Record<string, unknown>>(document.rss?.channel?.item ?? document.feed?.entry ?? document.RDF?.item);
  const urls = new Set<string>();
  for (const entry of entries.slice(0, MAX_WATCH_ITEMS)) {
    const links = asList(entry?.link);
    const link = links.find(value => typeof value === "string" || value && typeof value === "object" &&
      (!("@_rel" in value) || value["@_rel"] === "alternate"));
    const href = typeof link === "string" ? link : (link as { "@_href"?: unknown } | null)?.["@_href"];
    if (typeof href !== "string") continue;
    try { urls.add(normalizeWatchUrl(new URL(href.replace(/&amp;/g, "&"), base).href)); }
    catch { /* Invalid links have no collectible page. */ }
  }
  return [...urls];
}
