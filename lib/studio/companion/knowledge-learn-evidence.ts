import { createHash } from "node:crypto";
import { z } from "zod";
import { codeFeatureArea, nextRoute } from "../knowledge-code-policy";
import { CONVERSATION_AGENTS, conversationPositions, type ConversationTurn } from "../knowledge-conversations-policy";
import { toolSummaryTouchesPaths } from "../knowledge-feature-card-policy";
import { packExchanges, type LearnArea } from "../knowledge-learn-policy";
import { conversationFilePath, redactConversation } from "./knowledge-conversation-redaction";
import { collectKnowledgeConversations } from "./knowledge-conversations";
import { createCodeGit, readCodeSnapshot, type CodeGit } from "./knowledge-code";
import { isCodeSourcePath, type SourceFile } from "./knowledge-code-map";

const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const navigation = /(?:navigation|sidebar|menu|product-config|layout|tabs|settings)/i;
// Limit cross-cutting discovery to committed project documentation and configuration.
const aspectSource = /^(?:(?:docs?|documentation)\/(?:[\w-]+\/){0,2}(?:[\w-]*[-_])?(?:design(?:-principles|-system)?|brand(?:-profile|-guidelines)?|architecture|hosting|deployment|release-workflow|ai-workflows|data-model|positioning|audience|product-concept|how-the-app-works)\.md|(?:tailwind|theme)\.config\.[cm]?[jt]s|(?:app|src\/app)\/(?:globals\.css|(?:\([^/]+\)\/)?layout\.tsx)|(?:Caddyfile|Dockerfile|compose\.ya?ml|deploy-local-build\.sh)|prisma\/schema\.prisma|lib\/(?:business-profile\/schema|ai\/workflow-capabilities)\.ts)$/i;
const projectSource = /^(?:README\.md|project\.godot|(?:content|videos|episodes|games?|scenes|assets\/scenes|pages|site|scripts)\/(?:[\w-]+\/){0,3}[\w.-]+\.(?:md|html|gd|tscn|unity|cs))$/i;
const learnSource = (path: string) => aspectSource.test(path) || projectSource.test(path) && !/(?:^|[/_.-])(?:secrets?|credentials?|private|drafts?)(?:[/_.-]|$)/i.test(path);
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
  const paths = (await git(["ls-tree", "-rz", "--name-only", ref.commit])).split("\0");
  const routes = paths.flatMap(path => {
    const page = nextRoute(path);
    return page?.kind === "page" ? [page.route] : [];
  });
  const first = await collectKnowledgeConversations(
    { repoPath: root, agents: [...CONVERSATION_AGENTS], since: new Date(0).toISOString() }, { signal });
  const pageAreas = new Set(routes.map(route => codeFeatureArea({ route, files: [] }).key.split("/").slice(0, 2).join("/"))).size;
  const aspectAllowance = Math.min(6, paths.filter(learnSource).length);
  const areas = Math.min(16, Math.max(1, pageAreas + aspectAllowance));
  return { ...ref, areas, exchanges: first.progress?.total ?? first.turns.filter(turn => turn.role === "user").length,
    minutes: [2 + 2 * areas, 5 + 4 * areas], tokens: [35_000 + 45_000 * areas, 65_000 + 140_000 * areas] };
}

export async function learnSurface(root: string, commit: string, signal?: AbortSignal) {
  if (!sha.test(commit)) throw new Error("Invalid pinned commit");
  const git = createCodeGit(root, signal);
  // A full commit ID is used directly, avoiding a branch race between checkpoints.
  const snapshot = await readCodeSnapshot(root, "HEAD", git, signal, commit, true, path => isCodeSourcePath(path) || learnSource(path));
  const pages = new Map<string, { route: string; path: string; title: string; linked: boolean }>();
  const menu = new Set<string>();
  const tables = new Set<string>();
  const jobs = new Set<string>();
  // A page is linked when another file builds a link to it, so pages that nothing references are legacy.
  const referenced = new Map<string, Set<string>>();
  for (const file of snapshot.files) {
    if (!/\.(?:tsx?|jsx?)$/.test(file.path) || /\.test\./.test(file.path)) continue;
    for (const match of file.text.matchAll(/["'`](\/(?:studio|admin|settings)[A-Za-z0-9\-_/\[\]$.{}]*)/g)) {
      const target = match[1].split(/[$\[{]/)[0].replace(/\/+$/, "");
      if (target) (referenced.get(target) ?? referenced.set(target, new Set()).get(target)!).add(file.path);
    }
  }
  for (const file of snapshot.files) {
    const page = nextRoute(file.path);
    if (page?.kind === "page" && !pages.has(page.route)) {
      const match = file.text.match(symbols)?.[0];
      pages.set(page.route, { route: page.route, path: file.path, title: cleanLearnText(match ?? "").slice(0, 95), linked: true });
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
  for (const page of pages.values()) {
    const target = page.route.split("[")[0].replace(/\/+$/, "");
    const dir = page.path.slice(0, page.path.lastIndexOf("/") + 1);
    const outside = [...(referenced.get(target) ?? [])].some(path => !path.startsWith(dir));
    // Group and layout prefixes are navigated through their children, and entry points have no inbound link.
    page.linked = outside || [...referenced.keys()].some(key => key.startsWith(`${target}/`) && [...referenced.get(key)!].some(path => !path.startsWith(dir)));
  }
  const aspectSources = snapshot.files.filter(file => learnSource(file.path)).slice(0, 24).map(({ path, text }) => ({
    path, sample: cleanLearnText(text.slice(0, 220)).trim(),
  }));
  return { aspectSources, pages: [...pages.values()].slice(0, 350), menu: [...menu], jobs: [...jobs].slice(0, 120), tables: [...tables].slice(0, 140) };
}
export type LearnSurface = Omit<Awaited<ReturnType<typeof learnSurface>>, "aspectSources"> & {
  aspectSources?: Array<{ path: string; sample: string }>;
};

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
      // Quoted lines, fenced blocks and everything after a markdown heading are pasted agent text, not the owner's.
      const owner = cleanLearnText(turn.text.replace(/```[\s\S]*?(?:```|$)/g, "").split(/^#{1,3}\s/m)[0].replace(/^\s*>.*$/gm, "")).trim();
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
  return new Set([...matched.map(page => page.path), ...directories, ...(area.sources ?? [])]);
}

export async function learnConversationIndex(root: string, areas: LearnArea[], surface: LearnSurface, options: {
  signal?: AbortSignal; since?: string; positions?: z.infer<typeof conversationPositions>;
} = {}) {
  const positions = { ...options.positions };
  // Touched files are a secondary hint only. The owner's words decide the area in the assign stage.
  const perArea = areas.map(area => ({ area, paths: learnAreaPaths(area, surface), routes: routeWords(area) }));
  let more = false;
  let read = 0;
  const all: Array<Omit<Exchange, "tools"> & { hints: string[] }> = [];
  for (let i = 0; i < 54; i++) {
    const batch = await collectKnowledgeConversations({ repoPath: root, agents: [...CONVERSATION_AGENTS],
      since: options.since ?? new Date(0).toISOString(), positions }, { signal: options.signal });
    read += batch.turns.filter(turn => turn.role === "user").length;
    for (const { tools, ...exchange } of learnExchanges(batch.turns)) {
      const hints = perArea.filter(group => tools.some(tool => toolSummaryTouchesPaths(tool, group.paths)
        || group.routes.some(word => new RegExp(`(?:^|[/\\s,;_-])${word}(?:[/._-]|\\b)`, "i").test(tool)))).map(group => group.area.name).slice(0, 3);
      all.push({ ...exchange, owner: exchange.owner.slice(0, 3000), final: exchange.final.map(text => text.slice(0, 400)), hints });
    }
    more = batch.more;
    Object.assign(positions, batch.positions);
    if (!more || !Object.keys(batch.positions).length || Object.keys(positions).length > 950) break;
  }
  const collected = all.length;
  // The stage result is bounded: shed final answers first, then the oldest exchanges.
  const kept = packExchanges(all, 560_000);
  return { read, collected, more, positions, exchanges: kept };
}
/** Owner quotes chosen deterministically: the owner's own sentence that best matches a decision, copied exactly. */
export function ownerQuoteFindings(findings: Array<{ kind: string; statement: string; exchanges: string[] }>, exchanges: Array<{ id: string; owner: string }>, limit = 4) {
  const lookup = new Map(exchanges.map(exchange => [exchange.id, exchange.owner]));
  const tokens = (value: string) => new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3));
  const used = new Set<string>();
  const out: Array<{ kind: "owner_quote"; statement: string; exchanges: string[] }> = [];
  const candidates = findings.filter(finding => finding.kind === "decision" || finding.kind === "open_item").flatMap(finding => {
    const wanted = tokens(finding.statement);
    return finding.exchanges.flatMap(id => (lookup.get(id) ?? "").split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(sentence =>
      sentence.length >= 40 && sentence.length <= 220 && /^[A-Z]/.test(sentence) && /[.!?]$/.test(sentence) && !/\[redacted\]|^>|https?:\/\//.test(sentence)).map(sentence => {
      const shared = [...tokens(sentence)].filter(word => wanted.has(word)).length;
      return { id, sentence, score: shared / Math.sqrt(1 + tokens(sentence).size) };
    }));
  }).filter(item => item.score >= 0.9).sort((a, b) => b.score - a.score);
  for (const item of candidates) {
    if (out.length >= limit) break;
    if (used.has(item.sentence) || used.has(item.id)) continue;
    used.add(item.sentence);
    used.add(item.id);
    out.push({ kind: "owner_quote", statement: item.sentence, exchanges: [item.id] });
  }
  return out;
}
export type LearnConversationIndex = Awaited<ReturnType<typeof learnConversationIndex>>;

export async function learnCodeEvidence(root: string, commit: string, area: LearnArea, surface: LearnSurface, signal?: AbortSignal) {
  const git = createCodeGit(root, signal);
  const { files } = await readCodeSnapshot(root, "HEAD", git, signal, commit, true, path => isCodeSourcePath(path) || learnSource(path));
  const inArea = surface.pages.filter(page => area.pages.includes(page.route));
  const pages = new Set(inArea.map(page => page.path));
  const legacy = new Set(inArea.filter(page => !page.linked).map(page => page.path));
  const paths = learnAreaPaths(area, surface);
  const keywords = words(area.name);
  const pageTokens = [...new Set(area.pages.map(page => page.split("/").filter(Boolean)[1]).filter(Boolean))].filter(token => !generic.has(token));
  const score = (file: SourceFile) => {
    if (area.kind === "aspect") return area.sources?.includes(file.path) && learnSource(file.path) ? 10 : 0;
    if (!isCodeSourcePath(file.path) || !conversationFilePath(file.path) || /\.test\.|\.spec\./.test(file.path)) return 0;
    if (pages.has(file.path)) return legacy.has(file.path) ? 6 : 10;
    // Policy files state the contract in few lines, so they come before components.
    if (/(?:-policy|policy)\.tsx?$|(?:product-config|admin-navigation)\.tsx?$/.test(file.path) && [...keywords, ...pageTokens].some(word => file.path.toLowerCase().includes(word))) return 8;
    if ([...paths].some(path => path.endsWith("/") && file.path.startsWith(path))) return 5;
    return [...keywords, ...pageTokens].some(word => file.path.toLowerCase().includes(word)) ? 2 : 0;
  };
  const ranked = files.map(file => ({ file, score: score(file) })).filter(item => item.score).sort((a, b) => b.score - a.score);
  let budget = 44_000;
  return ranked.slice(0, 42).flatMap(({ file, score }) => {
    if (budget < 400) return [];
    const lines = file.text.split(/\r?\n/);
    const perFile = score >= 6 ? Math.min(3600, 26_000 / Math.max(1, pages.size)) : 2200;
    let used = 0;
    const excerpt: Array<{ line: number; text: string }> = [];
    // Prioritize UI and action lines, with imports and surrounding context kept in source order.
    const candidates = lines.flatMap((line, index) => {
      const value = line.trim();
      const priority = area.kind === "aspect" ? Number(Boolean(value)) : /<|\b(?:export|return|await|function|WHERE|CREATE TABLE|className)\b/.test(value) ? 2 : index < 18 ? 1 : 0;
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
