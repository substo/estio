import { AiRouteUnavailableError } from "./route-errors";
import { currentCatalogDate } from "./model-policy";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import db from "@/lib/db";
import type { AiModelCapability, AiTaskId } from "@/lib/ai/model-capabilities";
import { AI_TASK_DEFINITIONS, getModelCapabilities, modelSupportsTask } from "@/lib/ai/model-capabilities";
import type { ModelOption } from "@/lib/ai/fetch-models";

export type AiProviderModelProvider = "google_gemini" | "openai_api" | "chatgpt_subscription";
export type AiProviderModelScopeType = "GLOBAL" | "LOCATION" | "USER";
export type AiProviderModelStatus = "active" | "stale" | "unavailable";

export type DiscoveredProviderModel = {
    provider: AiProviderModelProvider;
    scopeType: AiProviderModelScopeType;
    scopeId: string;
    modelId: string;
    displayName?: string | null;
    description?: string | null;
    capabilities: AiModelCapability[];
    source?: string | null;
    rawMetadata?: unknown;
    pricing?: unknown;
};

export type StoredProviderModel = DiscoveredProviderModel & {
    id: string;
    status: AiProviderModelStatus;
    firstSeenAt: Date;
    lastSeenAt: Date;
    lastCheckedAt: Date;
    unavailableSince: Date | null;
};

export type ProviderCatalogRefreshResult = {
    provider: AiProviderModelProvider;
    scopeType: AiProviderModelScopeType;
    scopeId: string;
    discovered: number;
    activated: number;
    stale: number;
    unavailable: number;
};

export type ResolvedProviderModel = {
    modelId: string;
    provider: AiProviderModelProvider;
    status: AiProviderModelStatus;
    capabilities: AiModelCapability[];
    fallbackReason?: string;
};

type RawProviderModelRow = {
    id: string;
    provider: string;
    scopeType: string;
    scopeId: string;
    modelId: string;
    displayName: string | null;
    description: string | null;
    capabilities: unknown;
    status: string;
    source: string | null;
    rawMetadata: unknown;
    firstSeenAt: Date;
    lastSeenAt: Date;
    lastCheckedAt: Date;
    unavailableSince: Date | null;
};

const STALE_TO_UNAVAILABLE_DAYS = 7;

function normalizeScopeId(scopeId?: string | null): string {
    return String(scopeId || "global").trim() || "global";
}

function normalizeCapabilities(value: unknown): AiModelCapability[] {
    const raw = Array.isArray(value) ? value : [];
    return Array.from(new Set(
        raw
            .map((item) => String(item || "").trim())
            .filter(Boolean)
    )) as AiModelCapability[];
}

function normalizeStatus(value: unknown): AiProviderModelStatus {
    const normalized = String(value || "").trim();
    if (normalized === "stale" || normalized === "unavailable") return normalized;
    return "active";
}

function toStoredProviderModel(row: RawProviderModelRow): StoredProviderModel {
    const rawMetadata = row.rawMetadata;
    const metadataRecord = rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)
        ? rawMetadata as Record<string, unknown>
        : {};

    return {
        id: row.id,
        provider: row.provider as AiProviderModelProvider,
        scopeType: row.scopeType as AiProviderModelScopeType,
        scopeId: row.scopeId,
        modelId: row.modelId,
        displayName: row.displayName,
        description: row.description,
        capabilities: Array.isArray(metadataRecord.supportedGenerationMethods)
            && !metadataRecord.supportedGenerationMethods.includes("generateContent")
            ? [] : classifyProviderModelCapabilities({provider: row.provider as AiProviderModelProvider, modelId: row.modelId}),
        status: normalizeStatus(row.status),
        source: row.source,
        rawMetadata,
        pricing: metadataRecord.providerPricing || null,
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        lastCheckedAt: row.lastCheckedAt,
        unavailableSince: row.unavailableSince,
    };
}

function mergeRawMetadataWithPricing(rawMetadata: unknown, pricing: unknown): unknown {
    const base = rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)
        ? rawMetadata as Record<string, unknown>
        : rawMetadata === undefined || rawMetadata === null
            ? {}
            : { providerRawMetadata: rawMetadata };

    if (pricing === undefined || pricing === null) return base;

    return {
        ...base,
        providerPricing: pricing,
    };
}

function storedModelSupportsTask(record: StoredProviderModel, taskId: AiTaskId): boolean {
    return modelSupportsTask({ value: record.modelId }, taskId)
        && AI_TASK_DEFINITIONS[taskId].requiredCapabilities.every(cap => record.capabilities.includes(cap));
}

function isMissingCatalogTableError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error || "");
    return /ai_provider_models/i.test(message) && /(does not exist|P2021|relation)/i.test(message);
}

export function classifyProviderModelCapabilities(input: {
    provider: AiProviderModelProvider;
    modelId: string;
    label?: string | null;
    description?: string | null;
}): AiModelCapability[] {
    const value = input.modelId.trim();
    if (input.provider === "chatgpt_subscription") return []; // Requires the bound login's own report.
    if (input.provider === "google_gemini" && value.includes(":")) return [];
    return getModelCapabilities({ value: input.provider === "openai_api" && !value.startsWith("openai:") ? "openai:" + value : value });
}

export function calculateMissingProviderModelStatus(input: {
    lastSeenAt: Date;
    checkedAt: Date;
    staleToUnavailableDays?: number;
}): AiProviderModelStatus {
    const days = input.staleToUnavailableDays ?? STALE_TO_UNAVAILABLE_DAYS;
    const elapsedMs = input.checkedAt.getTime() - input.lastSeenAt.getTime();
    const thresholdMs = days * 24 * 60 * 60 * 1000;
    return elapsedMs >= thresholdMs ? "unavailable" : "stale";
}

export async function getStoredProviderModels(input: {
    provider?: AiProviderModelProvider;
    scopeType?: AiProviderModelScopeType;
    scopeId?: string;
    includeUnavailable?: boolean;
    currentCredential?: boolean;
    tx?: Prisma.TransactionClient;
} = {}): Promise<StoredProviderModel[]> {
    try {
        const provider = input.provider || null;
        const scopeType = input.scopeType || null;
        const scopeId = input.scopeId ? normalizeScopeId(input.scopeId) : null;
        const includeUnavailable = input.includeUnavailable === true;

        const rows = await (input.tx ?? db).$queryRaw<RawProviderModelRow[]>(Prisma.sql`
            SELECT
                id,
                provider,
                scope_type AS "scopeType",
                scope_id AS "scopeId",
                model_id AS "modelId",
                display_name AS "displayName",
                description,
                capabilities,
                status,
                source,
                raw_metadata AS "rawMetadata",
                first_seen_at AS "firstSeenAt",
                last_seen_at AS "lastSeenAt",
                last_checked_at AS "lastCheckedAt",
                unavailable_since AS "unavailableSince"
            FROM ai_provider_models m
            WHERE (${provider}::text IS NULL OR provider = ${provider})
              AND (${scopeType}::text IS NULL OR scope_type = ${scopeType})
              AND (${scopeId}::text IS NULL OR scope_id = ${scopeId})
              AND (${includeUnavailable}::boolean OR status <> 'unavailable')
              AND (${input.currentCredential !== true}::boolean OR m.scope_type = 'GLOBAL' OR EXISTS (
                  SELECT 1 FROM settings_secrets s
                  WHERE s.scope_type::text = m.scope_type AND s.scope_id = m.scope_id
                    AND ((m.scope_type = 'LOCATION' AND s.domain = 'location.ai')
                      OR (m.scope_type = 'USER' AND m.provider = 'openai_api' AND s.domain = 'user.integrations.openai'))
                    AND s.updated_at <= m.last_seen_at
                    AND s.secret_key = CASE m.provider WHEN 'google_gemini' THEN 'google_ai_api_key'
                      WHEN 'openai_api' THEN 'openai_api_key' END
              ))
            ORDER BY status ASC, display_name DESC NULLS LAST, model_id DESC
        `);

        return rows.map(toStoredProviderModel);
    } catch (error) {
        if (isMissingCatalogTableError(error)) return [];
        throw error;
    }
}

export async function getStoredProviderModelOptions(input: {
    provider: AiProviderModelProvider;
    scopeType: AiProviderModelScopeType;
    scopeId: string;
    taskId?: AiTaskId;
}): Promise<ModelOption[]> {
    const records = await getStoredProviderModels({
        provider: input.provider,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        currentCredential: true,
    });

    return records
        .filter((record) => record.status === "active" && currentCatalogDate(record.lastSeenAt))
        .filter(record => record.capabilities.length > 0)
        .filter((record) => !input.taskId || storedModelSupportsTask(record, input.taskId))
        .map((record) => ({
            value: record.modelId,
            label: record.displayName || record.modelId,
            description: record.description || undefined,
        }));
}

export async function refreshProviderModelCatalog(input: {
    provider: AiProviderModelProvider;
    scopeType: AiProviderModelScopeType;
    scopeId: string;
    models: DiscoveredProviderModel[];
    checkedAt?: Date;
    staleToUnavailableDays?: number;
    tx?: Prisma.TransactionClient;
}): Promise<ProviderCatalogRefreshResult> {
    const client = input.tx ?? db;
    const checkedAt = input.checkedAt || new Date();
    const scopeId = normalizeScopeId(input.scopeId);
    const deduped = new Map<string, DiscoveredProviderModel>();

    for (const model of input.models) {
        const modelId = String(model.modelId || "").trim();
        if (!modelId) continue;
        deduped.set(modelId, {
            ...model,
            scopeId,
            modelId,
            capabilities: normalizeCapabilities(model.capabilities),
            rawMetadata: mergeRawMetadataWithPricing(model.rawMetadata, model.pricing),
        });
    }

    for (const model of deduped.values()) {
        await client.$executeRaw(Prisma.sql`
            INSERT INTO ai_provider_models (
                id,
                provider,
                scope_type,
                scope_id,
                model_id,
                display_name,
                description,
                capabilities,
                status,
                source,
                raw_metadata,
                first_seen_at,
                last_seen_at,
                last_checked_at,
                unavailable_since,
                updated_at
            ) VALUES (
                ${randomUUID()},
                ${input.provider},
                ${input.scopeType},
                ${scopeId},
                ${model.modelId},
                ${model.displayName || null},
                ${model.description || null},
                ${JSON.stringify(model.capabilities)}::jsonb,
                'active',
                ${model.source || null},
                ${JSON.stringify(model.rawMetadata || null)}::jsonb,
                ${checkedAt},
                ${checkedAt},
                ${checkedAt},
                NULL,
                ${checkedAt}
            )
            ON CONFLICT (provider, scope_type, scope_id, model_id)
            DO UPDATE SET
                display_name = EXCLUDED.display_name,
                description = EXCLUDED.description,
                capabilities = EXCLUDED.capabilities,
                status = 'active',
                source = EXCLUDED.source,
                raw_metadata = EXCLUDED.raw_metadata,
                last_seen_at = EXCLUDED.last_seen_at,
                last_checked_at = EXCLUDED.last_checked_at,
                unavailable_since = NULL,
                updated_at = EXCLUDED.updated_at
            WHERE ai_provider_models.last_checked_at <= EXCLUDED.last_checked_at
        `);
    }

    const existing = await getStoredProviderModels({
        provider: input.provider,
        scopeType: input.scopeType,
        scopeId,
        includeUnavailable: true,
        tx: input.tx,
    });
    const seen = new Set(deduped.keys());
    let stale = 0;
    let unavailable = 0;

    for (const record of existing) {
        if (seen.has(record.modelId) || record.status === "unavailable") continue;

        const nextStatus = calculateMissingProviderModelStatus({
            lastSeenAt: record.lastSeenAt,
            checkedAt,
            staleToUnavailableDays: input.staleToUnavailableDays,
        });
        if (nextStatus === "unavailable") unavailable += 1;
        else stale += 1;

        await client.$executeRaw(Prisma.sql`
            UPDATE ai_provider_models
            SET
                status = ${nextStatus},
                last_checked_at = ${checkedAt},
                unavailable_since = CASE
                    WHEN ${nextStatus} = 'unavailable' THEN COALESCE(unavailable_since, ${checkedAt})
                    ELSE unavailable_since
                END,
                updated_at = ${checkedAt}
            WHERE id = ${record.id} AND last_checked_at <= ${checkedAt}
        `);
    }

    return {
        provider: input.provider,
        scopeType: input.scopeType,
        scopeId,
        discovered: deduped.size,
        activated: deduped.size,
        stale,
        unavailable,
    };
}

export async function resolveProviderModelForTask(input: {
    provider: AiProviderModelProvider;
    scopeType: AiProviderModelScopeType;
    scopeId: string;
    taskId: AiTaskId;
    requestedModel?: string | null;
}): Promise<ResolvedProviderModel | null> {
    const requested = String(input.requestedModel || "").trim();
    const records = await getStoredProviderModels({
        provider: input.provider,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        includeUnavailable: true,
        currentCredential: true,
    });

    const active = records.filter((record) => record.status === "active" && currentCatalogDate(record.lastSeenAt));
    const requestedRecord = requested
        ? active.find((record) => record.modelId === requested)
        : null;
    if (requestedRecord?.status === "active" && storedModelSupportsTask(requestedRecord, input.taskId)) {
        return {
            modelId: requestedRecord.modelId,
            provider: requestedRecord.provider,
            status: requestedRecord.status,
            capabilities: requestedRecord.capabilities,
        };
    }

    return null;
}

/** Check again after loading the key. A cached plan can outlive a reconnect or a model withdrawal. */
export async function requireCurrentTextModel(locationId: string, model: string) {
    const current = await resolveProviderModelForTask({
        provider: model.startsWith("openai:") ? "openai_api" : "google_gemini",
        scopeType: "LOCATION", scopeId: locationId, taskId: "general.text", requestedModel: model,
    });
    if (!current) throw new AiRouteUnavailableError("The selected API model is unavailable. Refresh the catalog in AI settings.");
}
