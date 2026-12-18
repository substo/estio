import "server-only";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { youtubeClientConfig } from "@/lib/google/youtube-policy";
import { createStudioDb } from "../db";
import { hasStudioSecretsKey } from "../secrets";
import { studioDb } from "../studio-db";
import { defaultTrendsAuthority } from "./authority";
import { defaultConnectionSource, providerForPlatform } from "./connection-sources";
import { providerAppSummary } from "./connections/config";
import { createConnectionsService } from "./connections/service";
import { getTrendsInboxAccess } from "./inbox";
import { monitorIssue } from "./monitor-policy";
import { createMonitorService } from "./monitor-service";

const isImpersonating = async () => Boolean((await auth()).actor);
const source = defaultConnectionSource(studioDb);
const connections = createConnectionsService({ db: studioDb, getAccess: getTrendsInboxAccess, isImpersonating, source });

export const monitors = createMonitorService({
  db: studioDb,
  transaction: work => db.$transaction(client => work(createStudioDb(client))),
  getAccess: getTrendsInboxAccess,
  isImpersonating,
  authority: defaultTrendsAuthority(),
  connections,
  connectionSource: source,
  credentialIssue(app, platform, credential) {
    if (credential === "apiKey") return process.env.YOUTUBE_DATA_API_KEY?.trim() ? null : monitorIssue("not_configured");
    if (!hasStudioSecretsKey()) return monitorIssue("not_configured");
    const provider = providerForPlatform(platform);
    if (provider === "google") return youtubeClientConfig() ? null : monitorIssue("not_configured");
    const config = providerAppSummary(app, provider);
    if (!config.configured) return monitorIssue("not_configured");
    return config.approval === "approved" ? null : monitorIssue("approval_pending");
  },
});
