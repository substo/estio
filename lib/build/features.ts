import { isEstioAppPath, isEstioWebsiteSessionPath } from "../auth/estio-public-site-policy";
import { classifySubstoRoute, isLegacyWebsitePath } from "../auth/host-routing-policy";
import { label, pageRoute } from "./experience";
import { activePage, previousPages, removedSource } from "./pages";
import { storyFrom, type Story } from "./story";
import type { WorkspaceNode } from "./workspace-view";

/**
 * The product list: one entry per thing the product is (a feature, a page with work, a background process or a
 * technology), each with a status derived from the work attached to it. Derived on every load from BuildNode,
 * BuildEdge and BuildJob with no model call and no stored mapping; client-safe.
 *
 * Every work record belongs to exactly one entry, picked in this order:
 *   1. an explicit feature or process in nodeIds (conflicting references keep their own job entry);
 *   2. a unique inferred process or technology matching both story area and source evidence;
 *   3. its story area, grouped separately from stored features;
 *   4. the page it names (or the page that imports a file it names);
 *   5. otherwise itself, under its title.
 * Status: Doing when any attached work is approved, running, in review, failed, stuck or merging; Done when there is
 * finished work and nothing open; Ideas when there are only suggestions, or no work on a concept that isn't built yet.
 * Identity confirmation alone says nothing about completion. Keep the existing defaults for ordinary inventory.
 */
export type Kind = "feature" | "page" | "process" | "technology";
export type Status = "idea" | "doing" | "done";
export type Area = Extract<WorkspaceNode["spec"], { kind: "process" }>["primaryArea"];
export type App = "estio" | "substo" | "both" | "unknown";
export const kinds: Kind[] = ["feature", "page", "process", "technology"];
export const statuses: Status[] = ["doing", "idea", "done"];
export const areas: Area[] = ["CRM", "Studio", "Website", "Platform"];
export const kindWords: Record<Kind, string> = { feature: "Feature", page: "Page", process: "Background process", technology: "Technology" };
export const statusWords: Record<Status, string> = { idea: "Ideas", doing: "Doing now", done: "Done" };

type NodeLike = { id: string; spec: { kind: string; name: string; purpose: string; primaryArea?: Area; app?: App; naming?: string; product?: string; section?: string; route?: string; sourceRefs?: string[]; coverage?: string; intent?: string; journey?: string; observed?: string } };
type EdgeLike = { fromId: string; toId: string; kind: string };
type JobLike = { id: string; state: string; updatedAt: string; spec: { title: string; outcome: string; scope: string[]; nodeIds: string[] }; checkpoint: unknown };

export type Feature = {
  id: string; kind: Kind; name: string; summary: string; status: Status;
  areas: Area[]; app: App; tech: string[];
  /** Attached work, newest first. */
  jobIds: string[]; story?: Story; nodeId?: string;
  /** Original display key of a story group, even if a legacy record occupies it. */
  storyKey?: string;
  /** All pages it is linked to; workPageIds: the pages its work reaches into (a page's own folder or file, or named). */
  pageIds: string[]; workPageIds: string[]; processIds: string[]; relatedIds: string[]; files: string[];
  updatedAt?: string; text: string;
};
export type PageHistory = { previousId: string; entryIds: string[] };
export type ProductMap = { history: Map<string, PageHistory>; features: Feature[]; byId: Map<string, Feature>; byJob: Map<string, string>; featuresOfPage: Map<string, string[]>; technologies: string[] };

/**
 * Technologies, recognised from file paths only. A file belongs to a technology when its path matches; pages and
 * processes use it when their files reach such a file within two imports.
 */
export const technologies: { name: string; match: RegExp; about: string }[] = [
  { name: "AI", match: /(^|\/)ai(\/|-|\.)|openai|gemini|anthropic|llm/i, about: "AI models used for writing, research, summaries and automations." },
  { name: "WhatsApp", match: /whatsapp/i, about: "Messaging with contacts over WhatsApp, through the Business API and the WhatsApp Web bridge." },
  { name: "Google", match: /google|gmail|youtube/i, about: "Google sign-in, Gmail, Calendar and YouTube connections." },
  { name: "Microsoft", match: /microsoft|outlook|(^|\/)owa-/i, about: "Outlook mail and calendar connections." },
  { name: "Puppeteer", match: /puppeteer/i, about: "A controlled browser for sites without an API: the old CRM, Outlook web and printing." },
  { name: "Web scraping", match: /scrap|crawl/i, about: "Reading listings and pages from other websites." },
  { name: "Old CRM", match: /lib\/crm\/|old-crm|legacy-crm/i, about: "Importing and syncing properties, leads and contacts from the previous CRM." },
  { name: "GoHighLevel", match: /(^|\/|-)ghl/i, about: "The GoHighLevel connection: contacts, calendars and messages." },
  { name: "SMS", match: /(^|\/|-)sms|twilio/i, about: "Text messages, through Twilio or a paired phone." },
  { name: "Mac companion", match: /device-tunnel|device-relay|companion/i, about: "The paired Mac that runs work on the business's own subscriptions." },
  { name: "Clerk", match: /clerk/i, about: "Sign-in and accounts." },
  { name: "Cloudflare", match: /cloudflare/i, about: "Image hosting and delivery." },
];
export const techOf = (path: string) => technologies.filter(t => t.match.test(path)).map(t => t.name);

const substoSiteSource = /^(?:app\/\(substo-site\)\/|lib\/substo-sites\/)/;
const estioSiteSource = /^app\/(?:\(public-site\)\/|\(public\)\/\[domain\]\/)/;
const studioSource = /^(?:app\/(?:\(main\)\/|api\/)?studio|lib\/studio|components\/studio|studio|video-editor)(?:\/|$)/;
const sharedSource = (path: string) => studioSource.test(path) || /^(?:lib|components)\/website\//.test(path) || path === "app/(main)/admin/";

/** Where a file sits in the product, independent of which edition can use it. */
function areaOfPath(path: string): Area | null {
  if (substoSiteSource.test(path) || estioSiteSource.test(path) || /public-site|(^|\/)(?:sites|widget|website)\//.test(path)) return "Website";
  if (studioSource.test(path) || /(^|[/-])studio[/-]/.test(path)) return "Studio";
  if (/admin\/platform|(^|\/)build(\/|-)|onboarding|business-profile|(^|\/)auth\/|(^|\/)platform\//.test(path)) return "Platform";
  if (/^app\/\(main\)\/admin(?:\/|$)|^app\/api\/(?!cron\/)|^lib\/(crm|contacts|companies|deals|conversations|leads|properties|viewings|whatsapp|ghl|tasks|sms|twilio|google|microsoft|feed|scraping|queue|property-match)/.test(path)) return "CRM";
  return null;
}

function routeApp(route: string | null | undefined): App {
  if (!route || route === "/" || route.startsWith("/api/cron/")) return "unknown";
  // Internal renderer routes have no direct public entry point and are selected by tenant realm.
  if (isLegacyWebsitePath(route)) return "substo";
  if (/^\/\[domain\](?:\/|$)/.test(route) || isEstioWebsiteSessionPath(route)) return "estio";
  if (classifySubstoRoute(route) !== "blocked") return "both";
  return isEstioAppPath(route) ? "estio" : "unknown";
}

function sourceApp(path: string): App {
  if (substoSiteSource.test(path)) return "substo";
  if (estioSiteSource.test(path)) return "estio";
  return routeApp(pageRoute(path.replace(/\/route\.ts$/, "/page.tsx")));
}

function unionApps(apps: App[]): App {
  const estio = apps.includes("both") || apps.includes("estio");
  const substo = apps.includes("both") || apps.includes("substo");
  return estio && substo ? "both" : estio ? "estio" : substo ? "substo" : "unknown";
}

function overlap(a: App, b: App) {
  return a !== "unknown" && b !== "unknown" && (a === "both" || b === "both" || a === b);
}

function explicitApp(n: NodeLike | undefined): App {
  const app = n?.spec.app;
  if (app === "estio" || app === "substo") return app;
  // Inventory starts with "both". Renaming a scanned page or confirming its draft can carry that default forward.
  if (app === "both" && n && n.spec.naming !== "derived" && !n.id.startsWith("file-") && !n.spec.observed?.startsWith("Drafted by review ")) return app;
  return "unknown";
}

function recordedApp(n: NodeLike | undefined): App {
  const explicit = explicitApp(n);
  return explicit === "unknown" ? routeApp(n?.spec.route) : explicit;
}
const processWords: Record<string, string> = { ai: "AI", sms: "SMS", crm: "CRM", ghl: "GoHighLevel", whatsapp: "WhatsApp", gmail: "Gmail", outlook: "Outlook" };
const sectionArea: Record<string, Area> = { CRM: "CRM", Studio: "Studio", "Public website": "Website", "Platform admin": "Platform", "Account & onboarding": "Platform" };

/** Status of one work record, or null for dropped work. */
export function workStatus(job: Pick<JobLike, "state" | "checkpoint">): Status | null {
  const checkpoint = job.checkpoint as { merge?: { state?: string }; workflow?: { state?: string } } | null;
  const merge = checkpoint?.merge?.state;
  if (["queued", "running", "blocked"].includes(checkpoint?.workflow?.state ?? "")) return "doing";
  if (job.state === "revoked") return null;
  if (job.state === "proposed") return "idea";
  if (["queued", "merging", "resolving"].includes(merge ?? "")) return "doing";
  if (job.state === "done" || job.state === "external-done") return "done";
  return "doing";
}
export function statusOf(list: (Status | null)[], fallback: Status): Status {
  if (list.includes("doing")) return "doing";
  if (list.includes("done")) return "done";
  if (list.includes("idea")) return "idea";
  return fallback;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slug = (s: string) => norm(s).replace(/ /g, "-");
/** One plain line: the first sentence, without bookkeeping prefixes such as "Idea:" or "Owner clarified scope …:". */
export function firstLine(text: string) {
  let t = text.replace(/\s+/g, " ").trim();
  const prefix = /^([^:.]{0,90}):\s+/.exec(t);
  if (prefix && /\b(idea|owner|retain|note|scope|correction)\b/i.test(prefix[1])) t = t.slice(prefix[0].length);
  // Shouted words read as plain words ("PLATFORM BUILD" → "Platform Build"); short acronyms stay.
  t = t.replace(/\b[A-Z]{5,}\b/g, w => w[0] + w.slice(1).toLowerCase()).replace(/^[a-z]/, c => c.toUpperCase());
  const end = t.search(/[.;](\s|$)/);
  const sentence = end > 0 ? `${t.slice(0, end)}.` : t;
  return sentence.length > 160 ? `${sentence.slice(0, 159).trimEnd()}…` : sentence;
}
const pageDir = (p: NodeLike) => (p.spec.sourceRefs?.[0] ?? "").replace(/page\.tsx$/, "");
const inScope = (path: string, scope: string[]) => scope.some(s => s.endsWith("/") ? path.startsWith(s) : path === s);

export function productMap({ nodes, edges, jobs }: { nodes: NodeLike[]; edges: EdgeLike[]; jobs: JobLike[] }): ProductMap {
  const pathOf = new Map<string, string>(), nodeById = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) if ((n.spec.kind === "resource" || activePage(n)) && n.spec.sourceRefs?.[0]) pathOf.set(n.id, n.spec.sourceRefs[0]);
  const nodeByPath = new Map([...pathOf].map(([id, path]) => [path, nodeById.get(id)!]));
  const appForSource = (path: string) => {
    const recorded = recordedApp(nodeByPath.get(path));
    return recorded === "unknown" ? sourceApp(path) : recorded;
  };
  const appForNode = (node: NodeLike) => {
    const recorded = recordedApp(node);
    return recorded === "unknown" ? unionApps((node.spec.sourceRefs ?? []).map(appForSource)) : recorded;
  };
  const sharedProduct = (n: NodeLike) => n.spec.product === "crm" || n.spec.product === "studio" || n.spec.section === "CRM" || n.spec.section === "Studio";
  const removed = new Set(nodes.filter(n => n.spec.kind === "page" && removedSource(n)).map(n => n.id));
  const imports = new Map<string, string[]>(), importers = new Map<string, string[]>();
  for (const e of edges) if (e.kind === "uses" && !removed.has(e.fromId) && !removed.has(e.toId)) {
    imports.set(e.fromId, [...(imports.get(e.fromId) ?? []), e.toId]);
    importers.set(e.toId, [...(importers.get(e.toId) ?? []), e.fromId]);
  }
  // Hubs (files imported almost everywhere, like the database client) say nothing about what a file is part of.
  const hub = (id: string) => (importers.get(id)?.length ?? 0) > 15;
  /** A file and what it imports, up to two steps. */
  const reach = (id: string) => { const one = imports.get(id) ?? []; return [id, ...one, ...one.flatMap(x => imports.get(x) ?? [])]; };
  const paths = (ids: Iterable<string>) => [...new Set([...ids].map(id => pathOf.get(id)).filter((p): p is string => !!p))];
  const pages = nodes.filter(activePage).sort((a, b) => pageName(a).localeCompare(pageName(b)) || a.id.localeCompare(b.id));
  const pageReach = new Map(pages.map(p => [p.id, paths(reach(p.id))]));
  const pageApps = new Map(pages.map(p => {
    const app = appForNode(p);
    return [p.id, app === "unknown" && sharedProduct(p) ? "both" : app] as const;
  }));
  const appForSourceId = (id: string) => {
    const node = nodeById.get(id);
    return pageApps.get(id) ?? (node?.spec.kind === "resource" ? appForNode(node) : "unknown");
  };

  const features: Feature[] = [], index = new Map<string, Feature>();
  // Seeds: the status with no work, and a place fixed by the record itself (feature records naming their product).
  const seed = new Map<string, { fallback: Status; fixed: boolean; roots: string[]; shared: boolean }>();
  type Draft = Pick<Feature, "id" | "kind" | "name" | "summary" | "pageIds" | "files"> & Partial<Pick<Feature, "nodeId" | "areas" | "app">> & { fallback: Status; roots?: string[]; shared?: boolean };
  const draft = ({ fallback, roots, shared = false, ...f }: Draft) => {
    const item: Feature = { areas: [], app: "unknown", ...f, status: fallback, tech: [], jobIds: [], workPageIds: [], processIds: [], relatedIds: [], text: "" };
    seed.set(item.id, { fallback, fixed: !!f.areas, roots: roots ?? [], shared });
    features.push(item); index.set(item.id, item);
    return item;
  };

  // Only the restricted workspace view supplies primaryArea. Identity is independent
  // of scanner defaults, the original product, coverage and the feature ID prefix.
  const confirmed = new Set<string>();
  for (const n of nodes) {
    const { kind, primaryArea, name, purpose } = n.spec;
    if (kind !== "feature" && !(kind === "process" && primaryArea)) continue;
    const linked = edges.filter(e => e.fromId === n.id && ["reads", "writes", "uses"].includes(e.kind)).map(e => e.toId);
    const contains = new Set(edges.filter(e => e.toId === n.id && e.kind === "contains").map(e => e.fromId));
    const pageIds = pages.filter(p => contains.has(p.id)).map(p => p.id);
    const record = { id: n.id, nodeId: n.id, name, summary: firstLine(purpose) };
    if (primaryArea) {
      confirmed.add(n.id);
      const app = n.spec.app ?? "unknown";
      const resources = linked.filter(id => {
        const node = nodeById.get(id);
        // A scanner default or a route on a resource cannot establish its edition.
        return node?.spec.kind === "resource" && !removedSource(node) && overlap(app, explicitApp(node));
      });
      draft({ ...record, kind, areas: [primaryArea], app, fallback: "idea",
        pageIds: pageIds.filter(id => overlap(app, pageApps.get(id)!)),
        files: [...new Set([...(n.spec.sourceRefs ?? []), ...paths(resources)])].sort() });
      continue;
    }
    const exists = n.id.startsWith("feature-") || n.spec.coverage === "confirmed";
    const files = [...new Set([...(n.spec.sourceRefs ?? []), ...paths(linked)])];
    const explicit = explicitApp(n);
    const observed = unionApps([routeApp(n.spec.route), ...[...pageIds, ...linked].map(appForSourceId), ...files.map(appForSource)]);
    const app = explicit === "unknown" ? observed : explicit;
    draft({ ...record, kind: "feature", fallback: exists ? "done" : "idea",
      pageIds, files, app, shared: sharedProduct(n) || files.some(sharedSource), ...(n.spec.product === "studio" ? { areas: ["Studio"] } : {}) });
  }
  // Inferred entries keep their own display keys. A matching name is insufficient
  // to pair a scheduled route with a queue or to identify an assigned process.
  type ProcessFile = { id: string; name: string; cron: boolean; app: App };
  const processFiles = new Map<string, ProcessFile[]>();
  for (const [id, p] of pathOf) {
    const m = /^app\/api\/cron\/([^/]+)\/route\.ts$/.exec(p) ?? /^lib\/queue\/([^/.]+)\.ts$/.exec(p);
    if (!m || m[1] === "job-id") continue;
    const words = label(m[1]).toLowerCase();
    if (!words) continue;
    const name = (words[0].toUpperCase() + words.slice(1)).replace(/\b(ai|sms|crm|ghl|whatsapp|gmail|outlook)\b/gi, w => processWords[w.toLowerCase()]);
    const key = `process:${slug(name)}`;
    const file = { id, name, cron: p.startsWith("app/"), app: appForSourceId(id) };
    processFiles.set(key, [...(processFiles.get(key) ?? []), file]);
  }
  for (const [key, files] of processFiles) {
    const cron = files.find(f => f.cron), queue = files.find(f => !f.cron);
    const paired = files.length === 2 && cron && queue && cron.name === queue.name &&
      imports.get(cron.id)?.includes(queue.id) &&
      (cron.app === "unknown" || queue.app === "unknown" || overlap(cron.app, queue.app));
    const groups = paired ? [[cron, queue]] : files.map(file => [file]);
    for (const group of groups) {
      const first = group[0], ids = group.map(f => f.id);
      const area = paths(ids).map(areaOfPath).find(Boolean) ?? "CRM";
      const summary = paired ? "Runs on a schedule and through the background queue." : first.cron ? "Runs on a schedule." : "Runs in the background queue.";
      draft({ id: groups.length === 1 ? key : `${key}:${first.id}`, kind: "process", name: first.name, summary,
        fallback: "done", pageIds: [], files: paths(ids.flatMap(reach)), roots: paths(ids.flatMap(id => [id, ...(imports.get(id) ?? []).filter(x => !hub(x))])),
        areas: [area], app: unionApps(group.map(f => f.app)), shared: area === "Studio" });
    }
  }
  // Technologies.
  for (const t of technologies) {
    const files = [...pathOf.values()].filter(p => t.match.test(p));
    if (!files.length) continue;
    const pageIds = pages.filter(p => pageReach.get(p.id)!.some(x => t.match.test(x))).map(p => p.id);
    draft({ id: `tech:${slug(t.name)}`, kind: "technology", name: t.name, summary: t.about, fallback: "done", files, pageIds, shared: files.some(sharedSource),
      app: unionApps([...files.map(appForSource), ...pageIds.map(id => pageApps.get(id)!)]) });
  }

  // Work: each record attaches to exactly one entry.
  const byJob = new Map<string, string>(), storyRank = new Map<string, string>();
  // No stored subject participates in name matching, even before first confirmation.
  // Capture inventory paths before any job adds its own files to an entry.
  const inventory = new Map<string, { entry: Feature; paths: string[] } | undefined>();
  for (const f of features) {
    if (f.nodeId) continue;
    const key = norm(f.name);
    const paths = f.kind === "process" ? seed.get(f.id)!.roots : f.files;
    inventory.set(key, inventory.has(key) ? undefined : { entry: f, paths });
  }
  const stories = new Map<string, Feature>();
  function storyGroup(area: string) {
    const storyKey = `area:${slug(area)}`;
    const existing = stories.get(storyKey);
    if (existing) return existing;
    let id = storyKey;
    for (let i = 1; index.has(id); i++) id = `${storyKey}:${i}`;
    const group = draft({ id, kind: "feature", name: area, summary: "", fallback: "idea", pageIds: [], files: [] });
    group.storyKey = storyKey;
    stories.set(storyKey, group);
    return group;
  }
  const subjects = new Map(features.filter(f => f.nodeId).map(f => [f.id, f]));
  const pageOfJob = (j: JobLike) => {
    const ids = new Set(j.spec.nodeIds.flatMap(id => [id, ...(importers.get(id) ?? [])]));
    return pages.find(p => ids.has(p.id));
  };
  const scopeFiles = (j: JobLike) => [...new Set([...j.spec.scope.filter(s => !s.endsWith("/")), ...[...pathOf.values()].filter(p => inScope(p, j.spec.scope)), ...paths(j.spec.nodeIds)])];
  const sorted = [...jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  for (const j of sorted) {
    if (workStatus(j) === null) continue;
    const story = storyFrom(j.checkpoint), area = story?.area?.trim();
    const ids = [...new Set(j.spec.nodeIds)];
    const explicit = ids.map(id => subjects.get(id)).filter((f): f is Feature => !!f);
    // Keep multi-subject work reachable by job ID without choosing an owner
    // by input order, a story, an importer or an edition filter.
    const ambiguous = explicit.length > 1 || ids.some(id => !nodeById.has(id));
    const files = scopeFiles(j);
    let target: Feature | undefined = ambiguous ? undefined : explicit[0];
    if (!ambiguous && !target && area) {
      const match = inventory.get(norm(area));
      target = match && files.some(path => match.paths.includes(path)) ? match.entry : storyGroup(area);
    }
    if (!ambiguous && !target) {
      const page = pageOfJob(j);
      if (page) target = index.get(`page:${page.id}`) ?? draft({ id: `page:${page.id}`, nodeId: page.id, kind: "page", name: pageName(page), summary: "", fallback: "idea", pageIds: [page.id], files: paths(reach(page.id)), app: pageApps.get(page.id)! });
    }
    target ??= draft({ id: `job:${j.id}`, kind: "feature", name: j.spec.title, summary: firstLine(j.spec.outcome), fallback: "idea", pageIds: [], files: [] });
    target.jobIds.push(j.id);
    byJob.set(j.id, target.id);
    target.updatedAt ??= j.updatedAt;
    // The item's story is told by the record covering the most of it (whole folders in scope, e.g. the overall
    // "Business data consolidation" rather than one of its steps), then the most recently written.
    const rank = story && `${String(j.spec.scope.filter(x => x.endsWith("/")).length).padStart(3, "0")}${story.updatedAt}`;
    // Confirmed subjects keep their own purpose. WorkItem still displays each task story.
    if (!confirmed.has(target.id) && story && rank && (!target.story || rank > storyRank.get(target.id)!)) { target.story = story; storyRank.set(target.id, rank); }
    // Work brings its pages and files along.
    target.files = [...new Set([...target.files, ...files])];
    // Work reaches a page when its scope is the page's own folder, or a file in it (or in a private "_" folder under it).
    const own = (s: string) => s.endsWith("/") ? s : s.replace(/[^/]+$/, "").replace(/(?:_[^/]+\/)+$/, "");
    const reached = pages.filter(p => j.spec.scope.some(s => pageDir(p) === own(s))).map(p => p.id);
    // A job touching a page does not create a contains edge or change confirmed scope.
    if (confirmed.has(target.id)) {
      const touched = pages.filter(p => (ids.includes(p.id) || reached.includes(p.id)) && overlap(target.app, pageApps.get(p.id)!));
      target.workPageIds = [...new Set([...target.workPageIds, ...touched.map(p => p.id)])];
      continue;
    }
    const namedPage = pageOfJob(j);
    target.workPageIds = [...new Set([...target.workPageIds, ...reached, ...(namedPage ? [namedPage.id] : [])])];
    const scopedPages = pages.filter(p => inScope(p.spec.sourceRefs?.[0] ?? "", j.spec.scope)).map(p => p.id);
    if (target.kind !== "page") {
      target.pageIds = [...new Set([...target.pageIds, ...scopedPages, ...(namedPage ? [namedPage.id] : [])])];
      if (explicitApp(nodeById.get(target.nodeId ?? "")) === "unknown") {
        // A page picked through an importer is a navigation link. Use direct job scope for the edition.
        const jobPaths = [...new Set([...files, ...j.spec.scope])];
        const jobSources = [...new Set([...reached, ...scopedPages, ...j.spec.nodeIds])];
        const jobApp = unionApps([...jobPaths.map(appForSource), ...jobSources.map(appForSourceId)]);
        target.app = unionApps([target.app, jobApp === "unknown" && jobPaths.some(sharedSource) ? "both" : jobApp]);
      }
    }
  }

  // Derived fields: status, summary, places, technologies, processes and related features.
  const jobById = new Map(jobs.map(j => [j.id, j]));
  const processes = features.filter(f => f.kind === "process").sort((a, b) => a.id.localeCompare(b.id));
  for (const f of features) {
    const { fallback, fixed, shared } = seed.get(f.id)!, work = f.jobIds.map(id => jobById.get(id)!);
    if (f.app === "unknown" && shared) f.app = "both";
    f.status = statusOf(work.map(workStatus), fallback);
    if (f.story) f.summary = firstLine(f.story.concept);
    else if (!f.summary) {
      const page = f.kind === "page" ? nodeById.get(f.nodeId!) : undefined;
      f.summary = page && !/^Source inventory/.test(page.spec.purpose) ? firstLine(page.spec.purpose) : work[0] ? firstLine(work[0].spec.outcome) : "";
    }
    // Place: the sections of its pages and the areas of its files; the leading areas win.
    const pageArea = (p: NodeLike) => areaOfPath(p.spec.sourceRefs?.[0] ?? "") ?? (p.spec.section ? sectionArea[p.spec.section] ?? "Platform" : null);
    const placed = [...f.pageIds.map(id => pageArea(nodeById.get(id)!)), ...f.files.map(areaOfPath)].filter((area): area is Area => area !== null);
    if (f.kind === "technology") f.areas = areas.filter(a => placed.includes(a));
    else if (!fixed) {
      const count = new Map<Area, number>(); for (const area of placed) count.set(area, (count.get(area) ?? 0) + 1);
      const top = Math.max(0, ...count.values());
      f.areas = top ? areas.filter(a => (count.get(a) ?? 0) >= top * 0.5) : ["Platform"];
    }
    const tech = technologies.find(t => t.name === f.name && f.kind === "technology");
    f.tech = tech ? [tech.name] : technologies.filter(t => f.files.some(p => t.match.test(p))).map(t => t.name);
    if (f.kind === "process" && !f.nodeId && f.tech.length && !f.story) f.summary = `${f.summary} Uses ${f.tech.length > 1 ? `${f.tech.slice(0, -1).join(", ")} and ${f.tech.at(-1)}` : f.tech[0]}.`;
    const fileSet = new Set(f.files);
    if (tech) f.processIds = processes.filter(p => p.files.some(x => tech.match.test(x))).map(p => p.id);
    else if (f.kind !== "process") f.processIds = processes.filter(p => {
      if (!p.nodeId) return seed.get(p.id)!.roots.some(x => fileSet.has(x));
      return f.nodeId && overlap(f.app, p.app) && (p.pageIds.includes(f.nodeId) || imports.get(f.nodeId)?.includes(p.id));
    }).map(p => p.id);
  }
  const featuresOfPage = new Map<string, string[]>();
  for (const f of features) if (f.kind === "feature" && f.nodeId) for (const p of f.pageIds) featuresOfPage.set(p, [...(featuresOfPage.get(p) ?? []), f.id]);
  for (const ids of featuresOfPage.values()) ids.sort();
  for (const f of features) {
    if (f.kind !== "technology") {
      const related = new Set(f.pageIds.flatMap(p => featuresOfPage.get(p) ?? []));
      f.relatedIds = [...related].filter(id => id !== f.id &&
        ((!confirmed.has(f.id) && !confirmed.has(id)) || overlap(f.app, index.get(id)!.app)));
    }
    const story = f.story;
    f.text = norm([f.name, f.summary, kindWords[f.kind], ...f.tech, ...f.areas, ...(story ? [story.concept, ...story.achieved, ...story.howItWorks, ...story.next] : []),
      ...f.jobIds.map(id => jobById.get(id)!.spec.title), ...(f.kind === "technology" ? [] : f.pageIds.map(id => pageName(nodeById.get(id)!)))].join(" "));
  }
  // Keep old work and contains links navigable without counting them as current features or work.
  const history = new Map<string, PageHistory>();
  for (const [currentId, old] of previousPages(nodes)) {
    const entries = new Set<string>();
    const previous = edges.filter(e => e.fromId === old.id && e.kind === "contains" && subjects.has(e.toId));
    for (const id of previous.map(e => e.toId).sort()) entries.add(id);
    for (const j of sorted) {
      const entry = byJob.get(j.id);
      if (entry && (j.spec.nodeIds.includes(old.id) || j.spec.scope.some(s => s === old.spec.sourceRefs?.[0] || s === pageDir(old)))) entries.add(entry);
    }
    const current = nodeById.get(currentId)!;
    const names = norm([pageName(old), old.spec.route, pageName(current), current.spec.route].join(" "));
    for (const id of entries) index.get(id)!.text += " " + names;
    history.set(currentId, { previousId: old.id, entryIds: [...entries] });
  }
  const order = (f: Feature) => statuses.indexOf(f.status) * 10 + kinds.indexOf(f.kind);
  features.sort((a, b) => order(a) - order(b) || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { history, features, byId: new Map(features.map(f => [f.id, f])), byJob, featuresOfPage, technologies: technologies.map(t => t.name).filter(n => features.some(f => f.tech.includes(n))) };
}

/** A page's name as the user sees it: section › page. */
export function pageName(n: NodeLike) { return n.spec.section ? `${n.spec.section} › ${n.spec.name}` : n.spec.name; }

export type Filters = { q?: string; area?: Area; app?: "estio" | "substo"; kind?: Kind; tech?: string; statuses: Status[] };
export const defaultFilters: Filters = { statuses: ["doing", "idea"] };
/** Everything but status. Unscoped entries stay visible when no edition is selected. */
export function matches(f: Feature, filters: Omit<Filters, "statuses">) {
  const words = norm(filters.q ?? "").split(" ").filter(Boolean);
  return (!filters.area || f.areas.includes(filters.area)) && (!filters.app || f.app === filters.app || f.app === "both") && (!filters.kind || f.kind === filters.kind)
    && (!filters.tech || f.tech.includes(filters.tech)) && words.every(w => f.text.includes(w));
}
export function applyFilters(features: Feature[], filters: Filters) {
  const base = features.filter(f => matches(f, filters));
  return { shown: base.filter(f => filters.statuses.includes(f.status)), counts: Object.fromEntries(statuses.map(s => [s, base.filter(f => f.status === s).length])) as Record<Status, number> };
}
