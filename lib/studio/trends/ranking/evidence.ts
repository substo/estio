import type { StudioAccess } from "../../access";
import type { StudioDb } from "../../db";
import { defaultTrendsAuthority, type TrendsAuthority } from "../authority";
import { isIssuedGrant } from "../capability-policy";
import { CAPABILITY_REGISTER } from "../capability-register";
import type {
  CapabilityGrant, TrendsAccountType, TrendsOperation, TrendsPlatform, TrendsPostFormat, TrendsScope,
} from "../contract";
import { envOptInSource, type TrendsOptInSource } from "../opt-in";
import { derivedDeleteBy, observationDeleteBy } from "../retention";
import { grantRequirements, scheduledGrantRequirements } from "../monitoring/adapters";
import {
  classifyFacebookFormat, classifyInstagramFormat, classifyYoutubeFormat, definitionProvider,
} from "../monitoring/classify";
import { authorizeRequirements } from "../monitoring/gate";
import type { MonitorPrecision } from "../monitoring/types";
import type { TrendsConnectionProvider } from "../connection-sources";
import { isYoutubeChannelId } from "../platforms/youtube";

/** Use the request's server-resolved Studio access. Filters never carry tenant or grant information. */
export type RankingEvidenceAccess = Pick<StudioAccess, "app" | "locationId" | "userId">;

export interface RankingEvidenceQuery {
  /** ISO timestamp. Keep the same cutoff for every page of a replay. */
  asOf: string;
  /** Request a separate score.derive grant for pattern comparisons. */
  includePatterns?: boolean;
  /** A feed can recheck the SQL snapshot just before serving derived results. */
  confirmBeforeReturn?: boolean;
  filters?: {
    platform?: TrendsPlatform;
    channel?: string;
    metric?: string;
    monitorId?: string;
    contenderId?: string;
    since?: string;
    until?: string;
    checkpointHours?: 1 | 3 | 6 | 12 | 24 | 48 | 72 | 168;
    backfill?: boolean;
  };
}

export interface RankingMetadataSnapshot {
  version: 1;
  observedAt: string;
  availableAt: string;
  deleteBy: string;
  usableUntil: string;
  evidenceId: string;
  operation: TrendsOperation;
}

export interface RankingEvidenceObservation {
  /** Decimal strings preserve the full PostgreSQL bigint and numeric values. */
  observationId: string;
  value: string | null;
  contenderId: string;
  monitorId: string;
  runId: string;
  platform: TrendsPlatform;
  provider: TrendsConnectionProvider;
  accountType: TrendsAccountType;
  scope: TrendsScope;
  route: "api_hosted";
  provenance: "scheduled_monitor";
  channel: string;
  channelRecordId: string;
  externalPostId: string | null;
  /** Null when the same-page snapshot has no currently permitted metadata. */
  metadataSnapshot: RankingMetadataSnapshot | null;
  format: TrendsPostFormat | null;
  author: string | null;
  /** A provider account identifier. The caller must qualify it by platform and scope. */
  authorExternalId: string | null;
  title: string | null;
  caption: string | null;
  sponsored: boolean | null;
  /** The monitored audience boundary is `scope`. No adapter currently returns a provider audience label. */
  audience: string | null;
  metric: string;
  definition: string;
  precision: MonitorPrecision;
  state: "observed" | "hidden" | "unavailable";
  observedAt: string;
  availableAt: string;
  publishedAt: string | null;
  ageSeconds: number | null;
  checkpointHours: number | null;
  isBackfill: boolean;
  /** Original observation deadline, with PostgreSQL timestamp precision. */
  deleteBy: string;
  /** Conservative deadline after current grant and connection limits. */
  usableUntil: string;
  evidenceId: string;
  collectionOperation: TrendsOperation;
  rankingEvidenceId: string;
  /** Present only when a current score.derive grant explicitly permits patterns. */
  patternPermission?: Pick<RankingEvidenceAccess, "app" | "locationId"> & { usableUntil: string };
  consentVersion: string;
  consentGrantedAt: string;
  connectionId: string | null;
  connectionVersion: string | null;
  connectionExpiresAt: string | null;
}

export type RankingEvidenceResult =
  | { ok: true; observations: RankingEvidenceObservation[]; confirm?: () => Promise<boolean> }
  | { ok: false; reason: "unavailable" };

export type RankingEvidenceReader = (
  access: RankingEvidenceAccess, query: RankingEvidenceQuery,
) => Promise<RankingEvidenceResult>;

type EvidencePageRow = {
  observation_id: string;
  value: string | null;
  contender_id: string;
  monitor_id: string;
  run_id: string;
  platform: TrendsPlatform;
  provider: TrendsConnectionProvider;
  account_type: TrendsAccountType;
  scope: TrendsScope;
  route: "api_hosted";
  provenance: "scheduled_monitor";
  channel: string;
  channel_record_id: string;
  external_post_id: string | null;
  metadata_snapshot: {
    schema_version: number;
    operation: string;
    evidence_id: string;
    observed_at: string;
    available_at: string;
    delete_by: string;
    fields: Record<string, unknown>;
  } | null;
  metric: string;
  definition: string;
  precision: MonitorPrecision;
  state: RankingEvidenceObservation["state"];
  observed_at: string;
  available_at: string;
  published_at: string | null;
  age_seconds: string | null;
  checkpoint_hours: number | null;
  is_backfill: boolean;
  delete_by: string;
  evidence_id: string;
  consent_version: string;
  consent_granted_at: string;
  consent_granted_by: string;
  consent_fields: string[];
  consent_operations: string[];
  consent_evidence_ids: string[];
  connection_id: string | null;
  connection_version: string | null;
  connection_expires_at: string | null;
};

interface SourceGrants {
  ranking: CapabilityGrant;
  patterns: CapabilityGrant | undefined;
  collection: CapabilityGrant[];
  publication: CapabilityGrant | undefined;
  identity: CapabilityGrant | undefined;
  metadata: CapabilityGrant | undefined;
}

type Batch = { rows: EvidencePageRow[]; version: string };
type ScanPage = { observed_at: string | null; id: string | null; version: string };
/** Internal write fence. Never expose page signatures to a client. */
export type RankingEvidenceScanProof = { asOf: string; pageSize: number; pages: readonly ScanPage[] };
type RankingEvidenceScanResult =
  | (Extract<RankingEvidenceResult, { ok: true }> & { proof: RankingEvidenceScanProof })
  | Extract<RankingEvidenceResult, { ok: false }>;

const UNAVAILABLE = { ok: false, reason: "unavailable" } as const;
const PAGE_SIZE = 500;
const PUBLICATION_FIELDS = {
  instagram: ["timestamp", "media.timestamp"],
  facebook: ["created_time", "posts.created_time"],
  tiktok: ["create_time"],
  youtube: ["publishedAt"],
} as const;

async function authorizeSource(
  authority: TrendsAuthority, access: RankingEvidenceAccess, row: EvidencePageRow, includePatterns: boolean,
): Promise<SourceGrants | null> {
  const target = {
    ...access, platform: row.platform, accountType: row.account_type, scope: row.scope,
    route: row.route, connectionId: row.connection_id, stage: "dispatch" as const,
  };
  const ranking = await authority.authorize({
    ...target, operation: "score.derive", provenance: "derived_score", fields: ["lift", "pace", "sample_size"],
  });
  if (!ranking.allowed || !isIssuedGrant(ranking.grant)) return null;
  const patterns = includePatterns ? await authority.authorize({
    ...target, operation: "score.derive", provenance: "derived_score", fields: ["patterns"],
  }).catch(() => null) : null;

  const requirements = grantRequirements({
    platform: row.platform, accountType: row.account_type, scope: row.scope, externalAccountId: row.channel,
  });
  const result = await authorizeRequirements(
    authority, { ...target, userId: row.consent_granted_by }, scheduledGrantRequirements(requirements), {
      // The collection policy requires an admin and a same-Location share for a scheduled source.
      // Checking at pre_external also covers optional collection grants such as owner Insights.
      stage: "pre_external", credential: requirements.credential, monitorFields: row.consent_fields,
      consent: { operations: row.consent_operations, evidenceIds: row.consent_evidence_ids, connectionVersion: row.connection_version },
    },
  );
  if (!result.ok) return null;
  const collection = Object.values(result.grants).filter(isIssuedGrant);
  const publication = collection.find(grant =>
    PUBLICATION_FIELDS[row.platform].some(field => grant.allowedFields.includes(field)),
  );
  const identity = collection.find(grant =>
    grant.allowedFields.some(field => field === "id" || field === "posts.id" || field === "media.id"),
  );
  const postGrant = result.grants.metadataGrant ?? result.grants.grant;
  return {
    ranking: ranking.grant, patterns: patterns?.allowed && isIssuedGrant(patterns.grant) ? patterns.grant : undefined,
    collection, publication, identity, metadata: isIssuedGrant(postGrant) ? postGrant : undefined,
  };
}

type Metadata = Pick<RankingEvidenceObservation,
  "metadataSnapshot" | "format" | "author" | "authorExternalId" | "title" | "caption" | "sponsored" | "audience">;

const NO_METADATA: Metadata = {
  metadataSnapshot: null, format: null, author: null, authorExternalId: null,
  title: null, caption: null, sponsored: null, audience: null,
};

function permittedMetadata(row: EvidencePageRow, grant: CapabilityGrant | undefined, deadline: string, now: Date): Metadata {
  const snap = row.metadata_snapshot;
  if (!snap || snap.schema_version !== 1 || !grant || snap.operation !== grant.operation || snap.evidence_id !== grant.evidenceId
    || !row.consent_operations.includes(snap.operation) || !row.consent_evidence_ids.includes(snap.evidence_id)
    || grant.platform !== row.platform || grant.scope !== row.scope || grant.route !== row.route
    || grant.provenance !== row.provenance || grant.connectionVersion !== row.connection_version
    || grant.connectionId !== row.connection_id || grant.actorUserId !== row.consent_granted_by) return NO_METADATA;

  const observed = Date.parse(snap.observed_at);
  const available = Date.parse(snap.available_at);
  if (!Number.isFinite(observed) || !Number.isFinite(available) || observed < Date.parse(row.consent_granted_at)
    || available < observed || available > Date.parse(row.available_at)) return NO_METADATA;
  const usableUntil = derivedDeleteBy([deadline, snap.delete_by, observationDeleteBy(grant, snap.observed_at)]);
  if (!usableUntil || Date.parse(usableUntil) <= now.getTime()) return NO_METADATA;

  const field = (key: string) => grant.allowedFields.includes(key)
    && (!row.consent_fields.length || row.consent_fields.includes(key)) ? snap.fields[key] : undefined;
  const content = (name: string, limit = 2000) => {
    const value = field(name);
    return typeof value === "string" ? value.trim().slice(0, limit) || null : null;
  };
  const metadata = { ...NO_METADATA };
  let format: TrendsPostFormat = "unknown";
  if (row.platform === "instagram") {
    const prefix = row.scope === "own_account" ? "" : "media.";
    format = classifyInstagramFormat(field(prefix + "media_type"), field(prefix + "media_product_type"));
    metadata.caption = content(prefix + "caption");
    if (row.scope === "rival_public") {
      metadata.author = content("username", 200);
      const accountId = field("business_discovery.id");
      if (typeof accountId === "string" && /^\d{1,30}$/.test(accountId)) metadata.authorExternalId = accountId;
    }
  } else if (row.platform === "facebook") {
    const prefix = row.scope === "own_account" ? "" : "posts.";
    format = classifyFacebookFormat(field(prefix + "permalink_url"));
    metadata.caption = content(prefix + "message");
    if (row.scope === "rival_public") {
      metadata.author = content("name", 200);
      const pageId = field("id");
      if (typeof pageId === "string" && /^\d{1,30}$/.test(pageId)) metadata.authorExternalId = pageId;
    }
  } else if (row.platform === "youtube") {
    format = classifyYoutubeFormat("", new Set(), field("liveBroadcastContent"));
    const channelId = field("channelId");
    if (isYoutubeChannelId(channelId) && channelId === row.channel) {
      metadata.authorExternalId = channelId;
    }
    metadata.author = content("channelTitle", 200);
    metadata.title = content("title");
  } else if (row.platform === "tiktok") {
    metadata.title = content("title");
    const sponsored = field("brand_content_toggle");
    if (typeof sponsored === "boolean") metadata.sponsored = sponsored;
  }
  metadata.format = format === "unknown" ? null : format;
  if (Object.values(metadata).every(value => value === null)) return NO_METADATA;
  metadata.metadataSnapshot = {
    version: 1, observedAt: snap.observed_at, availableAt: snap.available_at,
    deleteBy: snap.delete_by, usableUntil, evidenceId: snap.evidence_id, operation: grant.operation,
  };
  return metadata;
}

function permittedObservation(
  row: EvidencePageRow, grants: SourceGrants, now: Date,
): RankingEvidenceObservation | null {
  if (definitionProvider(row.definition) !== row.platform) return null;
  // The known definitions encode the provider field, including the owner-only insights names.
  const field = row.definition.split(".").at(-2);
  const source = grants.collection.find(grant =>
    grant.evidenceId === row.evidence_id && grant.operation !== "monitor.schedule"
    && grant.allowedFields.some(allowed => allowed === field || allowed === `media.${field}`),
  );
  if (!source) return null;
  const publication = row.published_at !== null ? grants.publication : undefined;
  const identity = row.external_post_id !== null ? grants.identity : undefined;
  const usableUntil = derivedDeleteBy([
    row.delete_by,
    observationDeleteBy(source, row.observed_at),
    observationDeleteBy(grants.ranking, row.observed_at),
    ...(publication ? [observationDeleteBy(publication, row.observed_at)] : []),
    ...(identity ? [observationDeleteBy(identity, row.observed_at)] : []),
    ...(row.connection_expires_at === null ? [] : [row.connection_expires_at]),
  ]);
  if (!usableUntil || Date.parse(usableUntil) <= now.getTime()) return null;
  const metadata = permittedMetadata(row, grants.metadata, usableUntil, now);
  const patternUsableUntil = grants.patterns
    ? derivedDeleteBy([metadata.metadataSnapshot?.usableUntil ?? usableUntil, observationDeleteBy(grants.patterns, row.observed_at)])
    : null;

  return {
    observationId: row.observation_id, value: row.value, contenderId: row.contender_id, monitorId: row.monitor_id,
    runId: row.run_id, platform: row.platform, provider: row.provider, accountType: row.account_type, scope: row.scope,
    route: row.route, provenance: row.provenance, channel: row.channel, channelRecordId: row.channel_record_id,
    externalPostId: identity ? row.external_post_id : null,
    ...metadata,
    metric: row.metric, definition: row.definition, precision: row.precision, state: row.state,
    observedAt: row.observed_at, availableAt: row.available_at, publishedAt: publication ? row.published_at : null,
    ageSeconds: publication && row.age_seconds !== null ? Number(row.age_seconds) : null,
    checkpointHours: publication ? row.checkpoint_hours : null, isBackfill: publication !== undefined && row.is_backfill,
    deleteBy: row.delete_by, usableUntil: metadata.metadataSnapshot?.usableUntil ?? usableUntil,
    evidenceId: row.evidence_id, collectionOperation: source.operation,
    rankingEvidenceId: grants.ranking.evidenceId, consentVersion: row.consent_version, consentGrantedAt: row.consent_granted_at,
    ...(grants.patterns && patternUsableUntil && Date.parse(patternUsableUntil) > now.getTime() ? {
      patternPermission: {
        app: grants.patterns.app, locationId: grants.patterns.locationId, usableUntil: patternUsableUntil,
      },
    } : {}),
    connectionId: row.connection_id, connectionVersion: row.connection_version, connectionExpiresAt: row.connection_expires_at,
  };
}

type ReaderDependencies = {
  db: Pick<StudioDb, "call">;
  authority: TrendsAuthority;
  deploymentOptIn?: TrendsOptInSource;
};

function createRankingEvidenceScanReader(deps: ReaderDependencies): (
  access: RankingEvidenceAccess, query: RankingEvidenceQuery,
) => Promise<RankingEvidenceScanResult> {
  const deploymentOptIn = deps.deploymentOptIn ?? envOptInSource();

  return async (access, query) => {
    const rows: EvidencePageRow[] = [];
    const pages: ScanPage[] = [];
    let after: EvidencePageRow | undefined;
    try {
      const { asOf } = query;
      const filters = { ...query.filters };
      if (typeof asOf !== "string" || !Number.isFinite(Date.parse(asOf))) return UNAVAILABLE;
      if ([filters.since, filters.until].some(value =>
        value !== undefined && (typeof value !== "string" || !Number.isFinite(Date.parse(value))),
      )) return UNAVAILABLE;
      const args = {
        p_location_id: access.locationId, p_app: access.app, p_user: access.userId,
        p_as_of: asOf, p_filters: filters, p_page_size: PAGE_SIZE,
      };
      for (;;) {
        if (!(await deploymentOptIn.read(access.app, access.locationId)).enabled) return UNAVAILABLE;
        const cursor = { observed_at: after?.observed_at ?? null, id: after?.observation_id ?? null };
        const page = await deps.db.call<Batch>("studio_trends_ranking_evidence_batch", {
          ...args, p_after_observed_at: cursor.observed_at, p_after_id: cursor.id,
        });
        pages.push({ ...cursor, version: page.version });
        if (page.rows.length === 0) break;
        rows.push(...page.rows);
        after = page.rows[page.rows.length - 1];
      }

      // Reissue grants after the scan. Verify every page under one database snapshot to catch
      // consent, visibility and connection changes affecting rows already read.
      const bySource = new Map(rows.map(row => [row.monitor_id, row]));
      const sources = new Map(await Promise.all([...bySource].map(async ([id, row]) =>
        [id, await authorizeSource(deps.authority, access, row, query.includePatterns === true)] as const,
      )));
      const confirm = async () => {
        try {
          return await deps.db.call<boolean>("studio_trends_validate_ranking_scan", { ...args, p_pages: pages })
            && (await deploymentOptIn.read(access.app, access.locationId)).enabled;
        } catch {
          return false;
        }
      };
      if (!await confirm()) return UNAVAILABLE;

      const now = new Date();
      const observations = rows.flatMap(row => {
        const grants = sources.get(row.monitor_id);
        const observation = grants && permittedObservation(row, grants, now);
        return observation ? [observation] : [];
      });
      return rows.length && !observations.length ? UNAVAILABLE : {
        ok: true, observations, proof: { asOf, pageSize: PAGE_SIZE, pages },
        ...(query.confirmBeforeReturn ? { confirm } : {}),
      };
    } catch {
      // A failed page invalidates the scan. Callers can keep using the Phase 2 inbox.
      return UNAVAILABLE;
    }
  };
}

export function createRankingEvidenceReader(deps: ReaderDependencies): RankingEvidenceReader {
  const scan = createRankingEvidenceScanReader(deps);
  return async (access, query) => {
    const result = await scan(access, query);
    return result.ok ? { ok: true, observations: result.observations, ...(result.confirm ? { confirm: result.confirm } : {}) } : result;
  };
}

/** Split commands need a complete, unfiltered scan and its write-time validation proof. */
export function createRankingPatternScanReader(deps: ReaderDependencies) {
  const scan = createRankingEvidenceScanReader(deps);
  return (access: RankingEvidenceAccess, asOf: string) => scan(access, { asOf, includePatterns: true });
}

const authority = defaultTrendsAuthority();

/** Production entry point. Returns an unavailable result on denial or a failed scan. */
async function readProductionScan(access: RankingEvidenceAccess, query: RankingEvidenceQuery): Promise<RankingEvidenceScanResult> {
  try {
    const platform = query.filters?.platform;
    if (!CAPABILITY_REGISTER.some(entry =>
      entry.operation === "score.derive" && entry.status === "verified" && entry.apps.includes(access.app)
      && (platform === undefined || entry.platform === platform),
    )) return UNAVAILABLE;
    const { studioDb } = await import("../../studio-db");
    return await createRankingEvidenceScanReader({ db: studioDb, authority })(access, query);
  } catch {
    return UNAVAILABLE;
  }
}

export const readTrendsRankingEvidence: RankingEvidenceReader = async (access, query) => {
  const result = await readProductionScan(access, query);
  return result.ok ? { ok: true, observations: result.observations, ...(result.confirm ? { confirm: result.confirm } : {}) } : result;
};

export function readTrendsRankingPatternScan(access: RankingEvidenceAccess, asOf: string): Promise<RankingEvidenceScanResult> {
  return readProductionScan(access, { asOf, includePatterns: true });
}
