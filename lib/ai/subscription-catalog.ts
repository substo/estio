import { CATALOG_TTL_MS, CODEX_EFFORTS, type CodexEffort } from "./model-policy";
import type { Prisma } from "@prisma/client";
import db from "@/lib/db";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";

export type SubscriptionScope = { scopeType: "LOCATION" | "USER"; scopeId: string };
export const prefix = "chatgpt_subscription:";
export const catalogProvider = "chatgpt_subscription";
// A failed daily run may retain the last complete report for one more cycle.
const MAX_AGE = CATALOG_TTL_MS;

export function isEligibleLocationChatGptConnection(connection: any): boolean {
    const credentialKind = String(connection?.credentialKind || "");
    const eligibility = String(connection?.eligibility || "");
    const workspaceCredential = ["workspace_access_token", "enterprise_access_token"].includes(credentialKind)
        && ["business_or_enterprise_automation", "workspace_automation", "enterprise_automation"].includes(eligibility);
    const locationOwnedCredential = credentialKind === "managed_chatgpt"
        && eligibility === "location_owned_subscription";
    return connection?.enabled === true
        && (workspaceCredential || locationOwnedCredential)
        && connection?.health === "connected"
        && Boolean(connection?.verifiedAt);
}

export function subscriptionSettings(scope: SubscriptionScope) {
    return { ...scope, domain: scope.scopeType === "USER" ? SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS : SETTINGS_DOMAINS.LOCATION_INTEGRATIONS };
}

/** Read account metadata only. A reconnect changes the session, even in the same workspace. */
export async function subscriptionIdentity(scope: SubscriptionScope, client: Prisma.TransactionClient = db) {
    if (!scope.scopeId.trim()) return null;
    const where = subscriptionSettings(scope);
    const doc = await client.settingsDocument.findUnique({
        where: { scopeType_scopeId_domain: where }, select: { payload: true },
    });
    const data = doc?.payload as Record<string, any> | undefined;
    const connection = scope.scopeType === "USER" ? data : data?.chatGptSubscription;
    if (scope.scopeType === "USER"
        ? !connection?.enabled || connection.health !== "connected" || !connection.verifiedAt || connection.credentialKind !== "managed_chatgpt"
        : !isEligibleLocationChatGptConnection(connection)) return null;
    const managed = connection.credentialKind === "managed_chatgpt";
    const secretKey = managed ? SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE : SETTINGS_SECRET_KEYS.CHATGPT_CODEX_ACCESS_TOKEN;
    const secret = await client.settingsSecret.findUnique({
        where: { scopeType_scopeId_domain_secretKey: { ...where, secretKey } },
        select: { id: true, updatedAt: true },
    });
    if (!secret) return null;
    // Routine managed-token rotation preserves the login. A replacement workspace token does not.
    const binding = secret.id + "/" + (managed ? connection.catalogSession ?? "legacy" : secret.updatedAt.toISOString());
    return {
        binding, secretId: secret.id, revision: binding + "/" + secret.updatedAt.toISOString(),
        prefer: connection.preferMyConnection === true, secretKey,
        defaultTextModel: typeof connection.defaultTextModel === "string" ? connection.defaultTextModel.trim() : null,
    };
}

export async function subscriptionChoices(scope: SubscriptionScope, identity: { binding: string }) {
    const rows = await db.aiProviderModel.findMany({
        where: { ...scope, provider: catalogProvider, status: "active", source: "codex_model_list",
            lastSeenAt: { gt: new Date(Date.now() - MAX_AGE), lte: new Date() } },
        select: { modelId: true, displayName: true, rawMetadata: true }, orderBy: { modelId: "asc" },
    });
    return rows.flatMap(row => {
        const meta = row.rawMetadata as Record<string, unknown> | null;
        if (meta?.binding !== identity.binding || !row.modelId.startsWith(prefix)) return [];
        const id = row.modelId.slice(prefix.length);
        const reported = meta.efforts;
        const efforts = CODEX_EFFORTS.filter(value => Array.isArray(reported) && reported.includes(value));
        return [{ id, label: row.displayName || id, isDefault: meta.isDefault === true, efforts }];
    }).sort((a,b) => Number(b.isDefault) - Number(a.isDefault));
}

export async function getSubscriptionPicker(locationId?: string, userId?: string) {
    const empty = { models: [] as { value: string; label: string; efforts?: CodexEffort[] }[], defaultModel: "" };
    if (!locationId || process.env.CHATGPT_SUBSCRIPTION_TRANSPORT?.trim().toLowerCase() !== "codex_cli") return empty;
    let scope: SubscriptionScope = { scopeType: "LOCATION", scopeId: locationId };
    if (userId) {
        const member = await db.user.findFirst({ where: { id: userId, locations: { some: { id: locationId } } }, select: { id: true } });
        if (!member) return empty;
        const personal = { scopeType: "USER", scopeId: userId } as const;
        if ((await subscriptionIdentity(personal))?.prefer) scope = personal;
    }
    const identity = await subscriptionIdentity(scope);
    if (!identity || (scope.scopeType === "USER" && !identity.prefer)) return empty;
    const choices = await subscriptionChoices(scope, identity);
    const preferred = choices.find(model => model.isDefault);
    return {
        models: choices.map(m => ({ value: prefix + m.id, label: "ChatGPT Subscription " + m.label, ...(m.efforts.length ? { efforts: m.efforts } : {}) })),
        defaultModel: preferred ? prefix + preferred.id : "",
    };
}
