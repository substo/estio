import { createHash } from "node:crypto";
import { z } from "zod";
import { codeFeatureArea, nextRoute } from "../knowledge-code-policy";
import { CONVERSATION_AGENTS, conversationPositions, type ConversationTurn } from "../knowledge-conversations-policy";
import { toolSummaryTouchesPaths } from "../knowledge-feature-card-policy";
import type { LearnArea } from "../knowledge-learn-policy";
import { conversationFilePath, redactConversation } from "./knowledge-conversation-redaction";
import { collectKnowledgeConversations } from "./knowledge-conversations";
import { createCodeGit, readCodeSnapshot, type CodeGit } from "./knowledge-code";
import { isCodeSourcePath, type SourceFile } from "./knowledge-code-map";

const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const navigation = /(?:navigation|sidebar|menu|product-config|layout|tabs|settings)/i;
const symbols = /(?:\b(?:title|heading|label|name|href)\s*[:=]\s*["'`][^"'\x60\n]{2,100}["'`]|<h[12][^>]*>[^<{\n]{2,100}<|<TabsTrigger[^>]*>[^<{\n]{2,100}<)/g;
export const cleanLearnText = (value: string) => redactConversation(value).text;

export async function resolveLearnRevision(git: CodeGit, branch: string) {
  const checkedOut = branch || (await git(["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "")).trim();
  const candidates = checkedOut ? [`refs/heads/${checkedOut}`, `refs/remotes/origin/${checkedOut}`] : ["HEAD"];
  for (const candidate of candidates) {
    const commit = (await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]).catch(() => "")).trim();
    if (sha.test(commit)) return { branch: checkedOut, commit };
  }
  throw new Error("The selected branch was not found on your Mac.");
}

export async function learnPreflight(root: string, branch: string, signal?: AbortSignal) {
  const git = createCodeGit(root, signal);
  const ref = await resolveLearnRevision(git, branch);
  const routes = (await git(["ls-tree", "-rz", "--name-only", ref.commit])).split("\0").flatMap(path => {
    const page = nextRoute(path);
    return page?.kind === "page" ? [page.route] : [];
  });
  const first = await collectKnowledgeConversations(
    { repoPath: root, agents: [...CONVERSATION_AGENTS], since: new Date(0).toISOString() }, { signal });
  const areas = Math.min(20, Math.max(1, new Set(routes.map(route => codeFeatureArea({ route, files: [] }).key.split("/").slice(0, 2).join("/"))).size));
  return { ...ref, areas, exchanges: first.progress?.total ?? first.turns.filter(turn => turn.role === "user").length,
    minutes: [2 + 2 * areas, 5 + 4 * areas], tokens: [35_000 + 45_000 * areas, 65_000 + 140_000 * areas] };
}

export async function learnSurface(root: string, commit: string, signal?: AbortSignal) {
  if (!sha.test(commit)) throw new Error("Invalid pinned commit");
  const git = createCodeGit(root, signal);
  // A full commit ID is used directly, avoiding a branch race between checkpoints.
  const snapshot = await readCodeSnapshot(root, "HEAD", git, signal, commit, true);
  const pages = new Map<string, { route: string; path: string; title: string }>();
  const menu = new Set<string>();
  const tables = new Set<string>();
  const jobs = new Set<string>();
  for (const file of snapshot.files) {
    const page = nextRoute(file.path);
    if (page?.kind === "page" && !pages.has(page.route)) {
      const match = file.text.match(symbols)?.[0];
      pages.set(page.route, { route: page.route, path: file.path, title: cleanLearnText(match ?? "").slice(0, 95) });
    } else if (navigation.test(file.path) && menu.size < 260 && !/\.test\./.test(file.path)) {
      for (const label of (file.text.match(symbols) ?? []).slice(0, 16)) if (menu.size < 260) menu.add(cleanLearnText(label));
    }
    if (file.path.endsWith(".sql")) {
      for (const match of file.text.matchAll(/\bCREATE TABLE (?:IF NOT EXISTS )?(?:studio\.)?(studio_[a-z0-9_]+)/gi)) tables.add(match[1]);
    }
    if (/job|device.*policy|worker\/handlers/i.test(file.path)) {
      for (const job of file.text.matchAll(/["'](studio\.[a-z][a-z0-9_]+)["']/g)) jobs.add(job[1]);
    }
  }
  return { pages: [...pages.values()].slice(0, 350), menu: [...menu], jobs: [...jobs].slice(0, 120), tables: [...tables].slice(0, 140) };
}
export type LearnSurface = Awaited<ReturnType<typeof learnSurface>>;

export const isTaskOrder = (owner: string) => {
  const value = owner.trim();
  if (!value || /^(?:\[redacted\]|>\s|user attached|\/goal\b|act as the implementation sub-agent\b|implementation handoff\b)/i.test(value)) return true;
  return /^(?:(?:please|ok(?:ay)?|yes|then|and)\b[\s,.:!-]*|(?:git\s+)?(?:commit|push|deploy|merge|ship|continue|proceed|resume|retry|go ahead|carry on|keep going|what(?:'s| is) (?:the )?status|any (?:progress|updates)|status(?: update)?|are you done|next (?:step|slice|phase)|implement the next (?:step|slice|phase)|check (?:the )?(?:status|checks)|wait|monitor)\b[\s,.;:!?-]*)+$/i.test(value);
};

type Exchange = { id: string; date: string; owner: string; final: string[]; tools: string[]; branch?: string };
export function learnExchanges(turns: ConversationTurn[]): Exchange[] {
  const grouped = new Map<string, Exchange>();
  const result: Exchange[] = [];
  for (const turn of turns) {
    const active = grouped.get(turn.conversation);
    if (turn.role === "user") {
      const owner = cleanLearnText(turn.text.replace(/^\s*>.*$/gm, ""));
      if (isTaskOrder(owner)) { grouped.delete(turn.conversation); continue; }
      const id = createHash("sha256").update(turn.conversation + turn.timestamp + owner).digest("hex").slice(0, 32);
      const exchange = { id, date: turn.timestamp, owner, final: [], tools: [], branch: turn.branch };
      grouped.set(turn.conversation, exchange);
      result.push(exchange);
    } else if (active && turn.role === "tool") active.tools.push(turn.text);
    // Only the last answer of an exchange is kept: it states the outcome and keeps model input small.
    else if (active && !/^\[(?:Sub-agent|Agent-launched)/i.test(turn.text)) active.final = [cleanLearnText(turn.text).slice(0, 1600)];
  }
  return result.filter(exchange => exchange.final.length).sort((a, b) => a.date.localeCompare(b.date));
}

// Product and brand names appear in nearly every conversation, so they cannot identify an area.
const generic = new Set(["estio", "substo", "studio", "admin", "settings", "library", "research", "product", "content", "feature", "review", "system", "overview"]);
const words = (value: string) => [...new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3 && !generic.has(word)))];
/** Words from an area's own page routes, such as "library" for /studio/library/[recordId]. */
const routeWords = (area: LearnArea) => [...new Set(area.pages.flatMap(route => route.split("/").filter(part => /^[a-z][a-z0-9-]{3,24}$/.test(part)))
  .filter(word => !["studio", "admin", "settings", "estio", "substo", "overview"].includes(word)))].slice(0, 12);
export function learnAreaPaths(area: LearnArea, surface: LearnSurface) {
  const matched = surface.pages.filter(page => area.pages.includes(page.route));
  const directories = matched.map(page => page.path.slice(0, page.path.lastIndexOf("/") + 1));
  return new Set([...matched.map(page => page.path), ...directories]);
}

export async function learnConversationIndex(root: string, areas: LearnArea[], surface: LearnSurface, options: {
  signal?: AbortSignal; since?: string; positions?: z.infer<typeof conversationPositions>;
} = {}) {
  const positions = { ...options.positions };
  const perArea = areas.map(area => ({ area, paths: learnAreaPaths(area, surface), words: words(area.name), routes: routeWords(area),
    exchanges: [] as Array<Omit<Exchange, "tools">>, count: 0 }));
  let more = false;
  let read = 0;
  let collected = 0;
  const candidateBudget = 42_000;
  for (let i = 0; i < 54; i++) {
    const batch = await collectKnowledgeConversations({ repoPath: root, agents: [...CONVERSATION_AGENTS],
      since: options.since ?? new Date(0).toISOString(), positions }, { signal: options.signal });
    const exchanges = learnExchanges(batch.turns);
    read += batch.turns.filter(turn => turn.role === "user").length;
    collected += exchanges.length;
    for (const exchange of exchanges) {
      const haystack = `${exchange.owner} ${exchange.branch ?? ""}`.toLowerCase();
      const ranked = perArea.flatMap(group => {
        const name = group.area.name.toLowerCase();
        const nameMatch = haystack.includes(name);
        const touched = exchange.tools.some(tool => toolSummaryTouchesPaths(tool, group.paths));
        const keywords = group.words.filter(word => new RegExp(`\\b${word}\\b`).test(haystack)).length;
        // Work on files named after the area's routes belongs to it even when the page file itself was not edited.
        const named = group.routes.some(word => exchange.tools.some(tool => new RegExp(`(?:^|[/\\s,;_-])${word}(?:[/._-]|\\b)`, "i").test(tool)));
        const score = (nameMatch ? 8 : 0) + (touched ? 5 : 0) + (named ? 3 : 0) + keywords;
        return score > 0 ? [{ group, score }] : [];
      }).sort((a, b) => b.score - a.score).slice(0, 2);
      const { tools: _tools, ...evidence } = exchange;
      for (const { group } of ranked) {
        group.count++;
        if (Buffer.byteLength(JSON.stringify(evidence)) <= candidateBudget) group.exchanges.push(evidence);
      }
    }
    more = batch.more;
    Object.assign(positions, batch.positions);
    if (!more || !Object.keys(batch.positions).length || Object.keys(positions).length > 950) break;
  }
  // Share the stage's result limit between areas that actually have conversation evidence.
  const byteBudget = Math.max(10_000, Math.min(candidateBudget, Math.floor(295_000 / Math.max(1, perArea.filter(group => group.count).length))));
  return { read, collected, more, positions, areas: perArea.map(({ area, exchanges, count }) => {
    let bytes = 0;
    const kept = exchanges.reverse().filter(exchange => {
      const size = Buffer.byteLength(JSON.stringify(exchange)) + 1;
      if (bytes + size > byteBudget) return false;
      bytes += size;
      return true;
    }).reverse();
    return { name: area.name, count, exchanges: kept };
  }) };
}
export type LearnConversationIndex = Awaited<ReturnType<typeof learnConversationIndex>>;

export async function learnCodeEvidence(root: string, commit: string, area: LearnArea, surface: LearnSurface, signal?: AbortSignal) {
  const git = createCodeGit(root, signal);
  const { files } = await readCodeSnapshot(root, "HEAD", git, signal, commit, true);
  const pages = new Set(surface.pages.filter(page => area.pages.includes(page.route)).map(page => page.path));
  const paths = learnAreaPaths(area, surface);
  const keywords = words(area.name);
  const pageTokens = [...new Set(area.pages.map(page => page.split("/").filter(Boolean)[1]).filter(Boolean))].filter(token => !generic.has(token));
  const score = (file: SourceFile) => {
    if (!isCodeSourcePath(file.path) || !conversationFilePath(file.path) || /\.test\.|\.spec\./.test(file.path)) return 0;
    if (pages.has(file.path)) return 10;
    if ([...paths].some(path => path.endsWith("/") && file.path.startsWith(path))) return 5;
    return [...keywords, ...pageTokens].some(word => file.path.toLowerCase().includes(word)) ? 2 : 0;
  };
  const ranked = files.map(file => ({ file, score: score(file) })).filter(item => item.score).sort((a, b) => b.score - a.score);
  let budget = 44_000;
  return ranked.slice(0, 42).flatMap(({ file, score }) => {
    if (budget < 400) return [];
    const lines = file.text.split(/\r?\n/);
    const perFile = score === 10 ? Math.min(3600, 26_000 / Math.max(1, pages.size)) : 2200;
    let used = 0;
    const excerpt: Array<{ line: number; text: string }> = [];
    // Prioritize UI and action lines, with imports and surrounding context kept in source order.
    const candidates = lines.flatMap((line, index) => {
      const value = line.trim();
      const priority = /<|\b(?:export|return|await|function|WHERE|CREATE TABLE|className)\b/.test(value) ? 2 : index < 18 ? 1 : 0;
      return priority && value.length < 500 ? [{ line: index + 1, text: cleanLearnText(value), priority }] : [];
    }).sort((a, b) => b.priority - a.priority);
    for (const { line, text } of candidates) {
      const cost = Buffer.byteLength(text) + 28;
      if (!text || used + cost > perFile || cost > budget) continue;
      used += cost;
      budget -= cost;
      excerpt.push({ line, text });
    }
    return excerpt.length ? [{ path: file.path, blob: file.blob, excerpt: excerpt.sort((a, b) => a.line - b.line) }] : [];
  });
}
