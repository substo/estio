import "server-only";
import db from "../db";
import { deploymentSnapshot } from "./deployment-queue";

// Called only after a successful authenticated pilot poll or heartbeat.
// A report never changes chat readiness, approvals or deployment state.
export async function recordDeploymentReport(header: string | null) {
  if (!header || header.length > 3200 || !/^[\w-]+$/.test(header)) return;
  const data = deploymentSnapshot.parse(JSON.parse(Buffer.from(header,"base64url").toString()));
  const age = Date.now() - data.observed;
  if (age < -5000 || age > 60000) return;
  const encoded = JSON.stringify(data);
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '200ms'`;
    await tx.$executeRaw`UPDATE "BuildChatRelay" SET "deploymentQueue"=${encoded}::jsonb
      WHERE "projectId"='estio-pilot' AND ("deploymentQueue" IS NULL
        OR ("deploymentQueue"->>'version')::bigint < ${data.version}
        OR ("deploymentQueue" - 'observed' = ${encoded}::jsonb - 'observed'
            AND ("deploymentQueue"->>'observed')::bigint + 10000 < ${data.observed}))`;
  }, {maxWait:300, timeout:1000});
}
