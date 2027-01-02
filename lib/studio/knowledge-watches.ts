import type { ProjectLearningStatus } from "./knowledge-project-learning-status";
import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { isKnowledgeId } from "./knowledge-policy";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { auth } from "@clerk/nextjs/server";
import { canManageStudioAi } from "./ai-settings-policy";
import { deviceOnline, readDeviceConfig, safeDeviceCapabilities, defaultDeviceConfig, type StudioDeviceConfig } from "./devices-policy";
import { executeStudioDeviceManagement } from "./devices";
import { checkoutAvailability, nextCheckoutAllowlist, withCheckoutAllowlist, type CheckoutAvailability, type ProjectCandidateView } from "./knowledge-checkouts-policy";
import { projectSourcePolicy, type ProjectSourcePolicy } from "./knowledge-agent/project-policy";
import { readWatchConfiguration, type WatchConfiguration } from "./knowledge-watches-policy";

interface WatchRequest { subjectId: string; requestId: string }
interface ExistingWatchRequest extends WatchRequest { watchId: string }

async function watchCommand(locationId: string, request: WatchRequest & { watchId?: string }, action: string, values = {}) {
  if (!isKnowledgeId(request.subjectId) || !isKnowledgeId(request.requestId) ||
      (request.watchId !== undefined && !isKnowledgeId(request.watchId))) {
    throw new StudioCommandError("Invalid source request.");
  }
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    return await studioDb.call<{ id: string }>("studio_knowledge_watch_command", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId,
      p_request: request.requestId, p_action: action,
      p_input: { subjectId: request.subjectId, id: request.watchId, ...values },
    });
  } catch (error) {
    const code = error instanceof StudioDbError ? error.code : "";
    if (code === "42501") throw new StudioCommandError("A Location owner or admin is required.", 403);
    if (code === "P0002") throw new StudioCommandError("This source or subject is unavailable.", 404);
    if (code === "KW001") throw new StudioCommandError("Approve this channel in the current Location before adding it.", 400);
    if (code === "KW006") throw new StudioCommandError("Choose a checkout allowlisted on your paired Mac.");
    if (code === "KW007") throw new StudioCommandError("A check is already running. Try again in a minute.", 409);
    if (code === "KW009") throw new StudioCommandError("Save the source settings to authorize automatic checks again. Mac sources need their original authorizer.", 409);
    if (code === "KW002") throw new StudioCommandError("Enable this source before checking it.", 409);
    if (code === "23505") throw new StudioCommandError("This request was already used. Reload Knowledge settings and try again.", 409);
    if (code === "22023") throw new StudioCommandError("This source configuration is invalid or the Location has reached its source limit.");
    throw error;
  }
}

function validated(input: WatchConfiguration) {
  try { return readWatchConfiguration(input); }
  catch (error) { throw new StudioCommandError(error instanceof Error ? error.message : "Check the source fields."); }
}

export function createKnowledgeWatch(locationId: string, input: WatchRequest & WatchConfiguration) {
  return watchCommand(locationId, input, "create", validated(input));
}

export function updateKnowledgeWatch(locationId: string, input: ExistingWatchRequest & (WatchConfiguration | { trustAutoApply: boolean })) {
  if ("sourceType" in input) return watchCommand(locationId, input, "update", validated(input));
  return watchCommand(locationId, input, "approval", { trustAutoApply: input.trustAutoApply });
}

/** Process one small batch (the recent owner-heavy conversation). The backfill cursor and schedule are untouched. */
export function quickTestKnowledgeWatch(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "quick_test");
}

export function runKnowledgeWatchNow(locationId: string, input: ExistingWatchRequest) {
  return watchCommand(locationId, input, "run");
}

export async function listKnowledgeWatches(locationId: string, subjectId: string): Promise<KnowledgeWatch[] | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return null;
  return studioDb.rows(Prisma.sql`
    WITH pending_receipts AS (
      SELECT DISTINCT ref->>'watchId' AS watch_id,u.id::text AS receipt
      FROM studio.studio_knowledge_updates u
      CROSS JOIN LATERAL jsonb_array_elements(u.evidence_refs) ref
      WHERE u.location_id=${access.locationId} AND u.subject_id=${subjectId}::uuid AND u.status='proposed'
        AND ref ? 'watchId'
      UNION ALL
      SELECT c.receipt->>'conversationWatchId',c.idempotency_key
      FROM studio.studio_knowledge_changes c
      WHERE c.location_id=${access.locationId} AND c.subject_id=${subjectId}::uuid AND c.status='pending'
        AND c.receipt ? 'conversationWatchId'
    ), proposals AS (
      SELECT watch_id,count(*)::integer AS total FROM pending_receipts GROUP BY watch_id
    )
    SELECT w.id,w.subject_id,w.source_type,w.target-'_watch' AS target,w.authority,w.cadence_hours,
      coalesce(s.title,c.label,nullif(w.target->>'title','')) AS source_name,s.platform AS source_platform,
      w.trust_auto_apply,w.enabled,(src.detached_at IS NOT NULL) AS detached,w.last_checked_at,w.last_fingerprint,w.next_run_at,w.last_error,
      CASE WHEN w.source_type IN ('agent_conversations','code_changes') THEN w.target#>'{_watch,frontier,1}' END AS progress,
      CASE WHEN w.source_type='code_changes' THEN w.target#>'{_watch,frontier,4}' END AS verified,
      CASE WHEN (j.status='running' AND j.lease_expires_at>now())
             OR (j.status='queued' AND (
                d.status='succeeded' OR (d.status='running' AND d.lease_expires_at>now())
             )) THEN 'running'
           WHEN j.status IN ('queued','running') THEN 'queued' END AS check_status,
      coalesce(j.status IN ('queued','running') AND w.target#>>'{_watch,quickTest}'='true',false) AS quick_test_pending,
      coalesce(p.total,0) AS proposal_count
    FROM studio.studio_knowledge_watches w
    LEFT JOIN studio.studio_knowledge_subject_sources src ON (src.location_id,src.watch_id)=(w.location_id,w.id)
    LEFT JOIN studio.studio_jobs j ON j.location_id=w.location_id AND j.kind='studio.knowledge_watch'
      AND j.idempotency_key='knowledge-watch:'||(w.target#>>'{_watch,token}')
      AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>now()
    LEFT JOIN studio.studio_jobs d ON d.location_id=w.location_id AND d.kind='studio.knowledge_repository'
      AND d.idempotency_key='knowledge-watch-device:'||(w.target#>>'{_watch,token}')||':repo'
      AND j.status='queued'
    LEFT JOIN proposals p ON p.watch_id=w.id::text
    LEFT JOIN studio.studio_youtube_channels c ON c.location_id=w.location_id AND c.channel_id=w.target->>'channelId'
    LEFT JOIN LATERAL (
      SELECT title,platform FROM studio.studio_knowledge_source_suggestions s
      WHERE s.location_id=w.location_id AND s.subject_id=w.subject_id AND s.created_watch_id=w.id
        AND s.status='accepted' AND s.url=w.target->>'url'
      ORDER BY s.decided_at DESC NULLS LAST,s.id LIMIT 1
    ) s ON true
    WHERE w.location_id=${access.locationId} AND w.subject_id=${subjectId}::uuid AND src.binned_at IS NULL AND w.source_type<>'code_changes' AND NOT w.target ? '_learning' ORDER BY w.enabled DESC,w.source_type,w.id`);
}

/** Local checkouts used for a learned project or a code check, without exposing internal watch controls. */
export async function listSubjectProjectPaths(locationId: string, subjectId: string): Promise<string[]> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(subjectId)) return [];
  const sources = await studioDb.rows<{ path: string }>(Prisma.sql`
    SELECT target->>'repoPath' AS path FROM studio.studio_knowledge_watches
    WHERE location_id=${access.locationId} AND subject_id=${subjectId}::uuid
      AND source_type='code_changes' AND target ? 'repoPath'
    ORDER BY path`);
  return sources.map(source => source.path).filter(Boolean);
}

export async function listConversationCheckouts(locationId: string): Promise<Array<{ path: string; t3: boolean }>> {
  const access = await getStudioAccess(locationId);
  if (!access) return [];
  return studioDb.rows(Prisma.sql`
    SELECT checkout.path, bool_or(coalesce(d.report->>'knowledgeT3Conversations' IN ('readable','immutable_snapshot'),false)) AS t3
    FROM studio.studio_devices d CROSS JOIN LATERAL
      jsonb_array_elements_text(coalesce(d.report->'knowledgeConversationCheckouts','[]'::jsonb)) checkout(path)
    WHERE d.location_id=${access.locationId} AND d.app=${access.app} AND d.created_by=${access.userId}
      AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
    GROUP BY checkout.path ORDER BY checkout.path LIMIT 40`);
}

export interface KnowledgeCheckoutState {
  availability: CheckoutAvailability;
  mac: { id: string; name: string } | null;
  checkouts: Array<{ path: string; t3: boolean }>;
  projectOverviewVersion?: 1;
  projectOllamaVersion?: 1;
  projectOverviewRuns?: Array<{ root: string; ref: string; run: ProjectLearningStatus }>;
  projectOverviewStatus?: Array<{ root: string; ref: string; learnedAt: string; remaining: number; commit: string | null; historyPending: boolean; metadataPending: boolean }>;
  projectScopes?: ProjectSourcePolicy[];
  projectTopicScopes?: Array<{ id: string; label: string; localOnly: boolean; learned: Record<string, string>; runs: Record<string, { request: string; status: ProjectLearningStatus }> }>;
  candidates: ProjectCandidateView[];
  githubRepos?: Record<string, string>;
  canManage: boolean;
}
interface OwnDevice { id: string; name: string; seen_at: string | null; report: Record<string, unknown>; desired_config: unknown; config_version: number }

async function ownDevice(locationId: string, access: { app: string; userId: string }): Promise<OwnDevice | null> {
  return studioDb.one<OwnDevice>(Prisma.sql`
    SELECT id,name,seen_at,report,desired_config,config_version FROM studio.studio_devices
    WHERE location_id=${locationId} AND app=${access.app} AND created_by=${access.userId} AND revoked_at IS NULL
    ORDER BY seen_at DESC NULLS LAST LIMIT 1`);
}

/** The signed-in Account's own paired Mac: allowed checkouts, discovered candidates and why changing them may be unavailable. */
export async function getKnowledgeCheckoutState(locationId: string, subjectId?: string): Promise<KnowledgeCheckoutState> {
  const access = await getStudioAccess(locationId);
  const empty = { mac: null, checkouts: [], candidates: [], canManage: false };
  if (!access) return { availability: "no_mac", ...empty };
  const device = await ownDevice(access.locationId, access);
  if (!device) return { availability: "no_mac", ...empty };
  const caps = safeDeviceCapabilities(device.report);
  const online = deviceOnline(device.seen_at, device.report);
  const reported = Array.isArray(caps.knowledgeConversationCheckouts) ? caps.knowledgeConversationCheckouts as string[] : [];
  const allowed = new Set(reported);
  const t3 = caps.knowledgeT3Conversations === "readable" || caps.knowledgeT3Conversations === "immutable_snapshot";
  const projects = Array.isArray(caps.knowledgeProjectCandidates) ? caps.knowledgeProjectCandidates as ProjectCandidateView[] : [];
  const candidates = projects.filter(item => !allowed.has(item.path));
  const githubRepos = Object.fromEntries(projects.flatMap(item => allowed.has(item.path) && item.githubRepo ? [[item.path, item.githubRepo]] : []));
  const canManage = canManageStudioAi(access) && !(await auth()).actor;
  const scopes = subjectId && canManage && caps.knowledgeProjectAccessVersion === 1
    ? await studioDb.rows<{ id: string; policy: unknown; cursor: unknown; registration: string; current: boolean; runs: Record<string, { request: string; status: ProjectLearningStatus }> | null }>(Prisma.sql`
      SELECT s.id,coalesce(s.locator->>'deviceConfigVersion'=${String(device.config_version)}
        AND s.locator#>>'{grant,rootId}'=${JSON.stringify(caps.knowledgeProjectRoots ?? {})}::jsonb->>(s.locator#>>'{grant,policy,root}'),false) AS "current",
        s.locator#>'{grant,policy}' AS policy,s.cursor,s.locator#>>'{grant,registration}' AS registration,
        (SELECT jsonb_object_agg(run.key,jsonb_build_object('request',run.request,
            'status',studio.studio_project_learning_status(s.location_id,${access.app},${access.userId},run.id)))
          FROM (
            SELECT DISTINCT ON (j.payload->>'topicId') j.id,j.payload->>'topicId' AS key,j.payload->>'sourceRevisionId' AS request
            FROM studio.studio_jobs j WHERE j.location_id=s.location_id AND j.device_id::text=s.locator#>>'{grant,deviceId}'
              AND j.kind='studio.knowledge_agent' AND j.payload->'projectAccess'=s.locator->'grant'
            ORDER BY j.payload->>'topicId',j.created_at DESC,j.id DESC
          ) run) AS runs
      FROM studio.studio_knowledge_subject_sources s
      WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid AND kind='local_project' AND enabled AND binned_at IS NULL AND retired_at IS NULL
        AND locator#>>'{grant,requester}'=${access.userId} AND locator#>>'{grant,app}'=${access.app}
        AND locator#>>'{grant,deviceId}'=${device.id} AND detached_at IS NULL ORDER BY created_at,id`) : [];
  const projectScopes = scopes.flatMap(({ policy }) => {
    const parsed = projectSourcePolicy.safeParse(policy);
    return parsed.success && allowed.has(parsed.data.root) ? [parsed.data] : [];
  });
  const projectTopicScopes = scopes.flatMap(({ id, policy, cursor, registration, current, runs }) => {
    const scope = projectSourcePolicy.safeParse(policy);
    if (!scope.success || !allowed.has(scope.data.root)) return [];
    const { projectTopics } = (cursor ?? {}) as { projectTopics?: Record<string, { registration?: string; learnedAt?: string }> };
    const learned = Object.fromEntries(Object.entries(projectTopics ?? {}).flatMap(([topic, position]) =>
      current && position.registration === registration && position.learnedAt ? [[topic, position.learnedAt]] : []));
    return [{ id, label: `${scope.data.root} · ${scope.data.ref}`, localOnly: scope.data.localOnly, learned, runs: runs ?? {} }];
  });
  const projectOverviewStatus = scopes.flatMap(({ policy, cursor, current }) => {
    const scope = projectSourcePolicy.safeParse(policy);
    if (!scope.success || !allowed.has(scope.data.root) || !current || !cursor || typeof cursor !== "object") return [];
    const { learnedAt, projectOverview, commit } = cursor as { learnedAt?: string; projectOverview?: { remaining?: number; historyPending?: boolean; metadataPending?: boolean }; commit?: string };
    return typeof learnedAt === "string" && typeof projectOverview?.remaining === "number"
      ? [{ root: scope.data.root, ref: scope.data.ref, learnedAt, remaining: projectOverview.remaining, commit: commit ?? null,
        historyPending: projectOverview.historyPending === true, metadataPending: projectOverview.metadataPending === true }] : [];
  });
  const projectOverviewRuns = scopes.flatMap(({ policy, runs }) => {
    const scope = projectSourcePolicy.safeParse(policy);
    const run = subjectId ? runs?.[subjectId]?.status : undefined;
    return run && scope.success && allowed.has(scope.data.root) ? [{ root: scope.data.root, ref: scope.data.ref, run }] : [];
  });
  return {
    availability: checkoutAvailability({ online, manageVersion: caps.knowledgeRepositoryManageVersion === 1 }),
    mac: { id: device.id, name: device.name }, checkouts: reported.map(path => ({ path, t3 })), candidates, githubRepos,
    canManage, projectScopes, projectTopicScopes, projectOverviewStatus, projectOverviewRuns, ...(caps.knowledgeProjectContinuationVersion === 1 ? { projectOverviewVersion: 1 } : {}),
    ...(caps.knowledgeProjectOllamaVersion === 1 ? { projectOllamaVersion: 1 } : {}),
  };
}

/** Allow or remove one checkout on the signed-in Account's own paired Mac through its saved setup. The Mac writes repositories.json. */
export async function changeKnowledgeCheckout(locationId: string, change: { allow: string } | { remove: string }) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (!canManageStudioAi(access) || (await auth()).actor) throw new StudioCommandError("A Location owner or admin is required.", 403);
  const device = await ownDevice(access.locationId, access);
  if (!device) throw new StudioCommandError("Pair your Mac first in Settings → Devices → Computer.", 409);
  const caps = safeDeviceCapabilities(device.report);
  if (!deviceOnline(device.seen_at, device.report)) throw new StudioCommandError("Your Mac is offline. Open the Studio companion on it, then try again.", 409);
  if (caps.knowledgeRepositoryManageVersion !== 1) throw new StudioCommandError("Update the Studio companion on your Mac to choose projects here.", 409);
  const stored = device.config_version > 0 ? readDeviceConfig(device.desired_config) : defaultDeviceConfig;
  const next = nextCheckoutAllowlist({
    config: stored.knowledgeRepositories,
    reported: Array.isArray(caps.knowledgeConversationCheckouts) ? caps.knowledgeConversationCheckouts as string[] : [],
    candidates: Array.isArray(caps.knowledgeProjectCandidates) ? (caps.knowledgeProjectCandidates as ProjectCandidateView[]).map(item => item.path) : [],
    change,
  });
  if (!next.ok) throw new StudioCommandError(next.error);
  const config: StudioDeviceConfig = withCheckoutAllowlist(stored, next.paths);
  if (new TextEncoder().encode(JSON.stringify(config)).length > 4000) throw new StudioCommandError("The allowed project list is too long. Remove one first.");
  try {
    await executeStudioDeviceManagement(access.locationId, { action: "save_config", deviceId: device.id, expectedVersion: device.config_version, config });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "40001") throw new StudioCommandError("Your Mac setup changed. Reload and try again.", 409);
    throw error;
  }
  return { paths: next.paths };
}
