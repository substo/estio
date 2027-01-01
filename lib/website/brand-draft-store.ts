import type { Prisma } from "@prisma/client";
import { draftSchema, type BrandDraft, type DraftScope, type DraftSnapshot } from "./brand-draft";

type Client = Pick<Prisma.TransactionClient, "$queryRaw">;

// Lock the current account decision and both membership edges through the save.
// A suspended account can still have a valid session and an ADMIN role.
export async function readDraft(db: Client, scope: DraftScope): Promise<DraftSnapshot | null | undefined> {
  const [row] = await db.$queryRaw<{ version: number | null; payload: unknown }[]>`
    SELECT d.version, d.payload FROM "Location" l
    JOIN "_LocationToUser" m ON m."A" = l.id
    JOIN "User" u ON u.id = m."B" AND u."authRealm" = l."authRealm"
    JOIN access_request a ON a.realm = u."authRealm"::text AND a.subject = u."clerkId" AND a.state = 'active'
    JOIN "UserLocationRole" r ON r."userId" = u.id AND r."locationId" = l.id
    LEFT JOIN access_brand_draft d ON d.location_id = l.id AND d.realm = l."authRealm"::text
    WHERE l.id = ${scope.locationId} AND l."authRealm"::text = ${scope.app}
      AND u.id = ${scope.userId} AND r.role = 'ADMIN' FOR SHARE OF l, m, u, a, r`;
  if (!row) return undefined;
  return row.version === null ? null : { version: row.version, draft: draftSchema.parse(row.payload) };
}

// A stale tab cannot replace another admin's changes or recreate a missing draft.
export async function writeDraft(tx: Client, scope: DraftScope, version: number, draft: BrandDraft) {
  if (await readDraft(tx, scope) === undefined) return { error: "Check your admin access and reopen the draft." };

  const payload = JSON.stringify(draft);
  const [saved] = version === 0
    ? await tx.$queryRaw<{ version: number }[]>`
        INSERT INTO access_brand_draft (location_id, realm, version, payload)
        VALUES (${scope.locationId}, ${scope.app}, 1, ${payload}::jsonb)
        ON CONFLICT DO NOTHING RETURNING version`
    : await tx.$queryRaw<{ version: number }[]>`
        UPDATE access_brand_draft SET payload = ${payload}::jsonb, version = version + 1, updated_at = now()
        WHERE location_id = ${scope.locationId} AND realm = ${scope.app} AND version = ${version}
        RETURNING version`;
  if (saved) return saved;
  // A retry after a lost response is successful only if that exact revision is still current.
  const current = await readDraft(tx, scope);
  if (current?.version === version + 1 && JSON.stringify(current.draft) === payload) return { version: current.version };
  return { error: "The draft changed. Copy your edits before you reopen the saved draft." };
}
