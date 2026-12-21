-- Optional operator installation by the table owner. No grants, role creation or automatic activation.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE FUNCTION guidance_evidence.lock_project() RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
  SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT 1 FROM public."BuildProject" WHERE id='estio-pilot' AND session_user='estio_guidance_review' FOR UPDATE
$$;
CREATE FUNCTION guidance_evidence.lock_owner(text) RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
  SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT 1 FROM public."BuildProjectMember" m JOIN public."User" u ON u.id=m."userId"
    JOIN public."BuildOrigin" o USING ("projectId") JOIN public."BuildEdition" e USING ("projectId")
    WHERE m."projectId"='estio-pilot' AND u.id=$1 AND o.origin='https://estio.co'
      AND m.role='OWNER' AND m."revokedAt" IS NULL AND session_user='estio_guidance_review'
      AND o.environment='production' AND e.key=o."editionKey" AND e.key='estio' FOR SHARE
$$;
CREATE FUNCTION guidance_evidence.receipt(uuid) RETURNS SETOF public."BuildReviewGuidanceReview"
  LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
  SELECT * FROM public."BuildReviewGuidanceReview"
    WHERE "projectId"='estio-pilot' AND "consentId"=$1 AND session_user='estio_guidance_review'
$$;
REVOKE ALL ON FUNCTION guidance_evidence.lock_project(),guidance_evidence.lock_owner(text),
  guidance_evidence.receipt(uuid) FROM PUBLIC;
COMMIT;
