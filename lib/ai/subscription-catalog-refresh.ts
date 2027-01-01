import db from "@/lib/db";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { credentialBusy, isChatGptSubscriptionTransportEnabled, resolveCatalogCredential, withCredentialExecutionLock } from "./chatgpt-subscription";
import { refreshProviderModelCatalog } from "./provider-model-catalog";
import { catalogProvider, prefix, subscriptionIdentity, subscriptionSettings, type SubscriptionScope } from "./subscription-catalog";
import { probeSubscriptionModels } from "./subscription-model-probe";

export async function refreshSubscriptionScope(scope: SubscriptionScope) {
    if (!isChatGptSubscriptionTransportEnabled()) return false;
    return withCredentialExecutionLock(scope.scopeType.toLowerCase() + ":" + scope.scopeId, async () => {
        const previous = await subscriptionIdentity(scope);
        if (!previous) return false;
        const credential = await resolveCatalogCredential(scope);
        if (!credential || credential.revision !== previous.revision) return false;
        const checkedAt = new Date();
        const models = await probeSubscriptionModels(credential);
        // No external calls inside the transaction. A disconnect or a newer refresh wins.
        return db.$transaction(async tx => {
            const { domain } = subscriptionSettings(scope);
            await tx.$queryRaw`SELECT id FROM settings_documents WHERE scope_type::text = ${scope.scopeType}
                AND scope_id = ${scope.scopeId} AND domain = ${domain} FOR UPDATE`;
            if ((await subscriptionIdentity(scope, tx))?.binding !== previous.binding) return false;
            const latest = await tx.aiProviderModel.findFirst({
                where: { provider: catalogProvider, ...scope, lastCheckedAt: { gte: checkedAt } },
                select: { id: true },
            });
            if (latest) return false;
            await refreshProviderModelCatalog({
                ...scope, provider: catalogProvider, tx, checkedAt,
                models: models.map(({ id, label, isDefault, efforts }) => ({
                    ...scope, provider: catalogProvider, modelId: prefix + id, displayName: label,
                    capabilities: ["text", "json"], source: "codex_model_list",
                    rawMetadata: { binding: previous.binding, isDefault, efforts: efforts ?? [] },
                })),
            });
            return true;
        });
    });
}

// Start the next day on a different batch even when every probe times out.
// Rotate the first scope within each batch on subsequent passes.
export function dailyOrder(rows: SubscriptionScope[], day = Math.floor(Date.now() / 86_400_000)) {
    if (!rows.length) return [];
    const sorted = rows.slice().sort((a, b) => a.scopeType.localeCompare(b.scopeType) || a.scopeId.localeCompare(b.scopeId));
    const batch = 16; // Two workers, 120 seconds, 15 seconds per probe.
    const batches = Math.ceil(sorted.length / batch);
    const start = ((day % batches) * batch + Math.floor(day / batches) % batch) % sorted.length;
    return sorted.slice(start).concat(sorted.slice(0, start));
}

export async function refreshSubscriptionCatalogs() {
    const stats = { found: 0, refreshed: 0, skipped: 0, failed: 0, deferred: 0 };
    if (!isChatGptSubscriptionTransportEnabled()) return stats;
    const rows = await db.settingsSecret.findMany({
        where: { OR: [
            { scopeType: "LOCATION", domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS,
                secretKey: { in: [SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE, SETTINGS_SECRET_KEYS.CHATGPT_CODEX_ACCESS_TOKEN] } },
            { scopeType: "USER", domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS,
                secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE },
        ] },
        distinct: ["scopeType", "scopeId"], select: { scopeType: true, scopeId: true },
    });
    const scopes = dailyOrder(rows.filter((s): s is SubscriptionScope => s.scopeType === "LOCATION" || s.scopeType === "USER"));
    stats.found = scopes.length;
    const deadline = Date.now() + 120_000;
    async function consume() {
        while (Date.now() < deadline) {
            const scope = scopes.shift();
            if (!scope) return;
            if (credentialBusy(scope.scopeType.toLowerCase() + ":" + scope.scopeId)) {
                stats.deferred++;
                continue;
            }
            try {
                if (await refreshSubscriptionScope(scope)) stats.refreshed++;
                else stats.skipped++;
            } catch {
                // No account ids, credentials, response bodies or child errors in the cron log.
                stats.failed++;
            }
        }
    }
    await Promise.all([consume(), consume()]);
    stats.deferred += scopes.length;
    return stats;
}
