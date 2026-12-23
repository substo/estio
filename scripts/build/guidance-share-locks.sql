-- Optional installation by the same non-login owner as sample_share().
-- No role creation or grants. Only the dedicated sharing login can lock rows.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog,pg_temp;
CREATE FUNCTION guidance_evidence.share_lock_project() RETURNS SETOF int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT 1 FROM public."BuildProject"
  WHERE session_user='estio_guidance_share' AND id='estio-pilot' FOR UPDATE
$$;
CREATE FUNCTION guidance_evidence.share_lock_feature(text,integer) RETURNS SETOF int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT 1 FROM public."BuildNode"
  WHERE session_user='estio_guidance_share' AND "projectId"='estio-pilot' AND id=$1 AND revision=$2
    AND spec->>'kind'='feature' AND spec->>'app' IN ('estio','both') FOR SHARE
$$;
CREATE FUNCTION guidance_evidence.share_lock_owner(text,text) RETURNS SETOF int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT 1 FROM public."BuildProjectMember" m
  JOIN public."User" u ON u.id=m."userId"
  JOIN public."BuildOrigin" o ON o."projectId"=m."projectId"
  JOIN public."BuildEdition" e ON e."projectId"=o."projectId" AND e.key=o."editionKey"
  WHERE session_user='estio_guidance_share' AND m."projectId"='estio-pilot'
    AND m.role='OWNER' AND m."revokedAt" IS NULL AND u.id=$1 AND u."clerkId"=$2
    AND u."authRealm"='estio' AND u."platformRole"='PLATFORM_ADMIN'
    AND o.origin='https://estio.co' AND o.environment='production' AND e.key='estio' FOR SHARE
$$;
REVOKE ALL ON FUNCTION guidance_evidence.share_lock_project(),
  guidance_evidence.share_lock_feature(text,integer),guidance_evidence.share_lock_owner(text,text) FROM PUBLIC;
DO $$
DECLARE
  fn regprocedure;
  recipient name;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
      WHERE p.oid='guidance_evidence.sample_share()'::regprocedure AND r.rolname=current_user
        AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolreplication)) THEN
    RAISE EXCEPTION 'Require the non-login sharing function owner';
  END IF;
  FOREACH fn IN ARRAY ARRAY['guidance_evidence.share_lock_project()'::regprocedure,
      'guidance_evidence.share_lock_feature(text,integer)'::regprocedure,
      'guidance_evidence.share_lock_owner(text,text)'::regprocedure] LOOP
    -- Strip named default grants within this transaction, before installation is visible.
    FOR recipient IN SELECT r.rolname FROM pg_proc p, aclexplode(p.proacl) a, pg_roles r
      WHERE p.oid=fn AND a.grantee=r.oid AND r.oid<>p.proowner LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,recipient);
    END LOOP;
  END LOOP;
END $$;
COMMIT;
