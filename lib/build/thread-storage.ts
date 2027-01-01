import "server-only";
import {Prisma} from "@prisma/client";

// Internal UUIDs never leave the ledger as substitute T3 identities.
export const remoteKey=Prisma.sql`coalesce("launchId","threadId"::text)`;
export const unbound=Prisma.sql`("launchId" IS NULL OR NOT EXISTS (
  SELECT FROM "BuildChatTurn" c WHERE c."projectId"="BuildTrackedThread"."projectId" AND c."t3Thread"="BuildTrackedThread"."launchId"))`;
export function insertKeys(ids:string[]){
  return Prisma.sql`SELECT id,position,CASE WHEN id LIKE 'mcp:launch:%' THEN gen_random_uuid() ELSE id::uuid END AS key,
    CASE WHEN id LIKE 'mcp:launch:%' THEN id END AS launch FROM unnest(${ids}::text[]) WITH ORDINALITY AS candidate(id,position)`;
}
