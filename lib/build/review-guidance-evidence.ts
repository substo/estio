import "server-only";
import { createHmac, KeyObject, timingSafeEqual } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { BuildForbidden } from "./project-access";

type Tx = Prisma.TransactionClient;
type SigningKey = Readonly<{ id: string; key: KeyObject }>;
export type EvidenceKeys = Readonly<{ active: SigningKey; verifyOnly: readonly SigningKey[] }>;

export function verificationKey(keys: EvidenceKeys, id: string) {
  const all = [keys.active, ...keys.verifyOnly];
  if (new Set(all.map(k => k.id)).size !== all.length || all.some(k =>
    !/^[A-Za-z0-9_-]{1,48}$/.test(k.id) || !(k.key instanceof KeyObject) ||
    k.key.type !== "secret" || k.key.symmetricKeySize !== 32)) throw new BuildForbidden();
  return all.find(k => k.id === id);
}

// Stable across ORM projection order and JSONB key ordering. Arrays retain
// their order. PostgreSQL positions never pass through a JS number.
export function seal(key: SigningKey, purpose: string, ...fields: unknown[]) {
  const bytes = JSON.stringify(["library-evidence-v1", key.id, purpose, ...fields], (_, value) => {
    if (typeof value === "bigint") return value.toString();
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
    }
    return value;
  });
  return createHmac("sha256", key.key).update(bytes).digest("hex");
}

export function matches(expected: string, actual: string) {
  return /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

export async function evidenceLogin(tx: Tx, login: "estio_guidance_share" | "estio_guidance_proof" | "estio_guidance_review") {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = session_user AND current_user = session_user
      AND r.rolname = ${login} AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole
        OR r.rolcreatedb OR r.rolreplication OR r.rolinherit)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE r.oid IN (m.roleid, m.member))
      AND NOT has_schema_privilege(current_user, 'guidance_evidence', 'CREATE')
      AND (SELECT count(*) FROM pg_catalog.pg_class t WHERE t.relnamespace = 'guidance_evidence'::regnamespace
        AND t.relname IN ('original','issuance','claim') AND t.relrowsecurity AND t.relowner <> r.oid
        AND EXISTS (SELECT FROM pg_catalog.pg_trigger g WHERE g.tgrelid = t.oid AND g.tgenabled IN ('O','A')
          AND g.tgname = 'immutable' AND g.tgfoid = 'public.build_reject_review_note_mutation()'::regprocedure)
        AND NOT EXISTS (
          SELECT FROM aclexplode(t.relacl) a LEFT JOIN pg_catalog.pg_roles u ON u.oid = a.grantee
          WHERE a.grantee <> t.relowner AND (a.is_grantable OR u.oid IS NULL OR NOT (
            a.privilege_type IN ('SELECT','INSERT') AND
            CASE WHEN t.relname = 'original'
              THEN u.rolname = 'estio_guidance_share' OR
                (u.rolname = 'estio_guidance_review' AND a.privilege_type = 'SELECT')
              ELSE u.rolname = 'estio_guidance_proof' END
          )))
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute c WHERE c.attrelid = t.oid AND c.attacl IS NOT NULL)
      ) = 3`;
  if (rows.length !== 1) throw new BuildForbidden();
  if (login === "estio_guidance_share") {
    // The three lock functions are optional operator installations. Require
    // the same owner as admission, exclusive EXECUTE and no direct writes.
    const allowed = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user
        AND (SELECT count(*) FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_proc sample ON sample.oid='guidance_evidence.sample_share()'::regprocedure
            AND sample.proowner=p.proowner
          WHERE p.oid IN ('guidance_evidence.share_lock_project()'::regprocedure,
              'guidance_evidence.share_lock_feature(text,integer)'::regprocedure,
              'guidance_evidence.share_lock_owner(text,text)'::regprocedure)
            AND p.prosecdef AND p.provolatile='v'
            AND EXISTS (SELECT FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee=r.oid AND NOT a.is_grantable)
            AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (p.proowner,r.oid))
        )=3
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['public."User"'::regclass,'public."BuildProject"'::regclass,
            'public."BuildProjectMember"'::regclass,'public."BuildOrigin"'::regclass,
            'public."BuildEdition"'::regclass,'public."BuildNode"'::regclass]) AS targets(rel)
          WHERE has_any_column_privilege(r.oid,rel,'UPDATE,INSERT')
            OR has_table_privilege(r.oid,rel,'DELETE,TRUNCATE,TRIGGER')
        )`;
    if (allowed.length !== 1) throw new BuildForbidden();
  }
}

type Proof = { key_id: string; issued_at: Date; fresh: string; seal: string; claim: string | null };
type Attempt = { event: string; original: string; display: unknown; command: unknown; authority: string; admission: unknown };

// This pool cannot be a decision transaction. Commit the one-use claim before
// returning control to the reviewer, including when its later checks fail.
export async function reviewAttempt(client: PrismaClient, keys: EvidenceKeys, attempt: Attempt,
  action: "issue" | "claim" | "recover") {
  const { event, original, display, command, authority, admission } = attempt;
  return client.$transaction(async tx => {
    await evidenceLogin(tx, "estio_guidance_proof");
    const fresh = (key: SigningKey) => seal(key, "fresh", event, authority, admission);
    const issued = (key: SigningKey, time: Date, binding: string) =>
      seal(key, "issued", time, binding, original, display, command);
    if (action === "issue") {
      const key = keys.active;
      verificationKey(keys, key.id);
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp()::timestamptz(3) AS now`;
      const binding = fresh(key);
      const digest = issued(key, now, binding);
      const rows = await tx.$queryRaw<Proof[]>`
        INSERT INTO guidance_evidence.issuance (event, issued_at, key_id, fresh, seal)
        VALUES (${event}::uuid, ${now}, ${key.id}, ${binding}, ${digest})
        ON CONFLICT DO NOTHING RETURNING key_id, issued_at, fresh, seal`;
      if (rows.length !== 1 || rows[0].key_id !== key.id || rows[0].issued_at.getTime() !== now.getTime() ||
          !matches(binding, rows[0].fresh) || !matches(digest, rows[0].seal)) throw new BuildForbidden();
      return true;
    }

    const [row] = await tx.$queryRaw<Proof[]>`
      SELECT i.key_id, i.issued_at, i.fresh, i.seal, c.seal AS claim
      FROM guidance_evidence.issuance i LEFT JOIN guidance_evidence.claim c USING (event)
      WHERE i.event = ${event}::uuid`;
    if (!row) return false;
    const key = verificationKey(keys, row.key_id);
    if (!key || !matches(issued(key, row.issued_at, row.fresh), row.seal)) return false;
    const claim = seal(key, "claim", event, row.seal);
    if (action === "recover") return row.claim !== null && matches(claim, row.claim);
    if (row.claim !== null || key !== keys.active || !matches(fresh(key), row.fresh)) return false;
    const rows = await tx.$queryRaw<{ event: string; seal: string }[]>`
      INSERT INTO guidance_evidence.claim (event, seal)
      SELECT event, ${claim} FROM guidance_evidence.issuance
      WHERE event = ${event}::uuid AND seal = ${row.seal} AND key_id = ${key.id}
        AND fresh = ${row.fresh} AND issued_at = ${row.issued_at}
        AND issued_at <= clock_timestamp() AND clock_timestamp() < issued_at + interval '10 minutes'
      ON CONFLICT DO NOTHING RETURNING event, seal`;
    if (!rows.length) return false;
    if (rows.length !== 1 || rows[0].event !== event || !matches(claim, rows[0].seal)) throw new BuildForbidden();
    return true;
  }, { isolationLevel: "ReadCommitted" });
}
