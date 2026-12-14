import { load } from "cheerio";
import { setTimeout as delay } from "node:timers/promises";
import { fetchPublicPage, PublicPageFetchError } from "../web/fetch-public-page";
import {
  MAX_SECTION_PAGES, MAX_WATCH_ITEMS, MAX_WATCH_TEXT, normalizeEvidenceText, parseWatchFeed,
  parseWatchSitemap, sectionUrl,
} from "./knowledge-watches-policy";

const USER_AGENT = "StudioCrawler/1.0";
const XML_TYPES = ["application/xml", "text/xml", "application/rss+xml", "application/atom+xml", "application/rdf+xml", "text/plain"];
const ROBOTS_AGENT = USER_AGENT.split("/")[0].toLowerCase();

export function watchRobots(text: string) {
  interface Group { agents: string[]; rules: { allowed: boolean; path: string }[]; delay: number }
  const groups: Group[] = [];
  let group: Group | undefined;
  let directives = false;
  const sitemaps: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const [, name, value] = raw.replace(/#.*$/, "").match(/^\s*([\w-]+):\s*(.*?)\s*$/) ?? [];
    switch (name?.toLowerCase()) {
      case "sitemap": if (value) sitemaps.push(value); break;
      case "user-agent":
        if (!group || directives) { group = { agents: [], rules: [], delay: 0 }; groups.push(group); }
        group.agents.push(value.toLowerCase());
        directives = false;
        break;
      case "allow":
      case "disallow":
        if (group && value.startsWith("/")) group.rules.push({ allowed: name.toLowerCase() === "allow", path: value.slice(0, 1000) });
        directives = true;
        break;
      case "crawl-delay":
        if (group && /^\d+(?:\.\d+)?$/.test(value)) group.delay = Math.max(group.delay, Number(value));
        directives = true;
        break;
    }
  }
  const exact = groups.filter(g => g.agents.includes(ROBOTS_AGENT));
  const selected = exact.length ? exact : groups.filter(g => g.agents.includes("*"));
  const rules = selected.flatMap(g => g.rules).map(rule => {
    const anchored = rule.path.endsWith("$");
    const pattern = anchored ? rule.path.slice(0, -1) : rule.path;
    const [prefix, ...parts] = pattern.split("*");
    const suffix = anchored && parts.length ? parts.pop()! : "";
    const matches = (path: string) => {
      if (!parts.length && !pattern.includes("*")) return anchored ? path === prefix : path.startsWith(prefix);
      if (!path.startsWith(prefix) || !path.endsWith(suffix)) return false;
      const limit = path.length - suffix.length;
      let offset = prefix.length;
      for (const part of parts) {
        const index = path.indexOf(part, offset);
        if (index < 0 || index + part.length > limit) return false;
        offset = index + part.length;
      }
      return offset <= limit;
    };
    return { ...rule, matches };
  }).sort((a, b) => b.path.length - a.path.length || Number(b.allowed) - Number(a.allowed));
  return {
    sitemaps: sitemaps.slice(0, 5),
    delayMs: Math.max(1000, ...selected.map(g => g.delay * 1000)),
    allowed: (url: URL) => rules.find(rule => rule.matches(url.pathname + url.search))?.allowed ?? true,
  };
}

export function createWatchWebClient(signal: AbortSignal, fetchPage = fetchPublicPage) {
  const policies = new Map<string, Promise<ReturnType<typeof watchRobots>>>();
  const last = new Map<string, number>();
  async function robots(origin: string) {
    if (!policies.has(origin)) {
      policies.set(origin, fetchPage(new URL("/robots.txt", origin), {
        maxBytes: 512_000, maxRedirects: 3, userAgent: USER_AGENT, rawContentTypes: ["text/plain"],
        beforeRequest: async () => { signal.throwIfAborted(); },
      }).then(page => watchRobots(page.raw ?? "")).catch(error => {
        if (error instanceof PublicPageFetchError && error.status !== undefined &&
            [404, 410].includes(error.status)) return watchRobots("");
        throw new Error("Couldn’t read this site’s robots.txt.");
      }).finally(() => last.set(origin, Date.now())));
    }
    return policies.get(origin)!;
  }
  async function read(url: string, options: { xml?: boolean; scope?: (url: URL) => boolean } = {}) {
    return fetchPage(url, {
      userAgent: USER_AGENT, maxRedirects: 3, timeoutMs: 25_000,
      maxTextChars: MAX_WATCH_TEXT, includeHtml: true, rawContentTypes: options.xml ? XML_TYPES : undefined,
      beforeRequest: async hop => {
        signal.throwIfAborted();
        if (options.scope && !options.scope(hop)) throw new Error("The page redirected outside the watched section.");
        const policy = await robots(hop.origin);
        if (!policy.allowed(hop)) throw new Error("The site’s robots.txt disallows this page.");
        if (policy.delayMs > 10_000) throw new Error("The site’s crawl delay exceeds this collector’s time limit.");
        const wait = (last.get(hop.origin) ?? 0) + policy.delayMs - Date.now();
        if (wait > 0) await delay(wait, undefined, { signal });
        last.set(hop.origin, Date.now());
      },
    });
  }
  return { read, robots };
}

type WebClient = ReturnType<typeof createWatchWebClient>;
type Page = Awaited<ReturnType<WebClient["read"]>>;
export function watchPageContent(page: Page) {
  if (!page.raw || !/html/i.test(page.contentType)) return { text: normalizeEvidenceText(page.text), links: [] as string[] };
  const dom = load(page.raw);
  dom("script,style,noscript,nav,footer,aside,template,[hidden],[aria-hidden=true]").remove();
  const links = dom("a[href]").toArray().flatMap(element => dom(element).attr("href") ?? []).slice(0, 1000);
  const primary = dom("main,[role=main]").first();
  const article = dom("article").first();
  const content = primary.length ? primary : article.length ? article : dom("body");
  content.find("br").replaceWith("\n");
  content.find("h1,h2,h3,h4,h5,h6,p,li,dt,dd,pre,td,blockquote").append("\n");
  return { text: normalizeEvidenceText(content.text()), links };
}

export interface WatchWebEvidence { key: string; url: string; title: string; text: string }
type SaveWeb = (evidence: WatchWebEvidence) => Promise<void>;
function pageEvidence(url: string, page: Page, text = watchPageContent(page).text): WatchWebEvidence {
  if (!text) throw new Error("The page did not contain readable text.");
  return { key: url, url: page.finalUrl, title: page.title ?? new URL(url).pathname, text };
}

export function watchPageScope(address: string) {
  const original = new URL(address);
  return (link: URL) => link.hostname === original.hostname && (original.protocol === "http:" || link.protocol === "https:");
}

export async function collectWatchPage(web: WebClient, url: string, save: SaveWeb, scope?: (url: URL) => boolean) {
  await save(pageEvidence(url, await web.read(url, { scope })));
}

function rotateLinks(links: Iterable<string>, cursor?: string) {
  const ordered = [...new Set(links)].sort();
  const next = cursor ? ordered.findIndex(link => link > cursor) : 0;
  return next > 0 ? [...ordered.slice(next), ...ordered.slice(0, next)] : ordered;
}

export async function collectWatchFeed(
  web: WebClient, url: string, known: Record<string, string>, cursor: string | undefined,
  discovered: string[], save: SaveWeb,
) {
  const backlog = new Set(discovered);
  let links: string[] = [];
  let failed = false;
  try {
    const feed = await web.read(url, { xml: true });
    links = parseWatchFeed(feed.raw ?? "", feed.finalUrl);
  } catch (error) {
    if (!backlog.size) throw error;
    failed = true;
  }
  for (const link of links) {
    if (!known[link] && backlog.size < MAX_WATCH_ITEMS) backlog.add(link);
  }
  const retry = [...backlog].slice(0, Math.floor(MAX_SECTION_PAGES / 2));
  const refresh = rotateLinks(links, cursor).filter(link => !retry.includes(link)).slice(0, MAX_SECTION_PAGES - retry.length);
  for (const link of [...retry, ...refresh]) {
    let evidence: WatchWebEvidence;
    try { evidence = pageEvidence(link, await web.read(link)); }
    catch (error) {
      backlog.delete(link);
      if (error instanceof PublicPageFetchError && [404, 410].includes(error.status ?? 0)) continue;
      failed = true;
      // Move a failed read behind the other unread items, including when it left the feed.
      if (backlog.size < MAX_WATCH_ITEMS) backlog.add(link);
      continue;
    }
    await save(evidence);
    backlog.delete(link);
  }
  return { cursor: refresh.at(-1) ?? cursor, failed, frontier: [...backlog] };
}

export async function collectWatchSection(
  web: WebClient, start: string, prefix: string, known: Record<string, string>, cursor: string | undefined, discovered: string[], save: SaveWeb,
) {
  const origin = new URL(start).origin;
  const scope = (url: URL) => sectionUrl(url.href, start, origin, prefix) !== null;
  const policy = await web.robots(origin);
  const scoped = (value: string, base: string) => {
    const link = sectionUrl(value, base, origin, prefix);
    return link && policy.allowed(new URL(link)) ? link : null;
  };
  const backlog = new Set<string>();
  const remember = (link: string | null) => {
    if (link && backlog.size < MAX_WATCH_ITEMS) backlog.add(link);
  };
  discovered.forEach(link => remember(scoped(link, start)));
  const refresh = new Set<string>();
  const addRefresh = (value: string, base: string) => {
    const link = scoped(value, base);
    if (link) refresh.add(link);
  };
  Object.keys(known).forEach(link => addRefresh(link, start));
  const explicitMap = /\.xml$/i.test(new URL(start).pathname);
  if (!explicitMap) addRefresh(start, start);
  const maps = new Set(explicitMap ? [start] : [...policy.sitemaps, `${origin}/sitemap.xml`]);
  let mapCount = 0;
  for (const map of maps) {
    if (mapCount >= 5) break;
    const link = sectionUrl(map, start, origin, "/");
    if (!link || !policy.allowed(new URL(link))) continue;
    mapCount++;
    try {
      const file = await web.read(link, { xml: true, scope: hop => hop.origin === origin });
      const { pages, sitemaps } = parseWatchSitemap(file.raw ?? "");
      pages.forEach(page => addRefresh(page, file.finalUrl));
      sitemaps.slice(0, 5).forEach(nested => {
        try { maps.add(new URL(nested, file.finalUrl).href); } catch { /* Invalid sitemap link. */ }
      });
    } catch (error) {
      if (map === start) throw error;
      // An optional sitemap can be absent or inaccessible. Continue crawling the start page.
    }
  }

  const deferred = [...backlog].slice(0, Math.floor(MAX_SECTION_PAGES / 2));
  const ordered = rotateLinks(refresh, cursor).filter(link => !deferred.includes(link));
  const pending = [...deferred, ...ordered.slice(0, MAX_SECTION_PAGES - deferred.length)];
  const last = ordered[Math.min(ordered.length, MAX_SECTION_PAGES - deferred.length) - 1] ?? cursor;
  const seen = new Set(pending);
  let saved = 0;
  let failed = false;
  for (const url of pending) {
    backlog.delete(url);
    let page: Page | undefined;
    let content: ReturnType<typeof watchPageContent> | undefined;
    try {
      page = await web.read(url, { scope });
      content = watchPageContent(page);
      if (!content.text) throw new Error("The page did not contain readable text.");
    } catch (error) {
      if (url !== start && error instanceof PublicPageFetchError && [404, 410].includes(error.status ?? 0)) continue;
      failed = true;
      remember(url);
    }
    if (page && content?.text) {
      await save(pageEvidence(url, page, content.text));
      saved++;
      for (const value of content.links) {
        const link = scoped(value, page.finalUrl);
        if (link && !seen.has(link) && !known[link]) remember(link);
      }
    }
    if (pending.length < MAX_SECTION_PAGES) {
      for (const link of backlog) {
        if (pending.length >= MAX_SECTION_PAGES) break;
        if (!seen.has(link)) { seen.add(link); pending.push(link); }
      }
    }
  }
  if (!saved && !failed) throw new Error("No readable pages were found in this section.");
  // Preserve sitemap discoveries that were beyond this batch if the map disappears.
  for (const link of ordered) {
    if (!seen.has(link) && !known[link]) remember(link);
  }
  return { cursor: last, failed, frontier: [...backlog] };
}
