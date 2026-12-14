import { createHash } from "node:crypto";
import { z } from "zod";
import { projectDependencyPositions, projectHistoryPosition, projectMetadataPosition, projectOid, type ProjectSourcePolicy } from "../knowledge-agent/project-policy";
import { relevantExchange } from "../knowledge-conversation-learning-policy";
import { StudioJobError } from "../worker/handlers";
import { indexProjectConversations } from "./knowledge-conversations";
import { page, projectArea, projectAreas, projectFileKind, projectRemovalQuote, type ProjectSavedArea, type ProjectSnapshot } from "./knowledge-read-code";

type DependencyPositions = z.infer<typeof projectDependencyPositions>;

const savedOverview = z.object({
  savedAreas: z.record(z.object({ fingerprint: z.string().regex(/^[a-f0-9]{16}$/).optional(), commit: projectOid.optional(), dependencies: projectDependencyPositions.optional() })),
  savedCommit: projectOid.nullable().optional(),
  overviewRevision: z.string().uuid().nullable().optional(),
  conversationFingerprint: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
  projectHistory: projectHistoryPosition.nullable().optional(),
  projectMetadata: projectMetadataPosition.nullable().optional(),
});
type Details = { kind: "files" | "changes" | "commits" | "conversations"; area?: string; offset?: number };

export async function planProjectOverview(snapshot: ProjectSnapshot, policy: ProjectSourcePolicy, cursor: unknown, signal: AbortSignal,
  index = indexProjectConversations, topicTerms?: string[], compact = false) {
  const parsed = savedOverview.safeParse(cursor);
  if (!parsed.success) throw new StudioJobError("knowledge_project_scope", "The saved project overview position is unavailable.", false);
  const { savedAreas, savedCommit, overviewRevision, conversationFingerprint, projectHistory, projectMetadata } = parsed.data;
  const rewritten = new Set<string>();
  const ancestry = new Map<string, boolean>();
  for (const [area, item] of Object.entries(savedAreas) as Array<[string, ProjectSavedArea]>) {
    const revision = item.commit ?? savedCommit;
    if (!revision) continue;
    if (!ancestry.has(revision)) ancestry.set(revision, await snapshot.isAncestor(revision));
    if (!ancestry.get(revision)) rewritten.add(area);
  }
  const pathByToken = new Map<string, { path: string; blob: string }>();
  const tokenByPath = new Map<string, string>();
  if (Object.values(savedAreas).some(item => item.dependencies && Object.keys(item.dependencies).length)) {
    for (const file of snapshot.files) {
      const token = snapshot.fileToken(file.path);
      pathByToken.set(token, file);
      tokenByPath.set(file.path, token);
    }
  }
  const dependencyChanges = new Map<string, string[]>();
  for (const [area, item] of Object.entries(savedAreas)) {
    const changed = Object.entries(item.dependencies ?? {}).flatMap(([consumer, dependencies]) => {
      const file = pathByToken.get(consumer);
      if (!file || !Object.entries(dependencies).some(([target, blob]) => (pathByToken.get(target)?.blob ?? null) !== blob)) return [];
      return [file.path];
    });
    if (changed.length) dependencyChanges.set(area, changed);
  }
  const areas = projectAreas(snapshot, savedAreas, new Set([...rewritten, ...dependencyChanges.keys()]));
  const byArea = new Map(areas.map(item => [item.area, item]));
  const selected = (area: typeof areas[number]) => !topicTerms || area.area in savedAreas ||
    relevantExchange([area.area, ...area.entries.map(file => file.path)].join("\n"), topicTerms);
  const changed = areas.filter(item => item.changed && selected(item));
  const pending = new Map(areas.filter(area => area.changed).map(area => [area.area, area]));
  const changedNames = new Set(changed.map(area => area.area));
  const orderedAreas = [...changed, ...areas.filter(area => !changedNames.has(area.area))];
  const indexed = await index(policy, snapshot.check, signal);
  const areaForTitle = (title: string) => {
    // Match explicit path references. A narrative title is a lead for the model, not an asserted relationship.
    const fragments = title.split(/[\s`"'<>:,]+/).map(part => part.replace(/^\.\//, "").replace(/\/$/, ""));
    return [...new Set(fragments.filter(part => part.includes("/") && snapshot.contains(part)).map(projectArea))].slice(0, 6);
  };
  const threads = indexed.entries.flatMap(({ id, provider, title, updated, cwd }) => {
    const relative = cwd === policy.root ? "" : cwd.slice(policy.root.length + 1);
    const cwdInScope = relative && (!policy.include.length || policy.include.some(prefix => relative === prefix || relative.startsWith(prefix + "/")));
    const cwdArea = cwdInScope ? projectArea(relative + "/index") : undefined;
    const cleanTitle = title && policy.exclude.some(path => title.toLowerCase().includes(path.toLowerCase())) ? null
      : title?.replaceAll(policy.root, "[project folder]") ?? null;
    const related = [...new Set([...(cwdArea && byArea.has(cwdArea) ? [cwdArea] : []), ...(cleanTitle ? areaForTitle(cleanTitle) : [])])];
    if (policy.include.length && !related.length) return [];
    return [{ id, provider, title: cleanTitle, updated, areas: related }];
  }).sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
  const fingerprint = createHash("sha256").update(JSON.stringify([indexed.state, threads])).digest("hex");
  const metadataChanged = !topicTerms && conversationFingerprint !== fingerprint;
  const historyChanged = savedCommit !== snapshot.commit;
  const exposed = new Set<string>();
  const examined = new Set<string>();
  const staged = new Map<string, string>();
  const observed = new Map<string, Record<string, string | null>>();
  const dependencies: Record<string, DependencyPositions> = Object.create(null);
  const filesByPath = new Map(snapshot.files.map(file => [file.path, file]));
  let metadataRead = Boolean(topicTerms) || indexed.state !== "unavailable" && (!metadataChanged || threads.length === 0);
  const resumeHistory = projectHistory?.tip === snapshot.commit && projectHistory.base === (savedCommit ?? null) ? projectHistory : undefined;
  let historyRead = !historyChanged || resumeHistory?.nextOffset === null;
  let nextHistoryOffset = resumeHistory?.nextOffset ?? 0;
  let historyTouched = false;
  let nextMetadataOffset = projectMetadata?.fingerprint === fingerprint ? projectMetadata.nextOffset : 0;
  const removals = new Set<string>();
  let rebuild = false;

  return {
    /** Subsequent slices can resolve these opaque IDs locally under the same grant. */
    conversationLocators: indexed.entries,
    conversationState: indexed.state,
    unchanged: !changed.length && !metadataChanged && !historyChanged && savedCommit === snapshot.commit,
    map(offset = 0) {
      const listing = page(orderedAreas.map(({ entries, ...area }) => ({ ...area, ...(topicTerms && { topicCandidate: selected(byArea.get(area.area)!) }), ...(rewritten.has(area.area) ? { rewritten: true } : {}),
        ...(dependencyChanges.has(area.area) ? { affectedConsumers: dependencyChanges.get(area.area) } : {}) })),
        offset, compact ? 4 : 16, "areas");
      for (const item of listing.areas) exposed.add(item.area);
      return { commit: snapshot.commit, ...listing, changedAreas: changed.length,
        conversations: { state: indexed.state, count: threads.length, changed: metadataChanged }, historyChanged: !historyRead, historyOffset: nextHistoryOffset, metadataOffset: nextMetadataOffset };
    },
    async removalEvidence(path: string, previous: string, quote: string) {
      return removals.has(`${previous}:${path}`) && projectRemovalQuote(path) === quote
        ? snapshot.removal(path, previous) : null;
    },
    observeFile(path: string, imports: string[] = []) {
      const area = projectArea(path);
      examined.add(area);
      const consumer = tokenByPath.get(path) ?? snapshot.fileToken(path);
      const previous = savedAreas[area]?.dependencies?.[consumer] ?? {};
      const targets = imports.flatMap(target => {
        const file = filesByPath.get(target);
        return file ? [[tokenByPath.get(target) ?? snapshot.fileToken(target), file.blob] as const] : [];
      });
      const missing = Object.entries(previous).flatMap(([target]) => pathByToken.has(target) ? [] : [[target, null] as const]);
      observed.set(path, Object.fromEntries([...targets, ...missing].slice(0, 8)));
    },
    async details({ kind, area, offset: requested }: Details) {
      const offset = requested ?? (!area && kind === "commits" ? nextHistoryOffset : !area && kind === "conversations" ? nextMetadataOffset : 0);
      await snapshot.check();
      if (area && !byArea.has(area)) return { error: "not_found", message: "Choose an area from the project map." };
      if (kind === "files") {
        if (!area) return { error: "invalid_input", message: "Give an area from the project map." };
        const item = byArea.get(area)!;
        return { area, removed: item.removed, ...page(item.entries.map(file => ({ ...file, ...projectFileKind(file.path) })), offset, compact ? 4 : 20, "files") };
      }
      if (kind === "conversations") {
        const result = page(threads.filter(thread => !area || thread.areas.includes(area)), offset, compact ? 4 : 16, "conversations");
        if (indexed.state !== "unavailable" && !area && offset === nextMetadataOffset) {
          metadataRead ||= result.nextOffset === null;
          nextMetadataOffset = result.nextOffset ?? nextMetadataOffset;
        }
        return { state: indexed.state, ...result };
      }
      const previous = (area ? savedAreas[area]?.commit : undefined) ?? savedCommit ?? undefined;
      if (kind === "commits") {
        const history = await snapshot.history(previous, area, offset, compact ? 3 : undefined);
        if (!area && offset === nextHistoryOffset) {
          historyTouched = true;
          historyRead ||= history.nextOffset === null;
          nextHistoryOffset = history.nextOffset ?? nextHistoryOffset;
        }
        return history;
      }
      if (!previous) return { initial: true, changes: [], nextOffset: null };
      const result = await snapshot.compare(previous, offset, area, compact ? 4 : undefined);
      rebuild ||= result.rebuild;
      if (result.rebuild) {
        // A rewritten ref can no longer prove the deletion from this grant's ancestry.
        // Leave an entirely removed area open until there is evidence for a correction.
        return result;
      }
      const changes = result.changes.map(change => {
        if (change.blob) return change;
        removals.add(`${previous}:${change.path}`);
        examined.add(projectArea(change.path));
        return { ...change, removal: { codePath: change.path, removedFrom: previous, quote: projectRemovalQuote(change.path) } };
      });
      return { ...result, changes };
    },
    stage(positions: Record<string, string>) {
      if (Object.entries(positions).some(([area, fingerprint]) =>
        !exposed.has(area) || !examined.has(area) || pending.get(area)?.fingerprint !== fingerprint
        || dependencyChanges.get(area)?.some(path => !observed.has(path)))) return false;
      for (const [area, fingerprint] of Object.entries(positions)) {
        const previous = savedAreas[area]?.dependencies ?? {};
        const current = new Map(Object.entries(previous).filter(([consumer]) => pathByToken.has(consumer)));
        for (const [path, targets] of observed) {
          if (projectArea(path) !== area) continue;
          const consumer = tokenByPath.get(path) ?? snapshot.fileToken(path);
          if (Object.keys(targets).length) current.set(consumer, targets);
          else current.delete(consumer);
        }
        dependencies[area] = Object.fromEntries([...current].slice(0, 6));
        staged.set(area, fingerprint);
      }
      return true;
    },
    outcome() {
      const remaining = changed.filter(area => !staged.has(area.area)).length;
      const complete = remaining === 0 && historyRead;
      return {
        base: overviewRevision ?? null, complete, remaining, completed: staged.size,
        // A metadata fingerprint is an overview discovery position. It never advances an exchange cursor.
        conversationFingerprint: !topicTerms && metadataRead ? fingerprint : undefined, conversationState: indexed.state,
        conversationCount: threads.length, historyPending: !historyRead, metadataPending: !metadataRead,
        metadata: !metadataRead && nextMetadataOffset > 0 ? { fingerprint, nextOffset: nextMetadataOffset } : undefined,
        rebuilt: rebuild || rewritten.size > 0, dependencies,
        history: historyTouched ? { tip: snapshot.commit, base: savedCommit ?? null, nextOffset: historyRead ? null : nextHistoryOffset } : undefined,
      };
    },
  };
}

export function projectOverviewStatus(status: ReturnType<Awaited<ReturnType<typeof planProjectOverview>>["outcome"]>) {
  const remaining = status.remaining === 1 ? "One area needs review." : `${status.remaining} areas need review.`;
  const areas = status.completed ? `This pass covered ${status.completed} ${status.completed === 1 ? "area" : "areas"}.${status.remaining ? " " + remaining : ""}`
    : status.remaining ? remaining : "The committed area map is current.";
  const conversations = status.conversationState === "unavailable" ? "Some configured conversation locations could not be read." :
    status.metadataPending ? "Conversation metadata still needs review." :
    status.conversationState === "not_configured" ? "No conversation scope is configured." :
    `Conversation metadata entries: ${status.conversationCount}.${status.conversationState === "ready" ? "" :
      " The index uses a bounded recent window."}`;
  return [areas, status.historyPending && "Commit history still needs review.", status.rebuilt && "The pass checked rewritten Git history.",
    conversations].filter(Boolean).join(" ");
}
