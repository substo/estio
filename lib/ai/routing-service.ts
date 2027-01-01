import "server-only";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { settingsService } from "@/lib/settings/service";
import { getStudioAccess, type StudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { studioDb } from "@/lib/studio/studio-db";
import { StudioDbError } from "@/lib/studio/db";
import { aiRoutingDocument, getLocationAiBudget, readLocationAiRouting, type AiRoutingBudget } from "./routing-store";
import { getAiConnections } from "./connections";
import { toClientConnection, type AiClientConnection } from "./connections-model";
import { aiRoutingSettingsSchema, orderAiRouteSteps, type AiRoutingSettings } from "./routing";
import type { AiRoutedOperation } from "./workflow-capabilities";

import { AiRoutingError, resolveLocationAiRoute as resolveAuthorizedLocationAiRoute, toStudioTextRoute, type LocationAiRouteOptions } from "./location-ai-route";
export { AiRoutingError, DEFAULT_PAID_ESTIMATE_MICROS, toStudioTextRoute } from "./location-ai-route";

/**
 * Location AI routing for both apps (Estio CRM and Studio share one Location settings model). Reads are for Location
 * members; saving the order/task models needs AI-manager authority (Location admin, signed in as themselves).
 */

export type { AiRoutingBudget } from "./routing-store";
export { getLocationAiBudget } from "./routing-store";
export type LocationAiRoutingView = {
  connections: AiClientConnection[];
  chain: AiRoutingSettings["chain"];
  taskDefaults: AiRoutingSettings["taskDefaults"];
  knowledgeEmbeddingOrder?: AiRoutingSettings["knowledgeEmbeddingOrder"];
  /** False until an admin saves an order; the chain shown is then the no-paid default. */
  saved: boolean;
  /** Settings document version for optimistic saves. */
  version: number;
  budget: AiRoutingBudget | null;
  canManage: boolean;
  subscriptionOptIn?: { enabled: boolean; canChange: boolean };
  maintenanceSubscription?: { enabled: boolean; canChange: boolean; canEnable: boolean; locationName: string };
};
const readRouting = readLocationAiRouting;
const routingDoc = aiRoutingDocument;

async function requireAccess(locationId: string) {
  const access = await getStudioAccess(locationId);
  if (!access) throw new AiRoutingError("Access denied.", 403);
  return access;
}

/** GET model for /api/studio/ai-routing and both settings pages. Only the viewer's own Mac subscriptions are listed. */
export async function getLocationAiRouting(locationId: string): Promise<LocationAiRoutingView> {
  const access = await requireAccess(locationId);
  const { actor } = await auth();
  const canManage = canManageStudioAi(access) && !actor;
  const [{ settings, saved, version }, ai, budget, owners, maintenance] = await Promise.all([
    readRouting(access.locationId), getAiConnections(access.locationId), canManage ? getLocationAiBudget(access.locationId) : null,
    studioDb.call<string[]>("studio_knowledge_subscription_optin_owners", { p_location: access.locationId }),
    studioDb.call<{ grantId: string | null; canEnable: boolean }>("studio_knowledge_maintenance_subscription", {
      p_location: access.locationId, p_app: access.app, p_user: access.userId,
    }),
  ]);
  const visible = (ai.connections ?? []).filter(c => c.scope !== "device" || (!actor && c.ownerUserId === access.userId));
  return { connections: visible.map(c => toClientConnection(c, access.userId)), chain: orderAiRouteSteps(settings.chain), taskDefaults: settings.taskDefaults, knowledgeEmbeddingOrder: settings.knowledgeEmbeddingOrder, saved, version, budget,
    canManage,
    subscriptionOptIn: { enabled: owners.includes(access.userId), canChange: !actor },
    maintenanceSubscription: { enabled: maintenance.grantId !== null, canChange: !actor,
      canEnable: maintenance.canEnable, locationName: access.locationName } };
}

/** A member controls only their own grant, independently of the Location order. */
export async function saveKnowledgeSubscriptionOptIn(locationId: string, enabled: boolean, purpose: "paste" | "outline" = "paste") {
  const access = await requireAccess(locationId);
  if ((await auth()).actor) throw new AiRoutingError("Sign in as yourself to change your subscription permission.", 403);
  try {
    const command = purpose === "outline" ? "studio_set_knowledge_maintenance_subscription" : "studio_set_knowledge_subscription_optin";
    return await studioDb.call<{ optedIn: boolean }>(command, {
      p_location: access.locationId, p_app: access.app, p_user: access.userId, p_enabled: enabled,
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "42501") {
      throw new AiRoutingError(purpose === "outline" && enabled
        ? "Only a current Knowledge decision-maker can allow scheduled outline comparisons."
        : "Location access changed. Reload and try again.", 403);
    }
    throw error;
  }
}

/** Save the order and per-task models. The monthly cap is saved through the existing budget command (atomic, AI-manager locked). */
export async function saveLocationAiRouting(locationId: string, input: { chain: unknown; taskDefaults?: unknown; knowledgeEmbeddingOrder?: unknown; expectedVersion: number; monthlyCapMicros?: number }) {
  const access = await requireAccess(locationId);
  if ((await auth()).actor || !canManageStudioAi(access)) throw new AiRoutingError("Only a Location admin, signed in as themselves, can change AI settings.", 403);
  const parsed = aiRoutingSettingsSchema.safeParse({ version: 1, chain: input.chain, taskDefaults: input.taskDefaults ?? {}, knowledgeEmbeddingOrder: input.knowledgeEmbeddingOrder });
  if (!parsed.success) throw new AiRoutingError(parsed.error.issues[0]?.message ?? "Invalid AI order.");
  const actorUserId = (await db.user.findFirst({ where: { clerkId: access.userId, authRealm: access.app }, select: { id: true } }))?.id ?? null;
  const current = await settingsService.getDocument<Record<string, unknown>>(routingDoc(access.locationId));
  // A new document needs the AI domain's one required field; 90 days is the CRM settings default.
  const base = current?.payload ?? { whatsappTranscriptRetentionDays: 90 };
  const previous = aiRoutingSettingsSchema.safeParse(base.aiRouting).data;
  // Check only changed pins. A stale preference must remain editable during an outage.
  const changed = parsed.data.chain.filter(step => {
    const old = previous?.chain.find(c => c.kind === step.kind);
    return step.model && (step.model !== old?.model || (step.reasoning && step.reasoning !== old?.reasoning));
  });
  const tasks = Object.entries(parsed.data.taskDefaults).flatMap(([family, defaults]) =>
    Object.entries(defaults).filter(([kind, model]) =>
      model !== previous?.taskDefaults[family as keyof AiRoutingSettings["taskDefaults"]]?.[kind as keyof typeof defaults])
      .map(([kind, model]) => ({ kind, model, reasoning: undefined })));
  if (changed.length || tasks.length) {
    const connections = (await getAiConnections(access.locationId)).connections ?? [];
    for (const step of [...changed, ...tasks]) {
      const current = connections.filter(c => c.kind === step.kind && c.status === "ready"
        && (c.scope !== "device" || c.ownerUserId === access.userId)).flatMap(c => c.models);
      const choice = current.find(m => m.id === step.model);
      if (!choice) throw new AiRoutingError("This model is unavailable. Refresh the model list or choose another model.", 409);
      if (step.reasoning && !choice.efforts?.includes(step.reasoning))
        throw new AiRoutingError("This login no longer reports that reasoning level. Reload AI settings and choose a current option.", 409);
    }
  }
  const embeddingOrder = parsed.data.knowledgeEmbeddingOrder ?? previous?.knowledgeEmbeddingOrder;
  const aiRouting = { version: parsed.data.version, chain: parsed.data.chain, taskDefaults: parsed.data.taskDefaults,
    ...(embeddingOrder !== undefined ? { knowledgeEmbeddingOrder: embeddingOrder } : {}) };
  await settingsService.upsertDocument({ ...routingDoc(access.locationId), payload: { ...base, aiRouting }, actorUserId, expectedVersion: input.expectedVersion, schemaVersion: 1 });
  if (input.monthlyCapMicros !== undefined)
    await studioDb.call("studio_set_ai_budget", { p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId, p_monthly_budget_micros: input.monthlyCapMicros });
  return getLocationAiRouting(access.locationId);
}

/** Resolve an operation using the request's Location membership. */
export async function resolveLocationAiRoute(locationId: string, operation: AiRoutedOperation,
  options: LocationAiRouteOptions & { access?: StudioAccess; authorizedBackgroundMac?: boolean } = {}) {
  const access = options.access ?? await requireAccess(locationId);
  return resolveAuthorizedLocationAiRoute(access.locationId, operation, { ...options, actorId: access.userId });
}

export type StudioTextOperation = "idea_review" | "script_brief" | "knowledge_extract" | "video_template" | "source_assist";
/**
 * For a Studio text request that follows the Location order: attach the resolved
 * route. Pass the result as `p_command` to studio_enqueue_routed_text_run (directly or via the video-template/source-assist
 * wrappers). Throws AiRoutingError(409) with the stop reason when nothing can run.
 */
export async function withStudioTextRoute<T extends Record<string, unknown>>(locationId: string, operation: StudioTextOperation, command: T, access?: StudioAccess) {
  const decision = await resolveLocationAiRoute(locationId, operation, { access });
  return { ...command, route: toStudioTextRoute(decision) };
}
